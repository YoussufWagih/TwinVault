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
process.env.TWINVAULT_READ_ONLY = String(mode === 'verify');
process.env.VITE_ENABLE_INVOICE_OCR = 'false';

const { default: api } = await import('../server/src/app.js');
const samples = [
  { file: 'synthetic-ar-egp-invoice.png', supplier: 'Synthetic Cairo Mill', currency: 'EGP', total: 400 },
  { file: 'synthetic-usd-no-date.png', supplier: 'Synthetic Delta Mill', currency: 'USD', total: 755 },
];
const server = createServer(api);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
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
  for (const name of ['owner', 'unrelated', 'staff']) {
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
  const [owner, outsider, staff] = accounts;
  const { signedIn, token } = await signIn(owner);
  const organizationId = owner.orgId;
  const documents = [];
  for (const sample of samples) {
    const contents = await readFile(new URL('../docs/fixtures/' + sample.file, import.meta.url));
    const storagePath = [organizationId, owner.userId, sample.file].join('/');
    await putOriginal(signedIn, storagePath, contents);
    const { document } = await apiData('/documents', token, {
      organizationId, storagePath, originalFilename: sample.file, contentType: 'image/png', sizeBytes: contents.length,
    });
    const { invoice } = await apiData('/invoices', token, {
      organizationId, sourceDocumentId: document.id, currencyCode: sample.currency,
      invoiceNumber: '000001', supplierName: sample.supplier, netSpend: sample.total,
    });
    const bytes = await original(token, document.id);
    assert.equal(digest(bytes), digest(contents));
    await writeFile(join(scratch, sample.file), bytes);
    documents.push({ storagePath, documentId: document.id, invoiceId: invoice.id, digest: digest(bytes) });
  }
  assert.notEqual(documents[0].digest, documents[1].digest);
  phase('Two suppliers share a printed invoice number. Both originals matched their independent downloads.');

  const { item } = await apiData('/inventory/items', token, {
    organizationId, name: 'Synthetic paper', itemType: 'traded_good', baseUnit: 'roll',
  });
  const { location } = await apiData('/inventory/locations', token, { organizationId, name: 'Synthetic depot' });
  const opening = { organizationId, itemId: item.id, locationId: location.id, quantity: 12 };
  const { transactionId } = await apiData('/inventory/opening-stock', token, opening);
  await apiData('/inventory/transactions/' + transactionId + '/reverse', token, { organizationId }, 200);
  await apiData('/inventory/opening-stock', token, { ...opening, quantity: 10 });
  phase('Recorded, reversed and corrected opening stock.');

  const employee = await signIn(staff);
  const team = '/organizations/' + organizationId + '/team';
  const manage = body => apiData(team, token, body, 200);
  await manage({ action: 'invite', email: staff.email, role: 'employee' });
  const { invitations } = await apiData('/organizations/invitations', employee.token);
  assert.equal(invitations.length, 1);
  assert.equal((await apiData('/organizations/invitations/' + invitations[0].id + '/accept', employee.token, {}, 200)).organizationId, organizationId);
  const member = (await apiData(team, token)).members.find(r => r.email === staff.email);
  assert.equal(member.role, 'employee');
  const lookup = '/invoices?organizationId=' + organizationId;
  const staffRows = async () => (await apiData(lookup, employee.token)).invoices;
  assert.equal((await staffRows()).length, 2);
  assert.equal((await apiRequest(team, employee.token)).status, 403);
  await manage({ action: 'role', id: member.id, role: 'manager' });
  assert.equal((await apiData(team, token)).members.find(r => r.id === member.id).role, 'manager');
  await manage({ action: 'suspend', id: member.id });
  assert.equal((await staffRows()).length, 0);
  assert.equal((await apiRequest('/documents/' + documents[0].documentId + '/download', employee.token)).ok, false);
  await manage({ action: 'restore', id: member.id });
  assert.equal((await staffRows()).length, 2);
  phase('Invited and promoted a second workspace member. Suspension removed access and restoration returned it.');
  await writeFile(join(scratch, 'fixture.json'), JSON.stringify({
    owner, outsider, staff, documents, transactionId, itemId: item.id, locationId: location.id,
  }));
}

