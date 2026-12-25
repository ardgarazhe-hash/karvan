import { createBrowserClient } from '@supabase/ssr';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
// Cookie-based session, so the middleware can see who is signed in.
export const supabase = url && key ? createBrowserClient(url, key) : null;
