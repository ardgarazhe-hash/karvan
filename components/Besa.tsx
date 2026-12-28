'use client';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import besa from '@/lib/besa.json';
import { useLang } from '@/lib/language';

const SEEN = 'karvan-besa-seen';
const { symbol, story, values, buttons } = besa;

/** The caravan's lantern: KARVAN's second symbol, for good faith. It never replaces the logo. */
export function Lantern({ size = 28 }: { size?: number }) {
  return <svg className="lantern" width={size} height={size} viewBox={symbol.viewBox} aria-hidden="true">
    <g fill="none" stroke="var(--lantern-frame)" strokeWidth={symbol.frame.strokeWidth} strokeLinecap="round" strokeLinejoin="round">{symbol.frame.paths.map(d => <path key={d} d={d} />)}</g>
    <path className="lantern-flame" fill="var(--lantern-flame)" d={symbol.flame.path} />
  </svg>;
}

/** "Our promise": a button that opens the story. With "firstVisit" the story also opens by itself, once in each browser. */
export default function Besa({ firstVisit = false, className = '' }: { firstVisit?: boolean; className?: string }) {
  const [lang] = useLang();
  const [scene, setScene] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const last = scene === story.scenes.length - 1;
  const open = () => { setScene(0); if (!dialog.current?.open) dialog.current?.showModal(); };

  useEffect(() => {
    if (!firstVisit) return;
    try {
      if (localStorage.getItem(SEEN)) return;
      localStorage.setItem(SEEN, '1');
    } catch { return; } // it cannot be remembered, so it would open every time
    setScene(0);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [firstVisit]);

  return <>
    <button type="button" className={`besa-open ${className}`} onClick={open}><Lantern size={26} />{buttons.open[lang]}</button>
    <dialog ref={dialog} className={`besa-story scene-${scene}`} aria-labelledby="besa-title" onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
      <div className="besa-story-in">
        <div className="besa-road" aria-hidden="true">
          <div className="besa-convoy">{[0, 1, 2].map(n => <img key={n} src="/scene/van.webp" alt="" />)}</div>
          <span className="besa-light"><Lantern size={84} /></span>
        </div>
        <button type="button" className="besa-close" aria-label={buttons.close[lang]} onClick={() => dialog.current?.close()}><X size={20} /></button>
        <div className="besa-text">
          <h2 id="besa-title">{story.title[lang]}</h2>
          <p aria-live="polite">{story.scenes[scene][lang]}</p>
          {last && <><ul>{values.map(v => <li key={v.id}><b>{v.title[lang]}</b><span>{v.text[lang]}</span></li>)}</ul><p className="besa-slogan">{story.slogan[lang]}</p></>}
          <div className="besa-actions"><span className="besa-steps" aria-hidden="true">{story.scenes.map((_, n) => <i key={n} className={n === scene ? 'on' : ''} />)}</span>
            <button type="button" className="primary-btn" onClick={() => last ? dialog.current?.close() : setScene(scene + 1)}>{buttons[last ? 'close' : 'next'][lang]}</button></div>
        </div>
      </div>
    </dialog>
  </>;
}

/** The promise on the client's quote page. The database keeps it: extra work joins a job only when the client accepts it. */
export function BesaLine() {
  const [lang] = useLang();
  const line = besa.placements.find(p => p.id === 'quote')?.line;
  return line ? <p className="besa-line"><Lantern size={26} />{line[lang]}</p> : null;
}
