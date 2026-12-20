// Only called by the synthetic Docker rehearsal. No hosted clients or accounts.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const [mode, scratch] = process.argv.slice(2);
assert.ok(['export', 'verify'].includes(mode) && scratch, 'Expected export or verify and the temp directory');
const config = JSON.parse(await readFile(join(scratch, 'stack.json'), 'utf8'));
const url = new URL(config.API_URL);
assert.equal(url.origin, 'http://127.0.0.1:54321');
assert.equal(url.href, url.origin + '/');
const anonKey = config.ANON_KEY ?? config.PUBLISHABLE_KEY;
assert.ok(anonKey, 'Local public API key is required');
process.env.SUPABASE_URL = url.origin;
process.env.SUPABASE_ANON_KEY = anonKey;
process.env.NODE_ENV = 'production';
process.env.VITE_ENABLE_INVOICE_OCR = 'false';

const { default: api } = await import('../server/src/app.js');
const fixture = await readFile(new URL('../docs/fixtures/synthetic-invoice.png', import.meta.url));
const server = createServer(api);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fileName = 'synthetic-restore.png';
const bucket = 'private-invoices';
const phase = message => console.log(`[${mode}] ${message}`);

function client(key = anonKey) {
  return createClient(url.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function checked(result, step) {
  if (result.error) throw new Error(`${step} failed (${result.error.code ?? result.error.status ?? 'unknown'})`);
  return result.data;
}

async function signIn(account) {
  const signedIn = client();
  const { user, session } = checked(await signedIn.auth.signInWithPassword({
    email: account.email,
    password: account.password,
  }), 'Fresh synthetic sign-in');
  assert.equal(user.id, account.userId);
  assert.ok(session.access_token);
  return { signedIn, token: session.access_token };
}

function apiRequest(path, token, body) {
  return fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
}

async function apiData(path, token, body, status = body ? 201 : 200) {
  const res = await apiRequest(path, token, body);
  assert.equal(res.status, status, path);
  return res.json();
}

async function original(token, id) {
  const { signedUrl } = await apiData(`/documents/${id}/download`, token);
  assert.equal(new URL(signedUrl).origin, url.origin, 'Refuse any nonlocal download');
  const download = await fetch(signedUrl, { redirect: 'error' });
  assert.equal(download.status, 200);
  return Buffer.from(await download.arrayBuffer());
}

async function putOriginal(signedIn, key, bytes) {
  checked(await signedIn.storage.from(bucket).upload(key, bytes, {
    contentType: 'image/png', upsert: false,
  }), 'Private original upload');
}

async function exportExample() {
  const key = config.SERVICE_ROLE_KEY ?? config.SECRET_KEY;
  assert.ok(key, 'Local service key is required for synthetic user creation');
  const admin = client(key);
  const accounts = [];
  for (const name of ['owner', 'unrelated']) {
    const email = `${name}@example.test`;
    const password = randomUUID();
    const { user } = checked(await admin.auth.admin.createUser({ email, password, email_confirm: true }),
      'Create synthetic identity');
    const session = await signIn({ email, password, userId: user.id });
    const orgId = checked(await session.signedIn.rpc('create_organization_for_current_user', {
      organization_name: `Synthetic restore ${name}`,
    }), 'Create synthetic workspace');
    accounts.push({ email, password, userId: user.id, orgId });
  }
  phase('Created both synthetic accounts and workspaces.');
  const [owner, outsider] = accounts;
  const { signedIn, token } = await signIn(owner);
  const storagePath = `${owner.orgId}/${owner.userId}/${fileName}`;
  await putOriginal(signedIn, storagePath, fixture);
  phase('Uploaded the synthetic PNG.');
  const { document } = await apiData('/documents', token, {
    organizationId: owner.orgId, storagePath, originalFilename: fileName, contentType: 'image/png', sizeBytes: fixture.length,
  });
  const { invoice } = await apiData('/invoices', token, {
    organizationId: owner.orgId, sourceDocumentId: document.id, currencyCode: 'EGP',
    invoiceNumber: 'SYNTHETIC-RESTORE-01', netSpend: 400,
  });
  phase('Linked the original to a synthetic invoice.');
  // Export over Storage's signed URL, not by reading the local fixture again.
  const bytes = await original(token, document.id);
  assert.equal(digest(bytes), digest(fixture));
  phase('Downloaded the original and matched its bytes.');
  await writeFile(join(scratch, 'original.bin'), bytes);
  await writeFile(join(scratch, 'fixture.json'), JSON.stringify({
    owner, outsider, storagePath, documentId: document.id, invoiceId: invoice.id, digest: digest(bytes),
  }));
}

async function verifyExample() {
  const data = JSON.parse(await readFile(join(scratch, 'fixture.json'), 'utf8'));
  const bytes = await readFile(join(scratch, 'original.bin'));
  assert.equal(digest(bytes), data.digest);
  assert.equal(data.digest, digest(fixture));
  const owner = await signIn(data.owner);
  const outsider = await signIn(data.outsider);
  phase('Both restored accounts signed in with their original identities.');
  // The second stack never has the source Storage volume. Restore the byte
  // export using the original synthetic owner's new, authenticated session.
  await putOriginal(owner.signedIn, data.storagePath, bytes);
  phase('Recreated the private original under its original key.');
  for (const [session, record] of [[owner, data.owner], [outsider, data.outsider]]) {
    const { user } = await apiData('/me', session.token);
    assert.equal(user.id, record.userId);
    const { organizations } = await apiData('/organizations', session.token);
    assert.deepEqual(organizations.map(row => [row.organizations.id, row.role]), [[record.orgId, 'owner']]);
  }
  const lookup = `/invoices/${data.invoiceId}?organizationId=${data.owner.orgId}`;
  const { invoice } = await apiData(lookup, owner.token);
  assert.equal(invoice.currency_code, 'EGP');
  assert.equal(Number(invoice.net_spend), 400);
  assert.equal(invoice.documents[0].id, data.documentId);
  assert.equal(digest(await original(owner.token, data.documentId)), data.digest);

  const otherLookup = await apiRequest(lookup, outsider.token);
  assert.equal(otherLookup.status, 404);
  const otherDownload = await apiRequest(`/documents/${data.documentId}/download`, outsider.token);
  assert.equal(otherDownload.ok, false);
  assert.equal(Object.hasOwn(await otherDownload.json(), 'signedUrl'), false);
  const result = await outsider.signedIn.storage.from(bucket).createSignedUrl(data.storagePath, 60);
  assert.ok(result.error);
  assert.equal(result.data, null);
  console.log('Fresh synthetic sign-ins restored both workspaces; private original matched and other tenant was denied.');
}

try {
  const ready = once(server, 'listening', { signal: AbortSignal.timeout(5_000) });
  server.listen(0, '127.0.0.1');
  await ready;
  phase('TwinVault API listening on loopback.');
  if (mode === 'export') await exportExample();
  else await verifyExample();
} finally {
  server.close();
  server.closeAllConnections();
}

