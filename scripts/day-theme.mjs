// Writes app/day.css: the day version of every colour in app/globals.css. It runs by itself before "npm run dev" and "npm run build".
// globals.css holds the evening colours. For a colour that must differ by day, write a rule starting with "html.day" there.
import fs from 'fs';
import postcss from 'postcss';

// Parts that look the same by day: the race track, the ribbon, the login scene, number plates, car colours and printed labels.
const KEEP = /\.(track|scene|sector|marker|timing|ticker|race|screensaver|finish|idle|van|login(?=$|,|\s+form|-(scene|hills|rail|road|van|slogan))|besa-story|besa-road|besa-convoy|besa-light|besa-close|besa-text|besa-slogan|besa-steps|plate|car-|overview-km|vehicle-label-print|vehicle-batch-(label|brand|content)|label-|wordmark|toast|scanner video|color-picker)|::backdrop|\bhtml\b/;
const PAINT = /^(background(-color|-image)?|color|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|box-shadow|fill|stroke|--[\w-]+)$/;
const COLOR = /#[0-9a-f]{3,8}\b/gi;

const read = hex => { let h = hex.slice(1); if (h.length < 5) h = [...h].map(x => x + x).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).concat(h.length > 6 ? parseInt(h.slice(6, 8), 16) / 255 : 1); };
const toHsl = ([r, g, b]) => { const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)), h = M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, s, l]; };
const toRgb = ([h, s, l]) => { const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; };
const write = (rgb, alpha) => '#' + [...rgb, ...(alpha < 1 ? [alpha] : [])].map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
const light = rgb => { const [r, g, b] = rgb.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const warm = l => [40, .16, l]; // the neutral day colours have a little of the bronze in them

function text(hex) {
  const [r, g, b, a] = read(hex), [h, s, l] = toHsl([r, g, b]);
  if (l < .45) return hex; // already dark: text on bronze
  const plain = Math.max(r, g, b) - Math.min(r, g, b) < .1;
  let L = plain ? Math.max(.1, Math.min(.36, .1 + (1 - l) * .8)) : Math.min(l, .46);
  const S = plain ? .04 : Math.min(.8, s * 1.05);
  while (L > .12 && 1.05 * .76 / (light(toRgb([h, S, L])) + .05) < 5) L -= .01;
  return write(toRgb([h, S, L]), a);
}
function surface(hex) {
  const [r, g, b, a] = read(hex), [h, s, l] = toHsl([r, g, b]);
  if (a < .7) return l < .2 ? write([.2, .15, .08], a * .3) : hex; // shadows become softer, tints stay
  if (l > .34) return hex;
  if (s < .14) return write(toRgb(l < .085 ? warm(.945) : l < .125 ? warm(.995) : l < .17 ? warm(.965) : l < .24 ? warm(.92) : warm(.86)), a);
  return write(toRgb([h, Math.min(.75, s * 1.3), l < .2 ? .92 : .86]), a);
}
function line(hex) {
  const [r, g, b, a] = read(hex), [h, s, l] = toHsl([r, g, b]);
  if (a < .7 || l > .5) return hex;
  return write(toRgb(s < .14 ? warm(l < .24 ? .85 : .74) : [h, Math.min(.6, s * 1.2), .7]), a);
}

const css = fs.readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const root = postcss.parse(css);
root.walkAtRules(rule => { if (['import', 'keyframes', 'page', 'font-face'].includes(rule.name) || /print/.test(rule.params)) rule.remove(); });
root.walkComments(c => c.remove());
root.walkRules(rule => {
  const wanted = rule.selectors.filter(s => !KEEP.test(s));
  // A mid-tone fill keeps its white text, for example the red number on the bell.
  const fill = rule.nodes.find(d => d.type === 'decl' && /^background(-color)?$/.test(d.prop)), c = fill && !fill.value.includes('gradient') && fill.value.match(COLOR)?.[0];
  const strong = c && read(c)[3] > .7 && (([, s, l]) => l > .3 && l < .7 && s > .2)(toHsl(read(c)));
  rule.walkDecls(d => {
    if (!PAINT.test(d.prop)) { d.remove(); return; }
    const change = d.prop.startsWith('--') ? (/bg|panel|soft|surface|line|border/.test(d.prop) ? surface : /metal/.test(d.prop) ? null : text)
      : /^(color|fill|stroke)$/.test(d.prop) ? (strong ? null : text) : /^(border|outline)/.test(d.prop) ? line : surface;
    if (change) d.value = d.value.replace(COLOR, change);
    else if (d.prop.startsWith('--')) d.remove();
  });
  if (!wanted.length || !rule.nodes.length) { rule.remove(); return; }
  rule.selectors = wanted.map(s => s === ':root' ? 'html.day' : `html.day ${s}`);
});
root.walkAtRules(rule => { if (rule.nodes && !rule.nodes.length) rule.remove(); });
fs.writeFileSync(new URL('../app/day.css', import.meta.url), `/* Written by scripts/day-theme.mjs from globals.css. Do not edit. */\n${root.toString().replace(/\r/g, '').replace(/\n\s*\n+/g, '\n')}\n`);
