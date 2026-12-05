import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const isServer = typeof window === 'undefined';
const supabaseKey = isServer
  ? process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
  : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: !isServer,
    autoRefreshToken: !isServer,
    detectSessionInUrl: !isServer,
  },
  global: {
    headers: {
      'x-client-info': isServer ? 'eliana-pos-server-stateless' : 'eliana-pos-client',
    },
  },
});

export function getSupabaseServerAdmin() {
  return supabase;
}
