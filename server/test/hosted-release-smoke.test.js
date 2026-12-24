import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smokeHosted } from '../../scripts/smoke-hosted.mjs';

const origin = 'https://preview.example.test';
const organizationId = '00000000-0000-4000-8000-000000000001';
const accessToken = 'fixture-only';

test('hosted smoke runs signed-out and signed-in read-only checks without changing tenant data', async () => {
  const request = async (url, options) => {
    assert.equal(url.origin, origin);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    const payloads = {
      '/health': { service: 'twinvault-api', configured: true },
      '/api/v1/invoices': { invoices: [] },
      '/api/v1/documents': { documents: [] },
      '/api/v1/inventory/transactions': { transactions: [] },
      '/api/v1/inventory/stock': { balances: [] },
    };
    if (url.pathname === '/') return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
    if (url.pathname === '/api/v1/organizations') {
      if (!options.headers) return Response.json({ error: 'Authentication required.' }, {
        status: 401, headers: { 'cache-control': 'no-store' },
      });
      return Response.json({ organizations: [{ organizations: { id: organizationId } }] });
    }
    if (url.pathname !== '/health') {
      assert.equal(options.headers.Authorization, 'Bearer fixture-only');
      assert.equal(url.searchParams.get('organizationId'), organizationId);
    }
    return Response.json(payloads[url.pathname]);
  };
  assert.equal((await smokeHosted({ origin, request })).length, 3);
  const checks = await smokeHosted({ origin, accessToken, organizationId, request });
  assert.equal(checks.length, 8);
  assert.equal(checks.at(-1), 'stock balances');
});

test('hosted smoke refuses unsafe targets and a workspace selection without authentication', async () => {
  const request = () => assert.fail('No HTTP calls should be made.');
  await assert.rejects(smokeHosted({ origin: 'http://example.test', request }), /HTTPS/);
  await assert.rejects(smokeHosted({ origin: 'https://a:b@example.test/', request }), /origin/);
  await assert.rejects(smokeHosted({ origin: origin + '/dashboard', request }), /origin/);
  await assert.rejects(smokeHosted({ origin, organizationId, request }), /test user session/);
});

test('smoke check refuses a normal deployment during recovery and detects mismatched modes', async () => {
  const run = (health, memberships, expectedMode) => smokeHosted({
    origin, accessToken, expectedMode,
    request: async (url, options) => {
      assert.equal(options.method, 'GET');
      if (url.pathname === '/') return new Response('', { headers: { 'content-type': 'text/html' } });
      if (url.pathname === '/health') return Response.json({ service: 'twinvault-api', configured: true, readOnly: health });
      if (!options.headers) return Response.json({ error: 'Authentication required.' }, {
        status: 401, headers: { 'cache-control': 'no-store' },
      });
      return Response.json({ organizations: [], readOnly: memberships });
    },
  });
  await assert.rejects(run(false, false, 'read-only'), /write mode/);
  await assert.rejects(run(true, true, 'normal'), /write mode/);
  await assert.rejects(run(true, false, 'read-only'), /Workspace mode/);
  await assert.rejects(run(true, true, 'typo'), /normal or read-only/);
  assert.equal((await run(true, true, 'read-only')).length, 4);
});
