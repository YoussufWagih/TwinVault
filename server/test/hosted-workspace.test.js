import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';

const token = 'synthetic-user-token';
const userId = '00000000-0000-4000-8000-000000000001';
const organization = { id: '00000000-0000-4000-8000-000000000002', name: 'Test workspace' };
const membership = { role: 'owner', status: 'active', organizations: organization };
const downstream = [];
const historyRequests = [];
const tieIds = [3, 2, 1].map(number => '00000000-0000-4000-8000-00000000000' + number);
const olderInvoiceRows = [null, '2025-03-12'].map((invoice_date, i) => ({
  id: tieIds[i], organization_id: organization.id, invoice_number: '000001', invoice_date,
  documents: [{ id: tieIds[2], original_filename: i ? 'old.png' : 'undated.png' }],
}));
const invoiceRequests = [];
const transactionDate = '2026-12-09';
const movementTime = '2026-12-09T12:00:00.123456+00:00';

const supabase = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  downstream.push({ path: url.pathname, userId: url.searchParams.get('user_id'), auth: req.headers.authorization });
  res.setHeader('content-type', 'application/json');
  if (req.headers.authorization !== `Bearer ${token}`) {
    res.statusCode = 401;
    return res.end(JSON.stringify({ message: 'Invalid token' }));
  }
  if (url.pathname === '/auth/v1/user') {
    return res.end(JSON.stringify({ id: userId, email: 'test@example.test' }));
  }
  if (url.pathname === '/rest/v1/invoices') {
    invoiceRequests.push({ query: url.searchParams, auth: req.headers.authorization });
    const rows = url.searchParams.has('id')
      ? olderInvoiceRows.filter(row => url.searchParams.get('id') === 'eq.' + row.id)
      : Array.from({ length: 51 }, (_, i) => ({ invoice_number: 'NEW-' + i, invoice_date: '2026-12-10' }));
    return res.end(JSON.stringify(url.searchParams.get('organization_id') === 'eq.' + organization.id ? rows : []));
  }
  if (url.pathname === '/rest/v1/organization_memberships') {
    return res.end(JSON.stringify([membership]));
  }
  if (['/rest/v1/business_transactions', '/rest/v1/stock_movements'].includes(url.pathname)) {
    const isTransaction = url.pathname.endsWith('business_transactions');
    const field = isTransaction ? 'transaction_date' : 'created_at';
    const value = isTransaction ? transactionDate : movementTime;
    historyRequests.push({ query: url.searchParams, auth: req.headers.authorization });
    const index = url.searchParams.has('or') ? 2 : 0;
    return res.end(JSON.stringify(tieIds.slice(index).map(id => ({ id, [field]: value }))));
  }
  if (url.pathname === '/rest/v1/rpc/record_opening_stock') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const input = JSON.parse(body);
      assert.deepEqual(input, {
        input_organization_id: organization.id, input_item_id: tieIds[0],
        input_location_id: tieIds[1], input_quantity: 5,
      });
      res.end(JSON.stringify(tieIds[2]));
    });
    return;
  }
  if (url.pathname === '/rest/v1/rpc/create_organization_for_current_user') {
    return res.end(JSON.stringify(organization.id));
  }
  res.statusCode = 404;
  return res.end('{}');
});

let api;
let base;
async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
before(async () => {
  process.env.VERCEL = '1';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = await listen(supabase);
  process.env.VITE_SUPABASE_ANON_KEY = 'synthetic-publishable-key';
  const { default: handler } = await import('../../api/twinvault.js');
  api = createServer(handler);
  base = await listen(api);
});
after(async () => {
  await Promise.all([api, supabase].filter(Boolean).map(server => new Promise(resolve => server.close(resolve))));
});

