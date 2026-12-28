import { createBrowserClient } from '@supabase/ssr';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// A refusal such as "Answer every checklist point" is normal. A missing table or function, a wrong query, no permission or a database fault is not.
const broken = (status: number, code = '') => status >= 500 || /^(42|53|54|57|58|XX)/.test(code) || /^PGRST[12]/.test(code) && code !== 'PGRST116';

const watched: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const path = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (response.status >= 400 && path.includes('/rest/v1/') && !path.includes('report_app_error')) {
    const body = await response.clone().json().catch(() => ({})) as { code?: string; message?: string };
    // Only the table or function is named, never the filters: they can hold names.
    if (broken(response.status, body.code)) void import('./report').then(r => r.reportError(body.message || `Database error ${response.status}`,
      `${init?.method || 'GET'} ${new URL(path).pathname.replace('/rest/v1/', '')} · ${response.status} ${body.code || ''}`)).catch(() => {});
  }
  return response;
};

// Cookie-based session, so the middleware can see who is signed in.
export const supabase = url && key ? createBrowserClient(url, key, { global: { fetch: watched } }) : null;
