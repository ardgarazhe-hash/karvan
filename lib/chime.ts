let ctx: AudioContext | null = null;
let waiting = false;

export const soundOn = () => { try { return localStorage.getItem('karvan-sound') !== 'off'; } catch { return true; } };
export const setSound = (on: boolean) => { try { localStorage.setItem('karvan-sound', on ? 'on' : 'off'); } catch { /* applies until reload */ } };

/** Browsers only allow sound after the first click or key press, so an early chime waits for it. */
export function prepareChime() {
  const ready = () => {
    ctx ??= new AudioContext();
    void ctx.resume().then(() => { if (waiting) { waiting = false; chime(); } });
  };
  window.addEventListener('pointerdown', ready);
  window.addEventListener('keydown', ready);
  return () => { window.removeEventListener('pointerdown', ready); window.removeEventListener('keydown', ready); };
}

export function chime() {
  if (!soundOn()) return;
  if (!ctx || ctx.state !== 'running') { waiting = true; return; }
  [[880, 0], [1174.7, .16], [1568, .32]].forEach(([tone, delay]) => {
    const at = ctx!.currentTime + delay, o = ctx!.createOscillator(), g = ctx!.createGain();
    o.type = 'sine'; o.frequency.value = tone;
    g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(.22, at + .02); g.gain.exponentialRampToValueAtTime(.0001, at + .5);
    o.connect(g).connect(ctx!.destination); o.start(at); o.stop(at + .55);
  });
}
