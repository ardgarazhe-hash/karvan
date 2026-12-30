'use client';
import { useEffect, useState } from 'react';
import { ScanLine, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { numberLocale, priorityText, sayError, useLang } from '@/lib/language';
import { partKey, priorities, type Priority } from '@/lib/stock';
import CodeScanner from './CodeScanner';

type Found = { id: string; name: string; brand: string | null; number: string | null; location: string | null; free: number; incoming: number };
/** What is being asked for: a part in storage, or a new one by name or number. */
export type PartDraft = { text: string; number: string; stock: Found | null; quantity: string; priority: Priority };
export const emptyPart: PartDraft = { text: '', number: '', stock: null, quantity: '1', priority: 'normal' };
export const partTyped = (d: PartDraft) => !!(d.stock || d.text.trim() || d.number.trim());

/** Searches storage while the name or number is typed. A part that is not there becomes a new request. */
export default function PartPicker({ draft, busy, label, onChange, onAdd }: { draft: PartDraft; busy: boolean; label: string; onChange: (draft: PartDraft) => void; onAdd: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [found, setFound] = useState<{ text: string; rows: Found[] } | null>(null);
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState('');
  const text = draft.text.trim(), num = (n: number) => Number(n).toLocaleString(numberLocale(lang), { maximumFractionDigits: 2 });

  useEffect(() => {
    if (draft.stock || text.length < 2) { setFound(null); return; }
    let alive = true;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase!.rpc('search_parts', { p_text: text });
      if (!alive) return;
      setMsg(error?.message || ''); setFound(error ? null : { text, rows: (data || []) as Found[] });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [text, draft.stock]);

  const available = (p: Found) => p.free > 0 ? { tone: 'ready', text: `${sq ? 'Në magazinë' : 'In stock'}: ${num(p.free)}` }
    : p.incoming > 0 ? { tone: 'waiting', text: `${sq ? 'Në ardhje' : 'Incoming'}: ${num(p.incoming)}` } : { tone: 'attention', text: sq ? 'Nuk ka në magazinë' : 'Not in stock' };
  const line = (p: Found) => { const a = available(p); return <><span><b>{p.name}</b><small>{[p.number, p.brand, p.location && `${sq ? 'Rafti' : 'Shelf'} ${p.location}`].filter(Boolean).join(' · ')}</small></span><em className={`status ${a.tone}`}>{a.text}</em></>; };
  const field = sq ? 'Emri ose numri i pjesës' : 'Part name or number';

  return <form className="part-picker" onSubmit={e => { e.preventDefault(); onAdd(); }}>
    {draft.stock ? <div className="part-chosen">{line(draft.stock)}<button type="button" className="icon-btn" aria-label={sq ? 'Zgjidh pjesë tjetër' : 'Choose another part'} onClick={() => onChange({ ...draft, stock: null })}><X size={18} /></button></div> : <>
      <div className="part-search"><label>{field}<input className="part-text" value={draft.text} maxLength={200} autoComplete="off" onChange={e => onChange({ ...draft, text: e.target.value })} /></label>
        <button type="button" className="secondary-btn" onClick={() => setScan(true)}><ScanLine size={20} />{sq ? 'Skano' : 'Scan'}</button></div>
      {found && <div className="part-results" role="group" aria-label={sq ? 'Pjesët në magazinë' : 'Parts in storage'}>
        {found.rows.map(p => <button type="button" key={p.id} onClick={() => onChange({ ...draft, stock: p, number: '' })}>{line(p)}</button>)}
        <p>{found.rows.length ? (sq ? 'Nuk është asnjë nga këto? Shtojeni si kërkesë të re.' : 'None of these? Add it as a new request.') : (sq ? 'Nuk gjendet në magazinë. Do të shtohet si kërkesë e re.' : 'Not found in storage. It will be added as a new request.')}</p>
        <label>{sq ? 'Numri i pjesës (nëse e dini)' : 'Part number (if you know it)'}<input className="part-number" value={draft.number} maxLength={200} autoComplete="off" onChange={e => onChange({ ...draft, number: e.target.value })} /></label></div>}</>}
    <div className="part-details">
      <label>{sq ? 'Sasia' : 'Quantity'}<input className="part-quantity" inputMode="decimal" value={draft.quantity} onChange={e => onChange({ ...draft, quantity: e.target.value })} /></label>
      <div className="part-priority"><span>{sq ? 'Përparësia' : 'Priority'}</span><div className="choices" role="group" aria-label={sq ? 'Përparësia' : 'Priority'}>{priorities.map(p =>
        <button type="button" key={p} className={p === 'urgent' ? 'defect' : p === 'normal' ? 'ok' : 'na'} aria-pressed={draft.priority === p} onClick={() => onChange({ ...draft, priority: p })}>{priorityText(p, lang)}</button>)}</div></div>
      <button type="submit" className="primary-btn" disabled={busy}>{label}</button></div>
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
    {scan && <CodeScanner onClose={() => setScan(false)} onCode={code => { setScan(false);
      void supabase!.rpc('search_parts', { p_text: code }).then(({ data }) => { const hit = ((data || []) as Found[]).filter(p => partKey(p.number || '') === partKey(code)); onChange({ ...draft, text: code, number: '', stock: hit.length === 1 ? hit[0] : null }); }); }} />}
  </form>;
}
