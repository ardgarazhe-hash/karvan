'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';
import type { Item } from '@/lib/clients';
import ClientMessage, { clientOf, hello, type Message } from './ClientMessage';
import { sentState } from './SentList';

export type Addition = { id: string; status: 'sent' | 'accepted' | 'declined'; reason: string | null; items: (Item & { type: string; unit_price: number; job_part?: string })[]; total: number; client_name: string | null; client_note: string | null; expires_at: string; responded_at: string | null; added_at: string | null };
/** A part the technician asked for, confirmed by the admin, that still has to be offered to the client. */
export type ReadyPart = { id: string; description: string; quantity: number; price: number };
type Line = { job_part?: string; type: string; description: string; quantity: string; unit_price: string };

/** Extra work found after the client accepted. It is a new phase of the same quote, and joins the job once it is accepted. */
export default function QuoteAdditions({ order, rows, ready, editable, onChanged }: { order: { id: string; vehicle_id: string }; rows: Addition[]; ready: ReadyPart[]; editable: boolean; onChanged: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [lines, setLines] = useState<Line[] | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const money = (n: number) => `${n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const waiting = rows.find(a => a.status === 'sent');
  const total = (lines || []).reduce((n, x) => n + (Number(x.quantity) || 0) * (Number(x.unit_price) || 0), 0);
  const blank = (type: string): Line => ({ type, description: '', quantity: '1', unit_price: '' });
  const start = () => {
    setMsg(''); setMessage(null); setReason(waiting?.reason || '');
    setLines([...(waiting?.items || []).map(i => ({ job_part: i.job_part, type: i.type, description: i.sq, quantity: String(i.quantity ?? 1), unit_price: String(i.unit_price) })),
      ...ready.map(p => ({ job_part: p.id, type: 'part', description: p.description, quantity: String(p.quantity), unit_price: String(p.price) })), ...(waiting ? [] : [blank('labour')])]);
  };
  // Confirmed parts open the form by themselves, so only the labour is left to fill in.
  const readyIds = ready.map(p => p.id).join();
  useEffect(() => { if (readyIds && editable && !lines) start(); }, [readyIds, editable]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (n: number, patch: Partial<Line>) => setLines(a => a!.map((x, i) => i === n ? { ...x, ...patch } : x));

  const send = async (phone: boolean) => {
    if (phone && !confirm(sq ? 'Klienti e ka pranuar shtesën me telefon ose mesazh?' : 'Has the client accepted the addition by phone or message?')) return;
    setBusy(true); setMsg('');
    const who = await clientOf({ vehicle: order.vehicle_id });
    const r = who.error ? { data: null, error: who.error } : await supabase!.rpc('send_quote_addition', { p_order: order.id, p_items: lines!.filter(x => x.description.trim() || Number(x.unit_price)).map(x => ({ ...x, quantity: Number(x.quantity) || 0, unit_price: Number(x.unit_price) || 0 })), p_reason: reason, p_by_phone: phone });
    setBusy(false);
    if (r.error) return setMsg(r.error.message);
    setLines(null);
    if (phone) setMsg(sq ? 'Shtesa u pranua. Hyn në punë sapo të paguhet.' : 'The addition was accepted. It joins the job once it is paid.');
    else setMessage({ ...who, subject: sq ? 'Punë shtesë për automjetin' : 'Extra work for the vehicle', text: [hello(who.name, sq), sq ? `Gjatë punës në automjetin ${who.plate} gjetëm diçka më shumë. E shtuam te oferta juaj.` : `While working on vehicle ${who.plate} we found something more. We added it to your quote.`,
      sq ? 'Shiheni dhe përgjigjuni këtu:' : 'See it and answer here:', `${location.origin}/quote/${r.data}`].join('\n') });
    onChanged();
  };
  const withdraw = async () => {
    if (!confirm(sq ? 'Ta tërheq këtë shtesë? Klienti nuk do ta shohë më.' : 'Withdraw this addition? The client will no longer see it.')) return;
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('withdraw_quote_addition', { p_addition: waiting!.id });
    setBusy(false); setMessage(null);
    if (error) setMsg(error.message); else onChanged();
  };

  if (!editable && !rows.length) return null;
  return <div className="quote-additions">
    {rows.map(a => { const state = a.status === 'sent' ? new Date(a.expires_at) < new Date() ? 'expired' : 'waiting' : a.status; return <section className="phase" key={a.id}>
      <div className="phase-head"><h3>{sq ? 'Punë shtesë' : 'Extra work'}</h3><em className={`status ${{ waiting: 'waiting', accepted: 'ready', declined: 'attention', expired: 'maintenance' }[state]}`}>{sentState(state, sq)}</em></div>
      {a.reason && <p>{a.reason}</p>}
      <ul className="line-list">{a.items.map((i, n) => <li key={n}><span>{i.sq} × {Number(i.quantity).toLocaleString(numberLocale(lang))}</span><strong>{money(Number(i.total))}</strong></li>)}</ul>
      <p className="phase-total">{sq ? 'Totali' : 'Total'}: <b>{money(Number(a.total))}</b></p>
      {a.responded_at && <p>{[dateText(new Date(a.responded_at), lang, 'dateTime'), a.client_name || (a.status === 'accepted' && (sq ? 'me telefon' : 'by phone'))].filter(Boolean).join(' · ')}</p>}
      {a.status === 'accepted' && !a.added_at && <p><b>{sq ? 'Pret pagesën. Hyn në punë sapo ta regjistroni te Klientët → Pagesat.' : 'Waiting for payment. It joins the job once you record it under Clients → Payments.'}</b></p>}
      {a.client_note && <blockquote>{a.client_note}</blockquote>}
      {a.status === 'sent' && editable && !lines && <div className="parts-actions"><button type="button" className="secondary-btn" onClick={start}>{sq ? 'Ndrysho ose dërgo përsëri' : 'Change or send again'}</button><button type="button" className="secondary-btn" disabled={busy} onClick={() => void withdraw()}>{sq ? 'Tërhiqe shtesën' : 'Withdraw the addition'}</button></div>}
    </section>; })}
    {editable && !waiting && !lines && <><p className="muted">{sq ? 'Klienti e pranoi ofertën, prandaj rreshtat e saj nuk ndryshojnë. Punën e re shtojeni si fazë të re.' : 'The client accepted the quote, so its lines do not change. Add new work as a new phase.'}</p>
      <button type="button" className="secondary-btn" onClick={start}>{sq ? '+ Shto punë shtesë' : '+ Add extra work'}</button></>}
    {ready.length > 0 && editable && !lines && waiting && <p className="muted">{sq ? 'Ka pjesë të reja të konfirmuara. Shtypni “Ndrysho ose dërgo përsëri” për t’i shtuar.' : 'There are newly confirmed parts. Press “Change or send again” to add them.'}</p>}
    {lines && <div className="phase addition-form"><h3>{sq ? 'Punë shtesë' : 'Extra work'}</h3>
      {lines.some(x => x.job_part) && <p>{sq ? 'Pjesët e kërkuara nga tekniku janë gati. Shtoni punën dhe dërgojani klientit.' : 'The parts the technician asked for are ready. Add the labour and send it to the client.'}</p>}
      <div className="quote-line quote-head"><span>{sq ? 'Përshkrimi' : 'Description'}</span><span>{sq ? 'Sasia' : 'Quantity'}</span><span>{sq ? 'Çmimi' : 'Price'}</span><span>{sq ? 'Shuma' : 'Amount'}</span><span /></div>
      {lines.map((x, n) => <div className="quote-line" key={n}>
        <input aria-label={sq ? 'Përshkrimi' : 'Description'} maxLength={500} placeholder={x.type === 'part' ? (sq ? 'Pjesa' : 'Part') : (sq ? 'Puna' : 'Labour')} value={x.description} onChange={e => edit(n, { description: e.target.value })} />
        <input aria-label={sq ? 'Sasia' : 'Quantity'} type="number" min="0.01" step="any" value={x.quantity} onChange={e => edit(n, { quantity: e.target.value })} />
        <input aria-label={sq ? 'Çmimi' : 'Price'} type="number" min="0" step="0.01" value={x.unit_price} onChange={e => edit(n, { unit_price: e.target.value })} />
        <b>{((Number(x.quantity) || 0) * (Number(x.unit_price) || 0)).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
        <button type="button" className="text-btn" aria-label={sq ? 'Hiq rreshtin' : 'Remove line'} onClick={() => setLines(lines.filter((_, i) => i !== n))}>×</button></div>)}
      <div className="parts-actions"><button type="button" className="secondary-btn" onClick={() => setLines([...lines, blank('part')])}>{sq ? '+ Pjesë' : '+ Part'}</button><button type="button" className="secondary-btn" onClick={() => setLines([...lines, blank('labour')])}>{sq ? '+ Punë' : '+ Labour'}</button></div>
      <label className="visit-note">{sq ? 'Pse duhet kjo? (e sheh klienti)' : 'Why is this needed? (the client sees it)'}<textarea rows={2} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <p className="phase-total">{sq ? 'Totali i shtesës' : 'Addition total'}: <b>{money(total)}</b></p>
      <div className="parts-actions"><button type="button" className="primary-btn" disabled={busy || !(total > 0)} onClick={() => void send(false)}>{sq ? 'Përgatit për klientin' : 'Prepare for the client'}</button><button type="button" className="secondary-btn" disabled={busy || !(total > 0)} onClick={() => void send(true)}>{sq ? 'Pranuar me telefon' : 'Accepted by phone'}</button><button type="button" className="secondary-btn" onClick={() => setLines(null)}>{sq ? 'Mbyll' : 'Close'}</button></div></div>}
    {message && <div className="service-link"><ClientMessage message={message} /></div>}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
  </div>;
}