async function verifyExample() {
  const data = JSON.parse(await readFile(join(scratch, 'fixture.json'), 'utf8'));
  const owner = await signIn(data.owner);
  const outsider = await signIn(data.outsider);
  const employee = await signIn(data.staff);
  const organizationId = data.owner.orgId;
  for (const [session, record] of [[owner, data.owner], [outsider, data.outsider]]) {
    const { user } = await apiData('/me', session.token);
    assert.equal(user.id, record.userId);
    const { organizations, readOnly } = await apiData('/organizations', session.token);
    assert.equal(readOnly, true);
    assert.deepEqual(organizations.map(row => [row.organizations.id, row.role]), [[record.orgId, 'owner']]);
  }
  const memberOrgs = (await apiData('/organizations', employee.token)).organizations;
  assert.equal(memberOrgs.length, 2);
  assert.equal(memberOrgs.find(row => row.organizations.id === organizationId).role, 'manager');
  assert.equal((await apiData('/invoices', owner.token, { organizationId }, 503)).code, 'WORKSPACE_READ_ONLY');
  phase('Fresh sign-ins restored three identities and memberships. Recovery API refused changes.');
  const list = '/invoices?organizationId=' + organizationId;
  assert.equal((await apiData(list, owner.token)).invoices.length, 2);
  assert.equal((await apiData(list, employee.token)).invoices.length, 2);
  assert.equal((await apiData(list, outsider.token)).invoices.length, 0);
  for (const [i, sample] of samples.entries()) {
    const doc = data.documents[i];
    const bytes = await readFile(join(scratch, sample.file));
    assert.equal(digest(bytes), doc.digest);
    assert.equal(doc.digest, digest(await readFile(new URL('../docs/fixtures/' + sample.file, import.meta.url))));
    await putOriginal(owner.signedIn, doc.storagePath, bytes);
    const lookup = '/invoices/' + doc.invoiceId + '?organizationId=' + organizationId;
    const { invoice } = await apiData(lookup, owner.token);
    assert.equal(invoice.invoice_number, '000001');
    assert.equal(invoice.supplier_name, sample.supplier);
    assert.equal(invoice.currency_code, sample.currency);
    assert.equal(Number(invoice.net_spend), sample.total);
    assert.deepEqual(invoice.documents.map(row => row.id), [doc.documentId]);
    assert.equal(digest(await original(owner.token, doc.documentId)), doc.digest);
    assert.equal(digest(await original(employee.token, doc.documentId)), doc.digest);
    assert.equal((await apiRequest(lookup, outsider.token)).status, 404);
    const otherDownload = await apiRequest('/documents/' + doc.documentId + '/download', outsider.token);
    assert.equal(otherDownload.ok, false);
    assert.equal(Object.hasOwn(await otherDownload.json(), 'signedUrl'), false);
    const result = await outsider.signedIn.storage.from(bucket).createSignedUrl(doc.storagePath, 60);
    assert.ok(result.error);
    assert.equal(result.data, null);
  }
  const query = '?organizationId=' + organizationId;
  const { balances } = await apiData('/inventory/stock' + query, owner.token);
  assert.deepEqual(balances, [{ itemId: data.itemId, locationId: data.locationId, quantity: 10 }]);
  const { movements } = await apiData('/inventory/movements' + query, owner.token);
  assert.equal(movements.length, 3);
  assert.ok(movements.some(m => m.transaction_id === data.transactionId &&
    m.movement_reason === 'transaction_reversal' && Number(m.quantity_delta) === -12));
  phase('Verified both currencies, signed downloads, tenant isolation, corrected balance and reversal history.');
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

