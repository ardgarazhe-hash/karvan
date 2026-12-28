'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import circuit from '@/lib/circuit.json';
import { carColors } from '@/lib/brands';

export type Tone = 'red' | 'yellow' | 'green';
/* The picture of the circuit was rendered once from a 3D model (public/scene). lib/circuit.json says where the lanes are in that picture:
   x and y in percent, the size of a van, and which of its 48 directions is seen there. "lap" is the inner lane, "stand" the outer one. */
type Spot = number[];
type Lane = 'lap' | 'stand' | 'pit';
const lanes = circuit as unknown as Record<Lane | 'left' | 'right', Spot[]>;
const VAN = 64; // the squares of the van pictures show 64 units of the model
export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The place at "percent" of the lane. The circuit has no end, the pit lane has. */
function spot(lane: Lane, percent: number) {
  const list = lanes[lane], round = lane !== 'pit', at = percent / 100 * (round ? list.length : list.length - 1);
  const i = Math.floor(at), k = at - i, a = list[round ? (i % list.length + list.length) % list.length : Math.min(i, list.length - 1)], b = list[round ? (i + 1) % list.length : Math.min(i + 1, list.length - 1)];
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, size: a[2] + (b[2] - a[2]) * k, turn: Math.round(k < .5 ? a[3] : b[3]) % 48 };
}
function put(el: HTMLElement, lane: Lane, percent: number) {
  const p = spot(lane, percent), picture = `${p.turn % 8 / 7 * 100}% ${Math.floor(p.turn / 8) / 5 * 100}%`;
  el.style.left = `${p.x}%`; el.style.top = `${p.y}%`; el.style.width = `${p.size * VAN}%`; el.style.zIndex = String(Math.round(p.y * 10));
  el.style.setProperty('--turn', picture);
}
const paintOf = (color?: string) => carColors.find(c => c[0] === color)?.[3] || '#f4f4f2';
const Van = ({ color }: { color?: string }) => <span className="van" aria-hidden="true"><i style={{ backgroundColor: paintOf(color) }} /></span>;

/** One vehicle of the workshop. When its place changes it drives there along the track. */
export function Marker({ lane, at, tone, label, title, color, onClick }: { lane: Lane; at: number; tone: Tone; label: string; title: string; color?: string; onClick?: () => void }) {
  const place = useRef<HTMLButtonElement>(null), now = useRef<number | null>(null);
  useEffect(() => {
    const el = place.current;
    if (!el) return;
    const from = now.current ?? Math.max(0, at - 12);
    const go = (percent: number) => { now.current = percent; put(el, lane, percent); };
    if (still()) { go(at); return; }
    const time = 1200 + Math.abs(at - from) * 60;
    let frame = 0, begin = 0;
    const step = (t: number) => {
      begin ||= t;
      const k = Math.min(1, (t - begin) / time);
      go(from + (at - from) * (k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    go(from);
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [lane, at]);
  return <button ref={place} type="button" className={`marker ${tone}`} title={title} aria-label={title} onClick={onClick}><Van color={color} /><b>{label}</b></button>;
}

/** Vehicles in service drive around all the time, in their own colours. */
function Laps({ colors, moving }: { colors: (string | undefined)[]; moving: boolean }) {
  const box = useRef<HTMLDivElement>(null), ahead = useRef(0), count = colors.length;
  useEffect(() => {
    const cars = [...(box.current?.children || [])] as HTMLElement[];
    const show = () => cars.forEach((car, i) => put(car, 'lap', ahead.current + i * 100 / cars.length + (i % 3) * 2.2));
    show();
    if (!moving || still()) return;
    let frame = 0, last = 0;
    // 30 pictures a second are enough, and leave an older computer free for other work.
    const step = (t: number) => { frame = requestAnimationFrame(step); if (t - last < 31) return; ahead.current = (ahead.current + Math.min(200, last ? t - last : 0) / 700) % 100; last = t; show(); };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [count, moving]);
  return <div ref={box} className="track-laps">{colors.map((c, i) => <span className="lapping" key={i}><Van color={c} /></span>)}</div>;
}

/** The scene: the picture, the lights of the sectors, the vehicles in service, and what stands on it. */
export default function Circuit({ sectors, running, moving, cars, children }: { sectors: (Tone | '')[]; running: (string | undefined)[]; moving: boolean; cars: ReactNode; children: ReactNode }) {
  const part = lanes.left.length / sectors.length;
  const line = (side: 'left' | 'right', i: number) => Array.from({ length: part - 1 }, (_, k) => lanes[side][(i * part + k + 1) % lanes[side].length]).map(p => `${p[0]},${p[1] * .5625}`).join(' ');
  return <div className="scene"><div className="scene-in"><div className="scene-land">
    <div className="scene-picture" />
    <div className="scene-clouds" />
    <svg viewBox="0 0 100 56.25" aria-hidden="true">{sectors.flatMap((tone, i) => tone ? (['left', 'right'] as const).map(side => <polyline key={`${i}${side}`} className={`track-sector ${tone}`} points={line(side, i)} />) : [])}</svg>
    <Laps colors={running} moving={moving} />
    {cars}</div>
    {children}
  </div></div>;
}
