import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';

const token = 'synthetic-user-token';
const userId = '00000000-0000-4000-8000-000000000001';
const organization = { id: '00000000-0000-4000-8000-000000000002', name: 'Test workspace' };
const membership = { role: 'owner', status: 'active', organizations: organization };
const downstream = [];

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
  if (url.pathname === '/rest/v1/organization_memberships') {
    return res.end(JSON.stringify([membership]));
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
