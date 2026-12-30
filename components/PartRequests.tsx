'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, priorityText, sayError, useLang } from '@/lib/language';
import { localDay, partState, priorities, type JobPart, type Part, type PartRequest } from '@/lib/stock';
import type { Target } from '@/lib/tasks';

type Entry = { quantity?: string; price?: string; date?: string };

/** Parts asked for by an inspection, or during a repair. The admin confirms price and availability; then the client gets the quote, or the extra work. */
export default function PartRequests({ rows, parts, needs, onLink, onNew, onChanged, onOpen }: { rows: PartRequest[]; parts: Part[]; needs: JobPart[];
  onLink: (id: string, partId: string) => Promise<boolean>; onNew: (request: { id: string; description: string }) => void; onChanged: () => Promise<unknown>; onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [typed, setTyped] = useState<Record<string, Entry>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ order: string; text: string } | null>(null);
  const num = (n: number) => Number(n).toLocaleString(numberLocale(lang), { maximumFractionDigits: 2 });

  const values = (r: PartRequest) => {
    const part = parts.find(p => p.id === r.part_id), need = needs.find(n => n.id === r.id), price = Number(r.work_order_items?.unit_price) || Number(part?.sale_price) || 0;
    const quantity = typed[r.id]?.quantity ?? String(Number(r.quantity)), free = part ? part.quantity - part.reserved : 0;
    const state: JobPart['state'] = !part ? 'unlinked' : Number(quantity) <= free ? 'in_stock' : Number(quantity) <= free + part.incoming ? 'incoming' : 'to_order';
    return { part, state, quantity, price: typed[r.id]?.price ?? (price ? String(price) : ''), date: typed[r.id]?.date ?? (state === 'incoming' && need?.expected_at || '') };
  };
  const set = (id: string, patch: Entry) => setTyped(t => ({ ...t, [id]: { ...t[id], ...patch } }));
  const finish = async (order: string, error: { message: string } | null) => { setMsg(error && { order, text: error.message }); if (!error) await onChanged(); setBusy(false); };
  const confirmParts = async (order: string, own: PartRequest[]) => {
    setBusy(true);
    const { error } = await supabase!.rpc('confirm_parts', { p_order: order, p_lines: own.map(r => { const v = values(r); return { id: r.id, quantity: Number(v.quantity) || 0, price: Number(v.price), available_on: v.state === 'in_stock' ? null : v.date || null }; }) });
    await finish(order, error);
  };
  // A part of the first quote leaves the quote too.
  const drop = async (r: PartRequest) => {
    if (!window.confirm(sq ? `Pjesa "${r.description}" nuk duhet? Hiqet nga puna.` : `Is "${r.description_en || r.description}" not needed? It is removed from the job.`)) return;
    setBusy(true);
    const { data, error } = r.source_item_id ? await supabase!.from('work_order_items').delete().eq('id', r.source_item_id).select('id') : await supabase!.from('job_parts').delete().eq('id', r.id).select('id');
    await finish(r.work_order_id, error || (data?.length ? null : { message: 'This request has changed. Refresh the list.' }));
  };

  if (!rows.length) return <p className="panel empty">{sq ? 'Nuk ka kërkesa për pjesë.' : 'There are no part requests.'}</p>;
  // Jobs with urgent parts come first.
  const rank = (order: string) => Math.min(...rows.filter(r => r.work_order_id === order).map(r => priorities.indexOf(r.priority)));
  return <>{[...new Set(rows.map(r => r.work_order_id))].sort((a, b) => rank(a) - rank(b)).map(order => {
    const own = rows.filter(r => r.work_order_id === order).sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority)), job = own[0].work_orders, ready = own.filter(r => values(r).price.trim() !== '');
    const during = job.status !== 'open', asks = during && !!job.client_confirmed_at && (!!job.source_inspection_id || !!job.parent_order_id || job.planned_service);
    const found = during ? [] : [...new Set((job.evaluation || []).map(f => say(f.source, lang)))];
    return <section className="panel stock-panel part-request" id={`request-${order}`} key={order}>
      <div className="category-head"><h2><button type="button" className="text-btn" onClick={() => onOpen({ kind: 'order', id: order, focus: during ? '.job-parts' : '.quote-editor' })}>{job.vehicles?.registration || '—'}</button> <small>{job.vehicles?.make} {job.vehicles?.model}</small></h2>
        <span className="status attention">{sq ? 'Për t’u konfirmuar' : 'To confirm'} · {own.length}</span></div>
      <p className="muted">{[own[0].technician && `${sq ? 'Tekniku' : 'Technician'}: ${own[0].technician}`, dateText(new Date(during ? own[0].created_at : job.created_at), lang, 'dateTime'), found.length > 0 && `${sq ? 'Gjetjet' : 'Findings'}: ${found.join(', ')}`].filter(Boolean).join(' · ')}</p>
      {during && <p>{asks ? (sq ? 'Kërkuar gjatë riparimit. Pasi ta konfirmoni, dërgojani klientit si punë shtesë. Me çmimin 0, pjesa shtohet pa pyetur klientin.' : 'Requested during the repair. Once confirmed, send it to the client as extra work. With price 0, the part is added without asking the client.')
        : (sq ? 'Kërkuar gjatë riparimit. Kjo punë nuk ka ofertë, prandaj pjesa shtohet sapo ta konfirmoni.' : 'Requested during the repair. This job has no quote, so the part is added as soon as you confirm it.')}</p>}
      {own.map(r => { const v = values(r), tag = partState(v.state, sq); return <div className="request-row" key={r.id}>
        <div className="request-part"><b>{sq ? r.description : r.description_en || r.description}</b>
          {r.priority !== 'normal' && <span className={`status ${r.priority === 'urgent' ? 'attention' : 'archived'}`}>{priorityText(r.priority, lang)}</span>}
          <span className={`status ${tag.tone}`}>{tag.label}</span>
          {v.part && <small>{[v.part.name !== r.description && v.part.name, v.part.codes[0], `${sq ? 'Gjendja' : 'In stock'}: ${num(v.part.quantity)}`, v.part.reserved > 0 && `${sq ? 'Rezervuar' : 'Reserved'}: ${num(v.part.reserved)}`, v.part.location && `${sq ? 'Rafti' : 'Shelf'} ${v.part.location}`, v.part.purchase_price > 0 && `${sq ? 'Blerja' : 'Purchase'}: ${num(v.part.purchase_price)} EUR`].filter(Boolean).join(' · ')}</small>}</div>
        <div className="request-fields">
          <label>{sq ? 'Pjesa në magazinë' : 'Part in storage'}<select value={r.part_id || ''} disabled={busy} onChange={e => { if (e.target.value === '+') onNew(r); else if (e.target.value) void onLink(r.id, e.target.value); }}>
            <option value="" disabled>{sq ? 'Zgjidh pjesën…' : 'Choose the part…'}</option><option value="+">{sq ? '+ Pjesë e re' : '+ New part'}</option>{parts.map(p => <option key={p.id} value={p.id}>{p.name}{p.codes[0] && ` · ${p.codes[0]}`} ({num(p.quantity)})</option>)}</select></label>
          <label>{sq ? 'Sasia' : 'Quantity'}<input type="number" min="0.01" step="any" value={v.quantity} onChange={e => set(r.id, { quantity: e.target.value })} /></label>
          <label>{sq ? 'Çmimi për klientin (EUR)' : 'Price for the client (EUR)'}<input type="number" min="0" step="0.01" value={v.price} onChange={e => set(r.id, { price: e.target.value })} /></label>
          {v.state !== 'in_stock' && <label>{sq ? 'Mbërrin më (opsional)' : 'Arrives on (optional)'}<input type="date" value={v.date} onChange={e => set(r.id, { date: e.target.value })} /></label>}
          <button type="button" className="text-btn" disabled={busy} onClick={() => void drop(r)}>{sq ? 'Nuk duhet' : 'Not needed'}</button></div></div>; })}
      {msg?.order === order && <p role="alert" className="form-error">{sayError(msg.text, lang)}</p>}
      <button type="button" className="primary-btn" disabled={busy || !ready.length} onClick={() => void confirmParts(order, ready)}>{sq ? 'Konfirmo pjesët' : 'Confirm the parts'} ({ready.length}/{own.length})</button>
      {ready.length < own.length && <small className="muted">{sq ? 'Shkruani çmimin e çdo pjese. Pjesët pa çmim mbeten në pritje.' : 'Enter the price of each part. Parts without a price keep waiting.'}</small>}</section>; })}</>;
}

/** The latest day a confirmed part can be here, or an empty text. */
export const partsDay = (rows: { available_on: string | null }[]) => { const last = rows.map(r => r.available_on || '').sort().at(-1) || ''; return last && localDay(last).getTime() > Date.now() ? last : ''; };
