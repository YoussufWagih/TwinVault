import { createAuthVerifier, createUserSupabaseClient } from '../supabase.js';

let authVerifier;

export async function requireAuth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const accessToken = match[1];
  try {
    // getUser(jwt) verifies the token against Supabase Auth; do not trust decoded JWT claims alone.
    authVerifier ??= createAuthVerifier();
    const { data, error } = await authVerifier.auth.getUser(accessToken);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }

    req.user = data.user;
    req.supabase = createUserSupabaseClient(accessToken);
    return next();
  } catch (error) {
    return next(error);
  }
}
