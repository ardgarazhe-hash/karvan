'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang } from '@/lib/language';

export type Pause = { parts_waiting_since: string | null; parts_note: string | null; second_visit_at: string | null; parts_missing?: boolean };
type Props = { order: Pause & { id: string; status: string; technician_submitted_at: string | null }; admin: boolean; onChanged: () => void };

const pad = (n: number) => String(n).padStart(2, '0');
export const localTime = (value: string | null) => { if (!value) return ''; const d = new Date(value); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Which parts are awaited, and when the vehicle comes back. Used in a job and at the end of an inspection. */
export function PauseFields({ note, visit, admin, onNote, onVisit }: { note: string; visit: string; admin: boolean; onNote: (v: string) => void; onVisit: (v: string) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  return <div className="form-grid">
    <label>{sq ? 'Cilat pjesë priten?' : 'Which parts are awaited?'}<input value={note} maxLength={500} onChange={e => onNote(e.target.value)} /></label>
    <label>{sq ? 'Vizita e dytë' : 'Second visit'}<input type="datetime-local" min={localTime(new Date().toISOString())} value={visit} onChange={e => onVisit(e.target.value)} />
      <small>{visit ? (sq ? 'Vizita do të shfaqet në kalendar.' : 'The visit will appear on the calendar.')
        : admin ? (sq ? 'Nëse data nuk dihet, lëreni bosh. Do t’ju kujtohet ta caktoni.' : 'If the date is not known, leave it empty. You will be reminded to set it.')
        : (sq ? 'Nëse data nuk dihet, lëreni bosh. Administratori do të njoftohet ta caktojë.' : 'If the date is not known, leave it empty. The admin will be notified to set it.')}</small></label>
  </div>;
}

/** Pauses a job until the parts arrive, and brings the vehicle back for a second visit. */
export default function PartsPause({ order, admin, onChanged }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(order.parts_note || '');
  const [visit, setVisit] = useState(localTime(order.second_visit_at));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!['open', 'approved', 'in_progress', 'waiting_parts'].includes(order.status) || order.technician_submitted_at || (order.status === 'open' && !admin)) return null;

  const paused = !!order.parts_waiting_since;
  if (order.parts_missing && (!paused || !admin)) return null; // storage opens this job, not a person
  const returning = !paused && !!order.second_visit_at && new Date(order.second_visit_at) > new Date();
  const run = async (name: string, args: object = {}) => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc(name, { p_order: order.id, ...args });
    setBusy(false);
    if (error) setMsg(error.message); else { setEditing(false); onChanged(); }
  };
  const save = () => run('pause_for_parts', { p_visit: visit ? new Date(visit).toISOString() : null, p_note: note });
  const form = editing || (paused && admin && !order.second_visit_at);

  return <section className={`parts-panel ${paused || returning ? 'on' : ''}`}>
    <div className="parts-head"><div><h3>{paused ? (sq ? 'Në pauzë: në pritje të pjesëve' : 'Paused: waiting for parts') : returning ? (sq ? 'Pjesët mbërritën: pritet automjeti' : 'Parts are here: waiting for the vehicle') : (sq ? 'Mungojnë pjesë?' : 'Missing parts?')}</h3>
      <p>{paused || returning ? <>{order.parts_note && <><b>{order.parts_note}</b> · </>}{order.second_visit_at ? `${sq ? 'Vizita e dytë' : 'Second visit'}: ${dateText(new Date(order.second_visit_at), lang, 'dateTime')}`
        : admin ? (sq ? 'Caktoni datën e vizitës së dytë.' : 'Set the date of the second visit.') : (sq ? 'Administratori do të caktojë datën e vizitës së dytë.' : 'The admin will set the date of the second visit.')}</>
        : (sq ? 'Ndërpriteni punën derisa të vijnë dhe caktoni vizitën e dytë.' : 'Pause the job until they arrive and set a second visit.')}</p></div>
      {!form && <div className="parts-actions">
        {paused && !order.parts_missing && <button type="button" className="primary-btn" disabled={busy} onClick={() => void run('parts_arrived')}>{sq ? 'Pjesët mbërritën' : 'Parts have arrived'}</button>}
        {(paused || returning) && order.second_visit_at && <button type="button" className={paused ? 'secondary-btn' : 'primary-btn'} disabled={busy} onClick={() => void run('vehicle_returned')}>{sq ? 'Automjeti është këtu, vazhdo' : 'Vehicle is here, continue'}</button>}
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => setEditing(true)}>{paused || returning ? (sq ? 'Ndrysho datën' : 'Change date') : (sq ? 'Në pritje të pjesëve' : 'Waiting for parts')}</button></div>}
    </div>
    {form && <><PauseFields note={note} visit={visit} admin={admin} onNote={setNote} onVisit={setVisit} />
      <div className="parts-actions"><button type="button" className="primary-btn" disabled={busy || (paused && !visit && !order.second_visit_at)} onClick={() => void save()}>{paused ? (sq ? 'Ruaj datën' : 'Save date') : visit ? (sq ? 'Ndërprit dhe cakto vizitën' : 'Pause and book the visit') : (sq ? 'Ndërprit pa datë' : 'Pause without a date')}</button>
        {paused && !order.parts_missing && <button type="button" className="secondary-btn" disabled={busy} onClick={() => void run('parts_arrived')}>{sq ? 'Pjesët mbërritën' : 'Parts have arrived'}</button>}
        {editing && <button type="button" className="secondary-btn" disabled={busy} onClick={() => setEditing(false)}>{sq ? 'Anulo' : 'Cancel'}</button>}</div></>}
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
  </section>;
}
