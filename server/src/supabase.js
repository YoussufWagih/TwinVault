import { createClient } from '@supabase/supabase-js';

// The Vercel frontend already supplies this public pair. Only use it as a
// pair, so a partial server override cannot mix two Supabase projects.
const useVercelPublicConfig = process.env.VERCEL === '1'
  && !process.env.SUPABASE_URL && !process.env.SUPABASE_ANON_KEY;
const supabaseUrl = useVercelPublicConfig ? process.env.VITE_SUPABASE_URL : process.env.SUPABASE_URL;
const supabaseAnonKey = useVercelPublicConfig ? process.env.VITE_SUPABASE_ANON_KEY : process.env.SUPABASE_ANON_KEY;

export function hasSupabaseConfig() {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

export function createUserSupabaseClient(accessToken) {
  if (!hasSupabaseConfig()) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.');
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export function createAuthVerifier() {
  if (!hasSupabaseConfig()) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.');
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
