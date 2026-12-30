'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang, visitText } from '@/lib/language';
import { localTime } from './PartsPause';
import ServiceLink from './ServiceLink';

export type Visit = { planned_service: boolean; planned_confirmed_at: string | null; appointment_state: string | null; appointment_sent_at: string | null; appointment_wish: string | null; appointment_note: string | null; client_confirmed_at: string | null };
type Props = { order: Visit & { id: string; vehicle_id: string; status: string; appointment_at: string | null; assigned_to: string | null }; onChanged: () => void };

/** The appointment of a planned service. The admin confirms the date and the technician first; then the client: proposed, confirmed, or another time asked for. */
export default function ServiceVisit({ order, onChanged }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState(localTime(order.appointment_at));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const fresh = order.planned_service && order.status === 'open' && !order.planned_confirmed_at;
  const [technicians, setTechnicians] = useState<{ id: string; full_name: string }[]>([]);
  const [technician, setTechnician] = useState(order.assigned_to || '');
  useEffect(() => {
    if (!fresh) return;
    let alive = true;
    void supabase!.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true).order('full_name').then(({ data, error }) => { if (!alive) return; if (error) setMsg(error.message); else setTechnicians(data || []); });
    return () => { alive = false; };
  }, [fresh]);
  if (!order.planned_service || !['open', 'approved'].includes(order.status)) return null;

  const set = async (when: string, confirmed: boolean) => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('set_service_appointment', { p_order: order.id, p_at: when, p_confirmed: confirmed });
    setBusy(false);
    if (error) setMsg(error.message); else { setEditing(false); onChanged(); }
  };
  const past = !!order.appointment_at && new Date(order.appointment_at) < new Date();
  const when = (x: string) => dateText(new Date(x), lang, 'dateTime');

  const accept = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('confirm_planned_service', { p_order: order.id, p_at: new Date(at).toISOString(), p_technician: technicians.some(t => t.id === technician) ? technician : null });
    setBusy(false);
    if (error) setMsg(error.message); else onChanged();
  };
  if (fresh) return <section className="parts-panel visit-panel on">
    <div className="parts-head"><div><h3>{sq ? 'Servis i planifikuar: konfirmoni më parë' : 'Planned service: confirm it first'}</h3>
      <p>{sq ? 'Kontrolloni datën dhe teknikun. Pastaj i dërgoni klientit takimin. Tekniku e merr punën vetëm pasi ta konfirmojë edhe klienti.' : 'Check the date and the technician. Then you send the appointment to the client. The technician gets the job only after the client has confirmed too.'}</p></div></div>
    <div className="form-grid"><label>{sq ? 'Data dhe ora' : 'Date and time'}<input type="datetime-local" min={localTime(new Date().toISOString())} value={at} onChange={e => setAt(e.target.value)} /></label>
      <label>{sq ? 'Tekniku' : 'Technician'}<select value={technicians.some(t => t.id === technician) ? technician : ''} onChange={e => setTechnician(e.target.value)}><option value="">{sq ? 'Caktohet më vonë' : 'Choose later'}</option>{technicians.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></label></div>
    <div className="parts-actions"><button type="button" className="primary-btn" disabled={busy || !at} onClick={() => void accept()}>{sq ? 'Konfirmo servisin' : 'Confirm the service'}</button></div>
    {msg && <p role="alert">{sayError(msg, lang)}</p>}
  </section>;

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
