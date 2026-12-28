import { supabase } from './supabase';

/** Pages opened with a private link: the page is reported without the link itself. */
const linked = /^\/(quote|plan|vehicle|join)\/([^/]+)/;
const sent = new Set<string>();

// Not faults of the app: no connection, a page left while loading, and browser extensions.
const ignored = /failed to fetch|networkerror|load failed|network request failed|aborterror|aborted|resizeobserver|^script error|extension:\/\/|chunkloaderror|loading chunk|lock:sb-|notallowederror/i;

/** Tells the admin that something in the app broke. Each problem is sent once until the page is loaded again. */
export function reportError(message: string, detail = '') {
  if (!supabase || typeof window === 'undefined' || process.env.NODE_ENV !== 'production') return;
  const [, page, key] = linked.exec(location.pathname) || [];
  const clean = (text: string) => (key ? text.split(key).join('…') : text).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '…');
  const id = message + page;
  if (!message || ignored.test(message + ' ' + detail) || sent.has(id) || sent.size > 9) return;
  sent.add(id);
  void supabase.rpc('report_app_error', { p_page: page ? `/${page}` : location.pathname, p_message: clean(message), p_detail: clean(detail), p_key: key || null }).then(() => {}, () => {});
}

/** After an update, a page that was already open asks for files that are gone. Loading it again fixes that. */
export function reloadIfOld(error: { name?: string; message?: string }) {
  if (!/chunkloaderror|loading (css )?chunk|dynamically imported module/i.test(`${error.name} ${error.message}`)) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem('karvan-reloaded') || 0) < 60000) return false;
    sessionStorage.setItem('karvan-reloaded', String(Date.now()));
  } catch { return false; }
  location.reload();
  return true;
}
