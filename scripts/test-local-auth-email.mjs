import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';

// Only accept fixed local endpoints. Never print a verification URL or token.
const app = 'http://127.0.0.1:5173/';
const authOrigin = 'http://127.0.0.1:54321';
const mailOrigin = 'http://127.0.0.1:54324';
const config = JSON.parse(await readFile(process.argv[2], 'utf8'));
assert.ok(new URL(config.API_URL).origin === authOrigin, 'Not the disposable API');
const publicKey = config.ANON_KEY ?? config.PUBLISHABLE_KEY;
assert.ok(publicKey, 'Disposable API key missing');
const client = () => createClient(authOrigin, publicKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
});
const email = `synthetic-${randomUUID()}@example.test`;
const password = randomUUID();
const newPassword = randomUUID();

function checked(result, step) {
  if (result.error) throw new Error(`${step} failed (${result.error.status ?? 'unknown'})`);
  return result.data;
}

async function localFetch(url) {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5_000) });
}

async function messageLink(seen) {
  for (let i = 0; i < 24; i++) {
    const list = await localFetch(mailOrigin + '/api/v1/messages');
    assert.ok(list.ok, 'Mailpit list failed');
    const data = await list.json();
    const matched = data.messages?.find(m => !seen.has(m.ID) && m.To?.some(to => to.Address === email));
    if (matched) {
      seen.add(matched.ID);
      const result = await localFetch(mailOrigin + '/api/v1/message/' + encodeURIComponent(matched.ID));
      assert.ok(result.ok, 'Mailpit detail failed');
      const mail = await result.json();
      const href = mail.HTML?.match(/href="([^"]+\/auth\/v1\/verify\?[^"]+)"/i)?.[1];
      assert.ok(href, 'No verification link in synthetic email');
      const url = new URL(href.replaceAll('&amp;', '&'));
      assert.ok(url.origin === authOrigin && url.pathname === '/auth/v1/verify', 'Not the local verification endpoint');
      return url;
    }
    await sleep(500);
  }
  throw new Error('Expected synthetic email did not arrive in Mailpit');
}

async function redeem(url, type) {
  const response = await localFetch(url);
  assert.ok([302, 303].includes(response.status), 'Auth verification did not redirect');
  const redirect = new URL(response.headers.get('location'));
  assert.ok(redirect.origin + redirect.pathname === app, 'Unexpected callback origin or route');
  const hash = new URLSearchParams(redirect.hash.slice(1));
  assert.ok(hash.get('type') === type, 'Unexpected callback flow');
  const access_token = hash.get('access_token');
  const refresh_token = hash.get('refresh_token');
  assert.ok(access_token && refresh_token, 'Callback is missing a session');
  const fresh = client();
  const { user } = checked(await fresh.auth.setSession({ access_token, refresh_token }), 'Redeem callback session');
  return { fresh, user };
}

let step = 'signup';
try {
  const seen = new Set();
  // Same callback options as the app: signup uses the project Site URL.
  const signup = checked(await client().auth.signUp({ email, password }), 'Create synthetic account');
  assert.ok(signup.user && !signup.session, 'Signup should wait for email confirmation');
  assert.ok((await client().auth.signInWithPassword({ email, password })).error, 'Unconfirmed login should fail');
  step = 'confirmation';
  const confirmation = await redeem(await messageLink(seen), 'signup');
  assert.equal(confirmation.user.id, signup.user.id);
  const confirmed = checked(await client().auth.signInWithPassword({ email, password }), 'Fresh confirmed sign-in');
  assert.equal(confirmed.user.id, signup.user.id);
  console.log('Signup required email confirmation; the link enabled fresh sign-in.');

  await sleep(1100); // Honor the local provider’s configured send cooldown.
  step = 'password recovery';
  checked(await client().auth.resetPasswordForEmail(email, { redirectTo: app }), 'Request recovery');
  const recovery = await redeem(await messageLink(seen), 'recovery');
  assert.equal(recovery.user.id, signup.user.id);
  checked(await recovery.fresh.auth.updateUser({ password: newPassword }), 'Save changed password');
  assert.ok((await client().auth.signInWithPassword({ email, password })).error, 'The old password should fail');
  const changed = checked(await client().auth.signInWithPassword({ email, password: newPassword }), 'Fresh sign-in with changed password');
  assert.equal(changed.user.id, signup.user.id);
  console.log('Recovery link changed the password; fresh sign-in kept the original account.');
} catch (error) {
  console.error(`Synthetic email test stopped at ${step}: ${error instanceof assert.AssertionError ? error.message : error.message.replace(/https?:\/\/\S+/g, '[redacted URL]')}`);
  process.exitCode = 1;
}
