'use client';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import type { Visit } from '@/lib/clients';
import { numberLocale, sayError, useLang } from '@/lib/language';
import ClientMessage, { clientOf, hello, type Message } from './ClientMessage';

type Car = { id: string; registration: string; make: string; model: string; customer_id: string | null };
const local = (value: string | null) => { if (!value) return ''; const d = new Date(value); return new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

/** Phase 1 of a quote: the visit at the client's place and the diagnosis fee of each vehicle. */
export default function VisitQuote({ customer, visit, at, onClose, onDone }: { customer?: string; visit?: Visit; at?: string; onClose: () => void; onDone: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [lists, setLists] = useState<{ customers: { id: string; name: string }[]; cars: Car[]; technicians: { id: string; full_name: string }[] } | null>(null);
  const [client, setClient] = useState(visit?.customerId || customer || '');
  const [fees, setFees] = useState<Record<string, string>>(Object.fromEntries((visit?.vehicles || []).map(v => [v.id, String(v.fee)])));
  const [form, setForm] = useState({ visitFee: visit ? String(visit.fee) : '0', fee: String(visit?.vehicles[0]?.fee ?? ''), at: local(visit?.visitAt || at || null), place: visit?.place || '', technician: visit?.technician || '', note: visit?.note || '' });
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => { void (async () => {
    const [c, v, t] = await Promise.all([allRows(() => supabase!.from('customers').select('id,name', counted).order('name').order('id')),
      allRows(() => supabase!.from('vehicles').select('id,registration,make,model,customer_id', counted).not('status', 'in', '(inactive,sold)').order('registration').order('id')),
      supabase!.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true).order('full_name')]);
    const error = c.error || v.error || t.error;
    if (error) return setMsg(error.message);
    setLists({ customers: c.data!, cars: v.data as Car[], technicians: t.data! });
  })(); }, []);

  const cars = (lists?.cars || []).filter(v => v.customer_id === client), chosen = cars.filter(v => v.id in fees);
  const total = (Number(form.visitFee) || 0) + chosen.reduce((n, v) => n + (Number(fees[v.id]) || 0), 0);
  const tick = (id: string, on: boolean) => { const next = { ...fees }; if (on) next[id] = form.fee || '0'; else delete next[id]; setFees(next); };
  const send = async (phone: boolean) => {
    if (phone && !confirm(sq ? 'Klienti e ka pranuar vizitën me telefon ose mesazh? Inspektimet hapen menjëherë.' : 'Has the client accepted the visit by phone or message? The inspections open right away.')) return;
    setBusy(true); setMsg('');
    const who = await clientOf({ customer: client });
    const r = who.error ? { data: null, error: who.error } : await supabase!.rpc('send_visit_quote', { p_id: visit?.id || null, p_customer: client, p_vehicles: chosen.map(v => ({ id: v.id, fee: Number(fees[v.id]) || 0 })), p_visit_fee: Number(form.visitFee) || 0,
      p_visit_at: form.at ? new Date(form.at).toISOString() : null, p_place: form.place, p_technician: form.technician || null, p_note: form.note, p_by_phone: phone });
    setBusy(false);
    if (r.error) return setMsg(r.error.message);
    onDone();
    if (phone) return onClose();
    setMessage({ ...who, subject: sq ? 'Vizita dhe diagnostikimi' : 'Visit and diagnosis', text: [hello(who.name, sq), sq ? `Oferta për vizitën dhe diagnostikimin e automjeteve ${chosen.map(v => v.registration).join(', ')} është gati.` : `The quote for the visit and diagnosis of ${chosen.map(v => v.registration).join(', ')} is ready.`,
      sq ? 'Shihni çmimet dhe përgjigjuni këtu. Riparimet do të shtohen në të njëjtën ofertë:' : 'See the prices and answer here. Repairs will be added to the same quote:', `${location.origin}/quote/${(r.data as any).token}`].join('\n') });
  };

  return <div className="modal-backdrop" onClick={onClose}><div className="modal visit-quote" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
    <div className="modal-head"><h2>{sq ? 'Faza 1: Vizita dhe diagnostikimi' : 'Phase 1: Visit and diagnosis'}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={onClose}><X /></button></div>
    {message ? <div className="service-link"><p>{sq ? 'Oferta është gati. Inspektimet hapen kur klienti ta pranojë.' : 'The quote is ready. The inspections open when the client accepts it.'}</p><ClientMessage message={message} /></div> : <>
      <div className="form-grid">
        <label>{sq ? 'Klienti' : 'Customer'}<select value={client} disabled={!!visit} onChange={e => { setClient(e.target.value); setFees({}); }}><option value="">{sq ? 'Zgjidhni klientin' : 'Select the customer'}</option>{lists?.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{sq ? 'Tekniku' : 'Technician'}<select value={form.technician} onChange={e => setForm({ ...form, technician: e.target.value })}><option value="">{sq ? 'Zgjidhni teknikun' : 'Select technician'}</option>{lists?.technicians.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></label>
        <label>{sq ? 'Data dhe ora' : 'Date and time'}<input type="datetime-local" value={form.at} onChange={e => setForm({ ...form, at: e.target.value })} /></label>
        <label>{sq ? 'Vendi i vizitës' : 'Place of the visit'}<input value={form.place} maxLength={300} placeholder={sq ? 'P.sh. parkingu i klientit' : 'E.g. the client’s lot'} onChange={e => setForm({ ...form, place: e.target.value })} /></label>
        <label>{sq ? 'Tarifa e vizitës (EUR)' : 'Visit fee (EUR)'}<input type="number" min="0" step="0.01" value={form.visitFee} onChange={e => setForm({ ...form, visitFee: e.target.value })} /></label>
        <label>{sq ? 'Diagnostikimi, për automjet (EUR)' : 'Diagnosis, per vehicle (EUR)'}<input type="number" min="0" step="0.01" value={form.fee} onChange={e => { setForm({ ...form, fee: e.target.value }); setFees(Object.fromEntries(Object.keys(fees).map(k => [k, e.target.value]))); }} /></label></div>
      {client && <fieldset className="visit-cars"><legend>{sq ? 'Automjetet' : 'Vehicles'}</legend>
        {lists && !cars.length && <p className="muted">{sq ? 'Ky klient nuk ka automjete. Shtojini më parë te Automjetet.' : 'This customer has no vehicles. Add them under Vehicles first.'}</p>}
        {cars.length > 1 && <label className="visit-all"><input type="checkbox" checked={chosen.length === cars.length} onChange={e => setFees(e.target.checked ? Object.fromEntries(cars.map(v => [v.id, fees[v.id] ?? (form.fee || '0')])) : {})} />{sq ? 'Të gjitha' : 'All'}</label>}
        {cars.map(v => <div key={v.id}><label><input type="checkbox" checked={v.id in fees} onChange={e => tick(v.id, e.target.checked)} /><b>{v.registration}</b> {v.make} {v.model}</label>
          {v.id in fees && <input type="number" min="0" step="0.01" aria-label={`${sq ? 'Diagnostikimi (EUR)' : 'Diagnosis (EUR)'}: ${v.registration}`} value={fees[v.id]} onChange={e => setFees({ ...fees, [v.id]: e.target.value })} />}</div>)}</fieldset>}
      <label className="visit-note">{sq ? 'Shënim për klientin (opsional)' : 'Note for the client (optional)'}<textarea rows={2} maxLength={1000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
      <p className="client-quote-total">{sq ? 'Totali i fazës 1' : 'Phase 1 total'}: <b>{total.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR</b></p>
      {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy || !chosen.length || !(total > 0)} onClick={() => void send(true)}>{sq ? 'Pranuar me telefon' : 'Accepted by phone'}</button>
        <button type="button" className="primary-btn" disabled={busy || !chosen.length || !(total > 0)} onClick={() => void send(false)}>{sq ? 'Përgatit ofertën për klientin' : 'Prepare the quote for the client'}</button></div></>}
  </div></div>;
}
