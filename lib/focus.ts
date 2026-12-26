/** Scrolls to the part of the page the person has to work on, and marks it for a moment. */
export function spotlight(selector: string, tries = 25) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) { if (tries) setTimeout(() => spotlight(selector, tries - 1), 120); return; }
  // Panels above it may still be loading, so the position is corrected once.
  const show = () => el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  show(); setTimeout(show, 600);
  el.classList.add('spotlight');
  setTimeout(() => el.classList.remove('spotlight'), 3500);
}
