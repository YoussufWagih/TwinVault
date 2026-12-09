import 'dotenv/config';
import app from './app.js';
import { hasSupabaseConfig } from './supabase.js';

const port = Number(process.env.PORT || 4000);

if (!hasSupabaseConfig()) {
  console.warn('TwinVault API is starting without Supabase configuration. Authenticated routes will not work until environment variables are set.');
}

app.listen(port, () => {
  console.log(`TwinVault API listening on port ${port}`);
});
