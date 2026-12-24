import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('recovery keeps authenticated reads usable and blocks business writes before any data call', async t => {
  const calls = [];
  const id = '10000000-0000-4000-8000-000000000001';
  const host = await listen(t, (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    if (req.headers.authorization !== 'Bearer fixture') {
      res.statusCode = 401;
      return json({ message: 'Invalid token' });
    }
    if (path === '/auth/v1/user') return json({ id });
    calls.push([req.method, path]);
    if (path === '/rest/v1/organization_memberships') return json([{ role: 'owner', organizations: { id } }]);
    if (path === '/rest/v1/invoices') return json(['EGP', 'USD'].map((currency_code, i) => ({
      id: 'invoice-' + i, invoice_number: '000001', currency_code, supplier_name: 'Mill ' + i,
      documents: [{ id: 'file-' + i }],
    })));
    res.statusCode = 404;
    json({});
  });
  Object.assign(process.env, { SUPABASE_URL: host, SUPABASE_ANON_KEY: 'fixture', TWINVAULT_READ_ONLY: 'true' });
  const { default: handler } = await import('../../api/twinvault.js');
  const base = await listen(t, handler);
  const request = (route, method = 'GET', token = 'fixture') =>
    fetch(base + '/api/twinvault?__twinvault_route=/api/v1/' + route,
      { method, headers: token ? { Authorization: 'Bearer ' + token } : {} });
  const health = await fetch(base + '/health');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await health.json()).readOnly, true);
  assert.equal((await request('organizations', 'POST', '')).status, 401);
  assert.equal((await request('invoices', 'GET', 'expired')).status, 401);
  for (const [route, method] of [
    ['organizations', 'POST'], ['organizations/' + id + '/team', 'POST'],
    ['organizations/invitations/' + id + '/accept', 'POST'], ['documents', 'POST'],
    ['documents/' + id + '/extract', 'POST'], ['invoices', 'POST'], ['invoices/' + id, 'PATCH'],
    ['invoices/' + id, 'DELETE'], ['inventory/opening-stock', 'POST'],
    ['inventory/transactions/' + id + '/reverse', 'POST'], ['inventory/items', 'PUT'],
  ]) {
    const res = await request(route, method);
    assert.equal(res.status, 503, method + ' ' + route);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await res.json()).code, 'WORKSPACE_READ_ONLY');
  }
  assert.deepEqual(calls, []);
  const access = await (await request('organizations')).json();
  assert.equal(access.readOnly, true);
  assert.equal(access.organizations[0].organizations.id, id);
  const listing = await (await request('invoices&organizationId=' + id)).json();
  assert.deepEqual(listing.invoices.map(r => [r.invoice_number, r.currency_code, r.documents[0].id]),
    [['000001', 'EGP', 'file-0'], ['000001', 'USD', 'file-1']]);
  assert.deepEqual(calls, [['GET', '/rest/v1/organization_memberships'], ['GET', '/rest/v1/invoices']]);
});