test('Vercel health route sees existing public Supabase configuration', async () => {
  const response = await fetch(`${base}/api/twinvault?__twinvault_route=/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'twinvault-api', configured: true });
});

test('private workspace stays protected before contacting Supabase', async () => {
  const response = await fetch(`${base}/api/v1/organizations`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Authentication required.' });
  assert.equal(downstream.length, 0);
});

test('rewritten workspace route verifies the session and returns the membership', async () => {
  const response = await fetch(`${base}/api/twinvault?__twinvault_route=/api/v1/organizations`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { organizations: [membership] });
  assert.deepEqual(downstream, [
    { path: '/auth/v1/user', auth: `Bearer ${token}`, userId: null },
    { path: '/rest/v1/organization_memberships', auth: `Bearer ${token}`, userId: `eq.${userId}` },
  ]);
});

test('a direct function request without a routed path returns a JSON 404', async () => {
  const response = await fetch(`${base}/api/twinvault`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Route not found.' });
});

test('same-origin hosted POSTs remain usable without a CORS override', async () => {
  const response = await fetch(`${base}/api/twinvault?__twinvault_route=/api/v1/organizations`, {
    method: 'POST',
    headers: { origin: base, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: organization.name }),
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { organizationId: organization.id });
});

for (const { kind, field, date } of [
  { kind: 'transactions', field: 'transaction_date', date: transactionDate },
  { kind: 'movements', field: 'created_at', date: movementTime },
]) {
  test(`hosted ${kind} history pages through records with the same ${field}`, async () => {
    const query = new URLSearchParams({
      __twinvault_route: '/api/v1/inventory/' + kind,
      organizationId: organization.id,
      limit: '2',
    });
    const request = () => fetch(`${base}/api/twinvault?${query}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const first = await request();
    assert.equal(first.status, 200);
    const page = await first.json();
    assert.deepEqual(page[kind].map(row => row.id), tieIds.slice(0, 2));
    assert.equal(page.nextCursor, `${date}~${tieIds[1]}`);
    const firstQuery = historyRequests.at(-1);
    assert.equal(firstQuery.query.get('organization_id'), 'eq.' + organization.id);
    assert.equal(firstQuery.query.get('order'), field + '.desc,id.desc');
    assert.equal(firstQuery.query.get('limit'), '3');
    assert.equal(firstQuery.auth, `Bearer ${token}`);

    query.set('cursor', page.nextCursor);
    const second = await request();
    assert.equal(second.status, 200);
    const next = await second.json();
    assert.deepEqual(next[kind].map(row => row.id), tieIds.slice(2));
    assert.equal(next.nextCursor, null);
    const filter = historyRequests.at(-1).query.get('or');
    assert.equal(filter, `(${field}.lt.${date},and(${field}.eq.${date},id.lt.${tieIds[1]}))`);

    const count = historyRequests.length;
    query.set('cursor', 'invalid-date~' + tieIds[1]);
    assert.equal((await request()).status, 400);
    query.delete('cursor');
    query.set('limit', '101');
    assert.equal((await request()).status, 400);
    assert.equal(historyRequests.length, count);
  });
}


test('opening stock uses the signed-in Vercel route and rejects financial fields', async () => {
  const url = `${base}/api/twinvault?__twinvault_route=/api/v1/inventory/opening-stock`;
  const payload = { organizationId: organization.id, itemId: tieIds[0], locationId: tieIds[1], quantity: 5 };
  const submit = (body, headers) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await submit(payload)).status, 401);
  const auth = { authorization: `Bearer ${token}` };
  assert.equal((await submit({ ...payload, unitPrice: 1 }, auth)).status, 400);
  const response = await submit(payload, auth);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { transactionId: tieIds[2], status: 'posted' });
});

test('authenticated invoice details reopen older or undated records outside the first 50', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const path = '/api/v1/invoices';
  const params = new URLSearchParams({ organizationId: organization.id });
  const response = await fetch(`${base}${path}?${params}`, { headers });
  const page = await response.json();
  assert.equal(page.invoices.length, 50);
  assert.equal(page.hasMore, true);
  assert.ok(page.invoices.every(invoice => invoice.invoice_date === '2026-12-10'));
  for (const row of olderInvoiceRows) {
    const detail = await fetch(`${base}${path}/${row.id}?${params}`, { headers });
    assert.equal(detail.status, 200);
    assert.equal(detail.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await detail.json(), { invoice: row });
    const { auth, query } = invoiceRequests.at(-1);
    assert.equal(auth, `Bearer ${token}`);
    assert.equal(query.get('id'), 'eq.' + row.id);
    assert.equal(query.get('organization_id'), 'eq.' + organization.id);
    assert.match(query.get('select'), /documents\(id,original_filename\)/);
  }
  const detailPath = `${base}${path}/${olderInvoiceRows[0].id}`;
  assert.equal((await fetch(`${detailPath}?${params}`)).status, 401);
  assert.equal((await fetch(`${base}${path}/invalid?${params}`, { headers })).status, 400);
  const wrongWorkspace = await fetch(`${detailPath}?organizationId=${tieIds[0]}`, { headers });
  assert.equal(wrongWorkspace.status, 404);
  assert.deepEqual(await wrongWorkspace.json(), { error: 'Invoice not found in this workspace.' });
});
