'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLang } from '@/lib/language';

const KEY = 'karvan-screensaver', CHOICES = [0, 2, 5, 10, 30], FADE = 450;
/** Minutes without activity, or 0 for never. Remembered in this browser. */
const minutes = () => { try { const v = localStorage.getItem(KEY); return v === null || !CHOICES.includes(Number(v)) ? 5 : Number(v); } catch { return 5; } };
/** The camera or an open document is being used, although the mouse does not move. */
const busy = () => document.hidden || !!document.querySelector('video') || document.activeElement?.tagName === 'IFRAME';

/** "auto" starts after a time without activity, and any activity ends it. "wall" is started with the button for a screen on the wall: it stays awake until a click or a key. */
export function useScreensaver(enabled: boolean) {
  const [mode, setMode] = useState<'' | 'auto' | 'wall'>('');
  const last = useRef(0);
  useEffect(() => {
    if (!enabled || mode) return;
    last.current = Date.now();
    const active = () => { last.current = Date.now(); };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'visibilitychange'];
    events.forEach(e => document.addEventListener(e, active, { capture: true, passive: true }));
    const timer = setInterval(() => {
      if (busy()) { active(); return; }
      if (minutes() && Date.now() - last.current >= minutes() * 6e4) setMode('auto');
    }, 2000);
    return () => { clearInterval(timer); events.forEach(e => document.removeEventListener(e, active, { capture: true })); };
  }, [enabled, mode]);
  const start = () => { document.documentElement.requestFullscreen?.().catch(() => { /* it still covers the page */ }); setMode('wall'); };
  const stop = useCallback(() => setMode(''), []);
  return { mode: enabled ? mode : '' as const, start, stop };
}

/** Covers the page, which stays as it was. The click or key that ends it does nothing else. */
export default function Screensaver({ mode, onClose, children }: { mode: 'auto' | 'wall'; onClose: () => void; children: ReactNode }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [leaving, setLeaving] = useState(false);
  // Before it is painted, so no key or click can reach the page below.
  useLayoutEffect(() => {
    let done = false, from: { x: number; y: number } | null = null, timer: ReturnType<typeof setTimeout>, lock: WakeLockSentinel | null = null;
    const leave = () => {
      if (done) return;
      done = true; setLeaving(true);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => { /* already closed */ });
      timer = setTimeout(onClose, FADE);
    };
    const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); leave(); };
    // Browsers report a move when something new appears under a mouse that lies still.
    const move = (e: PointerEvent) => { if (mode === 'wall') return; from ||= { x: e.clientX, y: e.clientY }; if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 12) leave(); };
    const wheel = () => { if (mode === 'auto') leave(); };
    const screen = () => { if (!document.fullscreenElement) leave(); };
    // Only the screen on the wall is kept awake; a laptop may still go to sleep.
    const awake = () => { if (mode === 'wall' && !document.hidden) navigator.wakeLock?.request('screen').then(l => { if (done) void l.release(); else lock = l; }).catch(() => { /* not available */ }); };
    awake();
    window.addEventListener('keydown', swallow, true); window.addEventListener('pointerdown', swallow, true); window.addEventListener('click', swallow, true);
    window.addEventListener('pointermove', move, true); window.addEventListener('wheel', wheel, { capture: true, passive: true });
    document.addEventListener('fullscreenchange', screen); document.addEventListener('visibilitychange', awake);
    return () => {
      done = true; clearTimeout(timer); void lock?.release();
      window.removeEventListener('keydown', swallow, true); window.removeEventListener('pointerdown', swallow, true); window.removeEventListener('click', swallow, true);
      window.removeEventListener('pointermove', move, true); window.removeEventListener('wheel', wheel, true);
      document.removeEventListener('fullscreenchange', screen); document.removeEventListener('visibilitychange', awake);
    };
  }, [mode, onClose]);
  return createPortal(<div className={`screensaver ${leaving ? 'leaving' : ''}`} role="dialog" aria-modal="true" aria-label={sq ? 'Pamja e pistës. Shtypni një tast për t’u kthyer.' : 'Track view. Press any key to return.'}>
    <div className="screensaver-drift">{children}</div></div>, document.body);
}

export function ScreensaverSetting() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => setValue(minutes()), []);
  const choose = (n: number) => { setValue(n); try { localStorage.setItem(KEY, String(n)); } catch { /* until reload */ } };
  return <div className="module-card choice-setting"><h2>{sq ? 'Pista kur nuk përdoret kompjuteri' : 'Track when the computer is not used'}</h2>
    <p>{sq ? 'Pas kësaj kohe pa veprim, pista mbulon ekranin. Puna juaj mbetet e hapur poshtë saj. Vlen vetëm për këtë kompjuter.' : 'After this time without activity, the track covers the screen. Your work stays open under it. This applies to this computer only.'}</p>
    <label>{sq ? 'Shfaqe pas' : 'Show after'} <select value={value ?? 5} onChange={e => choose(Number(e.target.value))}>
      {CHOICES.map(n => <option key={n} value={n}>{n ? (sq ? `${n} minutash` : `${n} minutes`) : (sq ? 'Asnjëherë' : 'Never')}</option>)}</select></label>
    <p>{sq ? 'Emrat e klientëve dhe shumat nuk shfaqen aty, por targat po. Pista nuk e mbyll llogarinë: kyçeni kompjuterin kur largoheni.' : 'Client names and amounts are not shown there, but plate numbers are. The track does not sign you out: lock the computer when you leave.'}</p></div>;
}
