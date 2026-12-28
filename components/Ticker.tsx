'use client';
import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useLang } from '@/lib/language';

export type Quote = { key: string; tag: string; text: string; tone: 'good' | 'bad' | 'warn' | 'info'; when?: string; onClick?: () => void };
const signs = { good: '▲', bad: '▼', warn: '●', info: '■' };

/** A ribbon like the one of a stock exchange. It runs in a loop, so the list is there twice; screen readers get it once. */
export default function Ticker({ items, idle }: { items: Quote[]; idle?: boolean }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [paused, setPaused] = useState(false);
  // The same reading speed, however long the list is.
  const seconds = Math.max(30, Math.round(items.reduce((n, x) => n + x.tag.length + x.text.length + (x.when?.length || 0) + 8, 0) * .17));
  const half = (copy: boolean) => <ul aria-hidden={copy || undefined}>{items.map(x => {
    const body = <><i className={x.tone} aria-hidden="true">{signs[x.tone]}</i><b>{x.tag}</b><span>{x.text}</span>{x.when && <small>{x.when}</small>}</>;
    return <li key={x.key}>{x.onClick && !idle ? <button type="button" tabIndex={copy ? -1 : undefined} onClick={x.onClick}>{body}</button> : <div>{body}</div>}</li>;
  })}</ul>;
  return <section className={`ticker ${paused ? 'paused' : ''}`} aria-label={sq ? 'Përditësimet e fundit' : 'Latest updates'}>
    {!idle && <button type="button" className="ticker-pause" onClick={() => setPaused(!paused)} aria-label={paused ? (sq ? 'Vazhdo shiritin' : 'Resume the ribbon') : (sq ? 'Ndalo shiritin' : 'Pause the ribbon')}>
      {paused ? <Play size={17} /> : <Pause size={17} />}</button>}
    <div className="ticker-window"><div className="ticker-tape" style={{ animationDuration: `${seconds}s` }}>{half(false)}{half(true)}</div></div>
  </section>;
}
