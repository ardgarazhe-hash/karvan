import { useSyncExternalStore } from 'react';

/** "auto" is day from 7:00 to 19:00. lib/theme-script.ts sets the same class before the first picture. */
export type Theme = 'auto' | 'day' | 'night';
const KEY = 'karvan-theme';
const listeners = new Set<() => void>();

function getTheme(): Theme { try { const v = localStorage.getItem(KEY); return v === 'day' || v === 'night' ? v : 'auto'; } catch { return 'auto'; } }
function isDay() { const t = getTheme(), h = new Date().getHours(); return t === 'day' || (t === 'auto' && h >= 7 && h < 19); }
function apply() { document.documentElement.classList.toggle('day', isDay()); listeners.forEach(notify => notify()); }
export function setTheme(theme: Theme) { try { localStorage.setItem(KEY, theme); } catch { /* until the page is closed */ } apply(); }

let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(notify: () => void) {
  if (!listeners.size) { timer = setInterval(() => { if (isDay() !== document.documentElement.classList.contains('day')) apply(); }, 60000); window.addEventListener('storage', apply); }
  listeners.add(notify);
  return () => { listeners.delete(notify); if (!listeners.size) { clearInterval(timer); window.removeEventListener('storage', apply); } };
}
export function useTheme() {
  const theme = useSyncExternalStore<Theme>(subscribe, getTheme, () => 'auto');
  const day = useSyncExternalStore(subscribe, isDay, () => false);
  return { theme, day, setTheme };
}
