'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang, visitText } from '@/lib/language';
import { localTime } from './PartsPause';
import ServiceLink from './ServiceLink';

export type Visit = { planned_service: boolean; appointment_state: string | null; appointment_sent_at: string | null; appointment_wish: string | null; appointment_note: string | null; client_confirmed_at: string | null };
type Props = { order: Visit & { id: string; vehicle_id: string; status: string; appointment_at: string | null }; onChanged: () => void };

/** The client's appointment for a planned service: proposed, confirmed, or another time asked for. */
export default function ServiceVisit({ order, onChanged }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState(localTime(order.appointment_at));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!order.planned_service || !['open', 'approved'].includes(order.status)) return null;

  const set = async (when: string, confirmed: boolean) => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('set_service_appointment', { p_order: order.id, p_at: when, p_confirmed: confirmed });
    setBusy(false);
    if (error) setMsg(error.message); else { setEditing(false); onChanged(); }
  };
  const past = !!order.appointment_at && new Date(order.appointment_at) < new Date();
  const when = (x: string) => dateText(new Date(x), lang, 'dateTime');

  return <section className={`parts-panel visit-panel ${order.appointment_state === 'confirmed' ? '' : 'on'}`}>
    <div className="parts-head"><div>
      <h3>{sq ? 'Takimi' : 'Appointment'}: {order.appointment_at ? when(order.appointment_at) : '—'}</h3>
      <p>{past ? (sq ? 'Koha e takimit ka kaluar. Caktoni një të re nëse automjeti nuk erdhi.' : 'The appointment has passed. Set a new one if the vehicle did not come.')
        : <>{visitText(order.appointment_state, lang)}{order.appointment_state === 'proposed' && ` · ${order.appointment_sent_at ? (sq ? 'mesazhi u përgatit' : 'message prepared') : (sq ? 'ende pa u dërguar' : 'not sent yet')}`}</>}
        {order.appointment_wish && <><br /><b>{sq ? 'Klienti dëshiron' : 'The client would like'}: {when(order.appointment_wish)}</b></>}
        {order.appointment_note && <><br />“{order.appointment_note}”</>}</p>
      <p>{order.client_confirmed_at ? (sq ? 'Shpenzimet janë të miratuara nga klienti.' : 'The client has approved the costs.') : (sq ? 'Klienti ende nuk i ka miratuar shpenzimet. Mesazhi i kërkon edhe miratimin.' : 'The client has not approved the costs yet. The message also asks for approval.')}</p></div>
    </div>
    {editing && <div className="form-grid"><label>{sq ? 'Koha e re' : 'New time'}<input type="datetime-local" min={localTime(new Date().toISOString())} value={at} onChange={e => setAt(e.target.value)} /></label></div>}
    <div className="parts-actions">
      {editing ? <>
        <button type="button" className="primary-btn" disabled={busy || !at} onClick={() => void set(new Date(at).toISOString(), false)}>{sq ? 'Propozo këtë kohë' : 'Propose this time'}</button>
        <button type="button" className="secondary-btn" disabled={busy || !at} onClick={() => void set(new Date(at).toISOString(), true)}>{sq ? 'E rënë dakord me klientin' : 'Agreed with the client'}</button>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => setEditing(false)}>{sq ? 'Anulo' : 'Cancel'}</button></> : <>
        {order.appointment_wish && new Date(order.appointment_wish) > new Date() && <button type="button" className="primary-btn" disabled={busy} onClick={() => void set(order.appointment_wish!, true)}>{sq ? 'Prano kohën e klientit' : 'Accept the client’s time'}</button>}
        {!past && order.appointment_state === 'proposed' && <button type="button" className="secondary-btn" disabled={busy} onClick={() => void set(order.appointment_at!, true)}>{sq ? 'Konfirmuar me telefon' : 'Confirmed by phone'}</button>}
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => setEditing(true)}>{sq ? 'Ndrysho kohën' : 'Change time'}</button></>}
    </div>
    {!editing && !past && order.appointment_state !== 'change' && <ServiceLink vehicleId={order.vehicle_id} visit={order.appointment_at} primary={order.appointment_state === 'proposed' && !order.appointment_sent_at} />}
    {msg && <p role="alert">{sayError(msg, lang)}</p>}
  </section>;
}
