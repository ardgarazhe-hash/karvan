'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, sayError, severityText, useLang } from '@/lib/language';
import ClientMessage, { clientOf, hello, type Message } from './ClientMessage';
import QuoteAdditions, { type Addition, type ReadyPart } from './QuoteAdditions';
import { partsDay } from './PartRequests';
import { localDay } from '@/lib/stock';

export type Finding = { kind: 'defect' | 'dtc'; source: string; category?: string | null; severity: string | null; comment: string; steps_sq: string | null; steps_en: string | null };
type Line = { id: string; item_type: 'part' | 'labour' | 'other'; description: string; description_en: string | null; quantity: number; unit_price: number };
type Quote = { id: string; status: string; total: number; client_name: string | null; client_note: string | null; expires_at: string; responded_at: string | null };

/** Findings with the matching repair guide. Shown to the admin and the technician. */
export function Evaluation({ findings }: { findings: Finding[] | null | undefined }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  if (!findings?.length) return null;
  return <div>
    <strong>{sq ? 'Vlerësimi dhe udhëzuesi i riparimit' : 'Evaluation and repair guide'}</strong>
    {findings.map((f, n) => {
      const steps = sq ? f.steps_sq || f.steps_en : f.steps_en || f.steps_sq;
      return <div key={n} style={{ borderLeft: `3px solid ${f.severity === 'critical' ? '#dc8879' : '#c49a5b'}`, padding: '4px 12px', margin: '10px 0' }}>
        <b>{say(f.source, lang)}</b>{f.kind === 'dtc' && f.category && ` · ${f.category}`}{f.severity && ` · ${severityText(f.severity, lang)}`}{f.comment && ` · ${f.comment}`}
        <p style={{ margin: '4px 0', whiteSpace: 'pre-line' }}>{steps || (sq ? 'Nuk ka udhëzues për këtë gjetje.' : 'No guide for this finding.')}</p>
      </div>;
    })}
  </div>;
}

