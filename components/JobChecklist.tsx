'use client';
import { useState } from 'react';
import { say, useLang } from '@/lib/language';

export type CheckItem = { id: string; text: string; done: boolean; state?: 'ok' | 'na' | 'problem'; note?: string };
export const itemState = (i: CheckItem) => i.done ? i.state || 'ok' : '';

/** The checklist of a job. Without onChange it only shows the answers. */
export default function JobChecklist({ items, onChange }: { items: CheckItem[]; onChange?: (item: CheckItem) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [noteFor, setNoteFor] = useState('');
  const states: [NonNullable<CheckItem['state']>, string, string][] = [['ok', sq ? 'Kryer' : 'Done', 'ok'], ['na', sq ? 'Nuk duhet' : 'Not needed', 'na'], ['problem', sq ? 'Problem' : 'Problem found', 'defect']];

  if (!onChange) return <ul className="tick-list">{items.map(i => { const s = itemState(i); return <li key={i.id} className={s}>
    <b>{s === 'ok' ? '✓' : s === 'na' ? '–' : s === 'problem' ? '!' : '○'}</b><span>{say(i.text, lang)}{s === 'na' && <small> · {sq ? 'Nuk duhet' : 'Not needed'}</small>}{i.note && <small className="tick-note">{i.note}</small>}</span></li>; })}</ul>;

  return <div className="job-checklist">{items.map(i => { const s = itemState(i), noted = s === 'problem' || !!i.note || noteFor === i.id; return <div key={i.id} className="point">
    <div className="point-row"><b>{say(i.text, lang)}</b>
      {!noted && <button type="button" className="text-btn" onClick={() => setNoteFor(i.id)}>{sq ? '+ Shënim' : '+ Note'}</button>}
      <div className="choices" role="group" aria-label={say(i.text, lang)}>{states.map(([v, label, tone]) =>
        <button type="button" key={v} className={tone} aria-pressed={s === v} onClick={() => onChange(s === v ? { ...i, done: false, state: undefined } : { ...i, done: true, state: v })}>{label}</button>)}</div></div>
    {noted && <input className={s === 'problem' && !i.note ? 'needed' : ''} maxLength={1000} defaultValue={i.note || ''} aria-label={sq ? 'Shënim' : 'Note'}
      placeholder={s === 'problem' ? (sq ? 'Përshkruani problemin' : 'Describe the problem') : (sq ? 'Shënim' : 'Note')} onBlur={e => { const note = e.target.value.trim(); if (note !== (i.note || '')) onChange({ ...i, note }); }} />}
  </div>; })}</div>;
}
