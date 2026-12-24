import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export async function smokeHosted({ origin, accessToken, organizationId, expectedMode = 'normal', request = fetch }) {
  assert.ok(['normal', 'read-only'].includes(expectedMode), 'Expected normal or read-only mode.');
  const target = new URL(origin);
  assert.equal(target.protocol, 'https:', 'Use the HTTPS app origin.');
  assert.equal(target.origin, origin.replace(/\/$/, ''), 'Pass an origin, not a link with a path or credentials.');
  if (organizationId && !accessToken) throw new Error('A test user session is required with a workspace ID.');
  if (organizationId && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(organizationId)) {
    throw new Error('The test workspace ID is invalid.');
  }
  const completed = [];
  async function get(path, status, headers) {
    const response = await request(new URL(path, target), {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000), headers,
    });
    assert.equal(response.status, status, `${path.split('?')[0]} responded unexpectedly`);
    return response;
  }
  async function json(path, status, headers) {
    const response = await get(path, status, headers);
    assert.match(response.headers.get('content-type') || '', /^application\/json\b/i, `${path.split('?')[0]} must return JSON`);
    return { response, data: await response.json() };
  }

  const shell = await get('/', 200);
  assert.match(shell.headers.get('content-type') || '', /^text\/html\b/i, 'App shell must return HTML.');
  completed.push('app shell');
  const { data: health } = await json('/health', 200);
  assert.equal(health.service, 'twinvault-api');
  assert.equal(health.configured, true, 'Vercel API is missing Supabase configuration.');
  assert.equal(health.readOnly ?? false, expectedMode === 'read-only', 'Unexpected deployment write mode.');
  completed.push('same-origin API configuration');
  const { response: unauthenticated, data: denied } = await json('/api/v1/organizations', 401);
  assert.equal(denied.error, 'Authentication required.');
  assert.match(unauthenticated.headers.get('cache-control') || '', /\bno-store\b/i);
  completed.push('signed-out privacy');

  if (accessToken) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const { data: memberships } = await json('/api/v1/organizations', 200, headers);
    assert.ok(Array.isArray(memberships.organizations), 'Expected memberships from the signed-in workspace API.');
    assert.equal(memberships.readOnly ?? false, expectedMode === 'read-only', 'Workspace mode differs from deployment.');
    completed.push('signed-in memberships');
    if (organizationId) {
      assert.ok(memberships.organizations.some(member => member.organizations?.id === organizationId),
        'The signed-in account is not a member of the test workspace.');
      const org = encodeURIComponent(organizationId);
      const probes = [
        ['invoices', `/api/v1/invoices?organizationId=${org}&limit=1`, 'invoices'],
        ['invoice originals', `/api/v1/documents?organizationId=${org}`, 'documents'],
        ['inventory transactions', `/api/v1/inventory/transactions?organizationId=${org}&limit=1`, 'transactions'],
        ['stock balances', `/api/v1/inventory/stock?organizationId=${org}`, 'balances'],
      ];
      for (const [label, path, arrayKey] of probes) {
        const { data } = await json(path, 200, headers);
        assert.ok(Array.isArray(data[arrayKey]), `${label}: unexpected response shape.`);
        completed.push(label);
      }
    }
  }
  return completed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const checks = await smokeHosted({
      origin: process.env.TWINVAULT_SMOKE_ORIGIN,
      expectedMode: process.env.TWINVAULT_SMOKE_MODE,
      accessToken: process.env.TWINVAULT_SMOKE_TOKEN,
      organizationId: process.env.TWINVAULT_SMOKE_ORG,
    });
    console.log('Passed: ' + checks.join(', ') + '.');
    if (!process.env.TWINVAULT_SMOKE_TOKEN) console.log('Signed-in checks skipped: no test session supplied.');
    else if (!process.env.TWINVAULT_SMOKE_ORG) console.log('Workspace checks skipped: no test workspace supplied.');
  } catch (error) {
    // Never print response bodies, credentials, tenant IDs, or raw fetch errors.
    console.error(error.code === 'ERR_ASSERTION' ? error.message : 'Hosted smoke check could not complete. Verify origin, access and HTTPS redirects.');
    process.exitCode = 1;
  }
}