/** Prices, the message with the private link and the client's answer. Accepted lines are locked; more work is a new phase. Admin only. */
export function QuoteEditor({ order, onChanged, onAdded, onParts }: { order: { id: string; status: string; vehicle_id: string; client_confirmed_at?: string | null }; onChanged: (held: boolean) => void; onAdded: () => void; onParts: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [lines, setLines] = useState<Line[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [additions, setAdditions] = useState<Addition[]>([]);
  const [parts, setParts] = useState<{ id: string; description: string; quantity: number; confirmed_at: string | null; approved_at: string | null; client_state: string | null; available_on: string | null }[]>([]);
  const [prices, setPrices] = useState(new Map<string, number>());
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const agreed = !!order.client_confirmed_at && (!quote || quote.status === 'accepted');
  const open = order.status === 'open' && !(agreed && quote);
  const money = (n: number) => n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const load = useCallback(async () => {
    const [a, b, c, d, e] = await Promise.all([
      supabase!.from('work_order_items').select('id,item_type,description,description_en,quantity,unit_price').eq('work_order_id', order.id).order('item_type', { ascending: false }).order('description'),
      supabase!.from('quotes').select('id,status,total,client_name,client_note,expires_at,responded_at').eq('work_order_id', order.id).neq('status', 'replaced').order('created_at', { ascending: false }).limit(1),
      supabase!.from('quote_additions').select('id,status,reason,items,total,client_name,client_note,expires_at,responded_at,added_at').eq('work_order_id', order.id).neq('status', 'withdrawn').order('number'),
      supabase!.from('job_parts').select('id,description,quantity,confirmed_at,approved_at,client_state,available_on').eq('work_order_id', order.id).order('created_at').order('id'),
      supabase!.from('job_part_prices').select('job_part_id,price').eq('work_order_id', order.id),
    ]);
    const failed = a.error || b.error || c.error || d.error || e.error;
    if (failed) return setMsg(failed.message);
    setAdditions((c.data || []) as Addition[]); setParts(d.data || []); setPrices(new Map((e.data || []).map(x => [x.job_part_id, Number(x.price)])));
    setLines((a.data || []) as Line[]); setRemoved([]); setQuote((b.data?.[0] as Quote) || null);
  }, [order.id]);
  useEffect(() => { void load(); }, [load]);

  const edit = (n: number, patch: Partial<Line>) => { setMessage(null); setLines(a => a.map((x, i) => i === n ? { ...x, ...patch } : x)); };
  const store = async () => {
    const rows = lines.filter(x => x.description.trim());
    if (rows.some(x => !(Number(x.quantity) > 0) || !(Number(x.unit_price) >= 0))) throw new Error(sq ? 'Kontrolloni sasitë dhe çmimet.' : 'Check the quantities and prices.');
    if (removed.length) { const r = await supabase!.from('work_order_items').delete().in('id', removed); if (r.error) throw r.error; }
    const { data: org, error } = await supabase!.from('work_orders').select('organization_id').eq('id', order.id).single();
    if (error) throw error;
    for (const x of rows) {
      const body = { item_type: x.item_type, description: x.description.trim(), description_en: x.description_en, quantity: Number(x.quantity), unit_price: Number(x.unit_price) };
      const r = x.id ? await supabase!.from('work_order_items').update(body).eq('id', x.id)
        : await supabase!.from('work_order_items').insert({ ...body, work_order_id: order.id, organization_id: org.organization_id }).select('id').single();
      if (r.error) throw r.error;
      if (!x.id) x.id = (r.data as { id: string }).id; // a retry must not add the line twice
    }
  };
  const act = async (work: () => Promise<string>) => {
    setBusy(true); setMsg('');
    try { const done = await work(); await load(); setMsg(done); } catch (e: any) { setMsg(e?.message || 'Error'); }
    setBusy(false);
  };
  const send = () => act(async () => {
    await store();
    const r = await supabase!.rpc('create_quote_link', { p_order: order.id });
    if (r.error) throw r.error;
    const who = await clientOf({ vehicle: order.vehicle_id });
    if (who.error) throw who.error;
    setMessage({ ...who, subject: sq ? 'Oferta për riparim' : 'Repair quote', text: [hello(who.name, sq), sq ? `Oferta për riparimin e automjetit ${who.plate} është gati.` : `The repair quote for vehicle ${who.plate} is ready.`,
      sq ? 'Shiheni dhe përgjigjuni këtu:' : 'See it and answer here:', `${location.origin}/quote/${r.data}`].join('\n') });
    return '';
  });
  const byPhone = () => act(async () => {
    if (!confirm(sq ? 'Klienti e ka pranuar ofertën me telefon ose mesazh?' : 'Has the client accepted the quote by phone or message?')) return '';
    await store();
    const r = await supabase!.from('work_orders').update({ client_confirmed_at: new Date().toISOString(), status: 'approved' }).eq('id', order.id).eq('status', 'open').select('id,status');
    if (r.error) throw r.error;
    onChanged(r.data?.[0]?.status === 'open'); return ''; // it stays open until it is paid
  });

  const asked = open ? parts.filter(p => !p.confirmed_at).length : 0, day = open ? partsDay(parts) : '';
  // Confirmed parts from the repair that the client has not been asked about.
  const ready: ReadyPart[] = parts.filter(p => p.confirmed_at && !p.approved_at && !p.client_state).map(p => ({ id: p.id, description: p.description, quantity: Number(p.quantity), price: prices.get(p.id) || 0 }));
  const total = lines.reduce((n, x) => n + (Number(x.quantity) || 0) * (Number(x.unit_price) || 0), 0);
  const state = !quote ? '' : quote.status === 'accepted' ? (sq ? 'Klienti e pranoi ofertën' : 'The client accepted the quote')
    : quote.status === 'declined' ? (sq ? 'Klienti e refuzoi ofertën' : 'The client declined the quote')
    : new Date(quote.expires_at) < new Date() ? (sq ? 'Oferta ka skaduar' : 'The quote has expired') : (sq ? 'Në pritje të klientit' : 'Waiting for the client');

  return <div className="quote-editor">
    <strong>{sq ? 'Oferta (EUR)' : 'Quote (EUR)'}</strong>
    {quote && <p className="quote-state">{state}{quote.client_name && ` · ${quote.client_name}`}{quote.responded_at && ` · ${dateText(new Date(quote.responded_at), lang, 'dateTime')}`}{quote.client_note && <><br />“{quote.client_note}”</>}</p>}
    {asked > 0 && <div className="parts-first"><span>{sq ? `${asked === 1 ? 'Një pjesë pret' : `${asked} pjesë presin`} konfirmimin e çmimit dhe disponueshmërisë. Pastaj mund ta dërgoni ofertën.` : `${asked === 1 ? 'One part needs' : `${asked} parts need`} price and availability confirmed. Then you can send the quote.`}</span><button type="button" className="secondary-btn" onClick={onParts}>{sq ? 'Konfirmo pjesët' : 'Confirm the parts'}</button></div>}
    {day && <p>{sq ? 'Të gjitha pjesët mund të jenë këtu më' : 'All parts can be here on'} <b>{dateText(localDay(day), lang)}</b></p>}
    <div className="quote-line quote-head"><span>{sq ? 'Përshkrimi' : 'Description'}</span><span>{sq ? 'Sasia' : 'Quantity'}</span><span>{sq ? 'Çmimi' : 'Price'}</span><span>{sq ? 'Shuma' : 'Amount'}</span><span /></div>
    {lines.map((x, n) => <div className="quote-line" key={x.id || `new-${n}`}>
      <input aria-label={sq ? 'Përshkrimi' : 'Description'} disabled={!open} value={sq ? x.description : x.description_en || x.description}
        onChange={e => edit(n, sq ? { description: e.target.value } : x.description_en ? { description_en: e.target.value } : { description: e.target.value })} />
      <input aria-label={sq ? 'Sasia' : 'Quantity'} disabled={!open} type="number" min="0.01" step="any" value={x.quantity} onChange={e => edit(n, { quantity: e.target.value as any })} />
      <input aria-label={sq ? 'Çmimi' : 'Price'} disabled={!open} type="number" min="0" step="0.01" value={x.unit_price} onChange={e => edit(n, { unit_price: e.target.value as any })} />
      <b>{money((Number(x.quantity) || 0) * (Number(x.unit_price) || 0))}</b>
      {open ? <button type="button" className="text-btn" aria-label={sq ? 'Hiq rreshtin' : 'Remove line'} onClick={() => { setMessage(null); if (x.id) setRemoved(a => [...a, x.id]); setLines(a => a.filter((_, i) => i !== n)); }}>×</button> : <span />}
    </div>)}
    <p><strong>{sq ? 'Totali' : 'Total'}: {money(total)} EUR</strong></p>
    {open && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {([['part', sq ? '+ Pjesë' : '+ Part'], ['labour', sq ? '+ Punë' : '+ Labour']] as const).map(([type, label]) =>
        <button key={type} type="button" className="secondary-btn" onClick={() => setLines(a => [...a, { id: '', item_type: type, description: '', description_en: null, quantity: 1, unit_price: 0 }])}>{label}</button>)}
      <button type="button" className="secondary-btn" disabled={busy} onClick={() => void act(async () => { await store(); return sq ? 'Oferta u ruajt.' : 'Quote saved.'; })}>{sq ? 'Ruaj ofertën' : 'Save quote'}</button>
      <button type="button" className="primary-btn" disabled={busy || asked > 0 || !(total > 0)} onClick={() => void send()}>{sq ? 'Përgatit ofertën për klientin' : 'Prepare the quote for the client'}</button>
      <button type="button" className="secondary-btn" disabled={busy || asked > 0 || !(total > 0)} onClick={() => void byPhone()}>{sq ? 'Pranuar me telefon' : 'Accepted by phone'}</button>
    </div>}
    {message && <div className="service-link"><ClientMessage message={message} /></div>}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
    <QuoteAdditions order={order} rows={additions} ready={ready} editable={agreed && !['draft', 'completed', 'cancelled'].includes(order.status)} onChanged={() => { void load(); onAdded(); }} />
  </div>;
}
