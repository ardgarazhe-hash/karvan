'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Play, Send } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { Lang } from '@/lib/i18n';
import { dateText, numberLocale, say, sayError, visitText } from '@/lib/language';
import { spotlight } from '@/lib/focus';
import type { Target } from '@/lib/tasks';
import { Evaluation, type Finding } from './OrderEvaluation';
import JobChecklist, { type CheckItem } from './JobChecklist';
import JobFiles from './JobFiles';
import JobParts from './JobParts';
import PartsPause, { type Pause } from './PartsPause';
import type { Visit } from './ServiceVisit';

type Order = Pause & {
  id: string; order_number: string; title: string; complaint: string | null; resolution: string | null; status: string; priority: string | null;
  appointment_at: string | null; completed_at: string | null; procedure_instructions: string | null; checklist: CheckItem[] | null; technician_notes: string | null; technician_submitted_at: string | null;
  odometer_out: number | null; vehicle_id: string; source_inspection_id: string | null; parent_order_id: string | null; planned_service: boolean; visit_type: string; appointment_state: Visit['appointment_state']; evaluation: Finding[] | null; remaining_codes: string[] | null;
  ready_at: string | null; handed_over_at: string | null;
  vehicles: { stage: string | null; registration: string; make: string; model: string; model_year: number | null; engine: string | null; vin: string | null; current_odometer: number | null } | null;
};
type Check = { id: string; started_at: string; visit_waiting: boolean; payment_waiting: boolean; visit_at: string | null; visit_place: string | null; vehicles: { registration: string; make: string; model: string } | null; inspection_results: { result: string }[] | null };
type Group = 'todo' | 'waiting' | 'review' | 'done';
type Props = { lang: Lang; name: string; target?: Target | null; onTargetDone?: () => void; onChanged?: () => void; onOpen: (target: Target) => void };

/** An order for a diagnosis only: nothing is repaired in it. */
const checking = (o: Order) => o.visit_type === 'diagnosis' && !o.source_inspection_id && !o.parent_order_id && !o.planned_service;
const isPaused = (o: Order) => !!o.parts_waiting_since || !!o.parts_missing || o.status === 'waiting_parts';
const planned = (o: Order) => o.second_visit_at || o.appointment_at;
/** Finished, and the client still has to get the vehicle back. */
const toHandOver = (o: Order) => !!o.ready_at && !o.handed_over_at && o.vehicles?.stage === 'ready';
const groupOf = (o: Order): Group | null => toHandOver(o) ? 'todo' : o.status === 'completed' ? 'done' : !['approved', 'in_progress', 'waiting_parts'].includes(o.status) ? null
  : o.technician_submitted_at ? 'review' : isPaused(o) || (o.second_visit_at && new Date(o.second_visit_at) > new Date()) ? 'waiting' : 'todo';
const fieldsOf = (o: Order) => ({ resolution: o.resolution || '', notes: o.technician_notes || '', odometer: o.odometer_out == null ? '' : String(o.odometer_out), remaining: (o.remaining_codes || []).join(', ') });

/** The technician's workspace: today's work, and one page per job with everything needed to do it. */
export default function TechnicianWorkOrders({ lang, name, target, onTargetDone, onChanged, onOpen }: Props) {
  const sq = lang === 'sq';
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [tab, setTab] = useState<Group>('todo');
  const [selected, setSelected] = useState<Order | null>(null);
  const [fields, setFields] = useState({ resolution: '', notes: '', odometer: '', remaining: '' });
  const [files, setFiles] = useState({ photos: 0, reports: 0 });
  const [history, setHistory] = useState<{ events: any[]; codes: any[] }>({ events: [], codes: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!supabase) { setError('Lidhja me databazën nuk është konfiguruar.'); return []; }
    const [w, i] = await Promise.all([
      supabase.from('work_orders')
        .select('id,order_number,title,complaint,resolution,status,priority,appointment_at,completed_at,procedure_instructions,checklist,technician_notes,technician_submitted_at,odometer_out,vehicle_id,source_inspection_id,parent_order_id,evaluation,remaining_codes,parts_waiting_since,parts_missing,parts_note,second_visit_at,planned_service,visit_type,appointment_state,ready_at,handed_over_at,vehicles!work_orders_vehicle_id_fkey(stage,registration,make,model,model_year,engine,vin,current_odometer)')
        .order('appointment_at', { ascending: true, nullsFirst: false }),
      supabase.from('inspections').select('id,started_at,visit_waiting,payment_waiting,visit_at,visit_place,vehicles(registration,make,model),inspection_results(result)').neq('status', 'closed').order('started_at')
    ]);
    const failed = w.error || i.error;
    if (failed) setError(failed.message);
    // A planned service is the technician's job only once the client has confirmed the appointment.
    const list = ((w.data || []) as unknown as Order[]).filter(o => !(o.planned_service && o.status === 'approved' && o.appointment_state !== 'confirmed'));
    setOrders(list); setChecks((i.data || []) as unknown as Check[]);
    return list;
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openOrder = (order: Order) => {
    setSelected(order); setFields(fieldsOf(order)); setFiles({ photos: 0, reports: 0 }); setHistory({ events: [], codes: [] }); setNotice(''); setError('');
    window.scrollTo(0, 0);
    void Promise.all([
      supabase!.from('maintenance_events').select('id,title,performed_at,odometer').eq('vehicle_id', order.vehicle_id).order('performed_at', { ascending: false }).limit(5),
      supabase!.from('diagnostic_records').select('id,fault_code,description,status').eq('vehicle_id', order.vehicle_id).neq('status', 'resolved').limit(20)
    ]).then(([e, c]) => { if (e.error || c.error) setError((e.error || c.error)!.message); setHistory({ events: e.data || [], codes: c.data || [] }); });
  };

  // Opened from a notification: go straight to the job.
  useEffect(() => {
    if (target?.kind !== 'order') return;
    void load().then(list => {
      const order = list.find(o => o.id === target.id);
      if (order) { openOrder(order); if (target.focus && target.focus !== '.technician-detail') spotlight(target.focus); }
      onTargetDone?.();
    });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = async (patch: Record<string, unknown>) => {
    if (!selected) return false;
    setSaving(true); setError(''); setNotice('');
    const status = selected.status === 'approved' ? 'in_progress' : selected.status;
    const { error: e } = await supabase!.from('work_orders').update({ ...patch, status }).eq('id', selected.id);
    setSaving(false);
    if (e) { setError(e.message); return false; }
    setSelected(s => s && ({ ...s, ...patch, status } as Order));
    onChanged?.();
    return true;
  };
  // Answers are saved one after the other, so quick taps never overwrite each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef<CheckItem[]>([]);
  latest.current = selected?.checklist || [];
  const answer = (item: CheckItem) => {
    if (!selected) return;
    const id = selected.id, status = selected.status === 'approved' ? 'in_progress' : selected.status;
    const checklist = latest.current.map(i => i.id === item.id ? item : i);
    latest.current = checklist;
    setSelected({ ...selected, checklist, status }); setError(''); setNotice('');
    queue.current = queue.current.then(async () => {
      const { error: e } = await supabase!.from('work_orders').update({ checklist, status }).eq('id', id);
      if (!e) return;
      const stored = (await load()).find(o => o.id === id);
      setSelected(s => s && s.id === id && stored ? { ...s, checklist: stored.checklist, status: stored.status } : s);
      setError(e.message);
    });
  };
  const written = () => ({ resolution: fields.resolution, technician_notes: fields.notes, odometer_out: fields.odometer.trim() ? Number(fields.odometer) : null,
    remaining_codes: [...new Set(fields.remaining.toUpperCase().split(/[\s,;]+/).filter(Boolean))] });
  const changed = !!selected && JSON.stringify(fields) !== JSON.stringify(fieldsOf(selected));
  const saveForm = async () => { if (await update(written())) setNotice(sq ? 'Ndryshimet u ruajtën.' : 'Changes saved.'); };
  const close = async () => {
    await queue.current;
    if (selected && !selected.technician_submitted_at && changed && !await update(written())) return; // written text is never lost
    setSelected(null); setNotice(''); void load();
  };
  const submit = async () => {
    await queue.current;
    if (!await update({ ...written(), technician_submitted_at: new Date().toISOString() })) return;
    setSelected(null); setNotice(sq ? 'Puna u dërgua për shqyrtim.' : 'Work submitted for review.'); window.scrollTo(0, 0); void load();
  };
  const pauseChanged = async () => {
    const list = await load();
    onChanged?.();
    const fresh = list.find(o => o.id === selected?.id);
    if (fresh) setSelected(s => s && { ...s, status: fresh.status, parts_waiting_since: fresh.parts_waiting_since, parts_note: fresh.parts_note, second_visit_at: fresh.second_visit_at });
  };

  const handOver = async () => {
    if (!selected || !confirm(sq ? 'Automjeti iu dorëzua klientit?' : 'Has the vehicle been handed over to the client?')) return;
    setSaving(true); setError('');
    const r = await supabase!.rpc('hand_over_vehicle', { p_vehicle: selected.vehicle_id });
    setSaving(false);
    if (r.error) return setError(r.error.message);
    setSelected(null); setNotice(sq ? 'Dorëzimi u konfirmua.' : 'The hand-over is confirmed.'); window.scrollTo(0, 0); void load(); onChanged?.();
  };

  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const late = (o: Order) => groupOf(o) === 'todo' && !toHandOver(o) && !!planned(o) && new Date(planned(o)!) < midnight;
  const today = (o: Order) => !!planned(o) && new Date(planned(o)!).toDateString() === new Date().toDateString();
  const state = (o: Order): [string, string] => { const g = groupOf(o); return toHandOver(o) ? ['ready', sq ? 'Gati për dorëzim' : 'Ready for pickup'] : g === 'done' ? ['ready', sq ? 'Përfunduar' : 'Completed'] : g === 'review' ? ['ready', sq ? 'Në shqyrtim' : 'Under review']
    : isPaused(o) ? ['maintenance', sq ? 'Në pritje të pjesëve' : 'Waiting for parts'] : g === 'waiting' ? ['maintenance', sq ? 'Vizita e dytë' : 'Second visit']
    : o.status === 'in_progress' ? ['waiting', checking(o) ? (sq ? 'Në inspektim' : 'In inspection') : sq ? 'Në proces' : 'In progress'] : ['attention', sq ? 'Për t’u nisur' : 'To start']; };
  const when = (o: Order) => planned(o) ? dateText(new Date(planned(o)!), lang, 'dateTime') : (sq ? 'Pa orar' : 'Not scheduled');
  const km = (n: number | null | undefined) => n == null ? '—' : `${Number(n).toLocaleString(numberLocale(lang))} km`;
  const bar = (done: number, total: number) => <span className="job-progress"><progress max={total || 1} value={done} aria-label={sq ? 'Ecuria' : 'Progress'} /><small>{done}/{total} {sq ? 'pika' : 'points'}</small></span>;
  const messages = <>{error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}{notice && <p role="status" className="form-success">{notice}</p>}</>;

  if (!selected) {
    const list = (orders || []).filter(o => groupOf(o));
    const count = (g: Group) => list.filter(o => groupOf(o) === g).length + (g === 'todo' ? checks.length : 0);
    // Late work first, then work already started, then by date.
    const rank = (o: Order) => late(o) ? 0 : o.status === 'in_progress' ? 1 : today(o) ? 2 : 3;
    const shown = list.filter(o => groupOf(o) === tab).sort((a, b) => tab === 'done' ? (b.completed_at || '').localeCompare(a.completed_at || '') : rank(a) - rank(b) || (planned(a) || '9').localeCompare(planned(b) || '9'));
    const tabs: [Group, string][] = [['todo', sq ? 'Për t’u bërë' : 'To do'], ['waiting', sq ? 'Në pritje' : 'Waiting'], ['review', sq ? 'Në shqyrtim' : 'Under review'], ['done', sq ? 'Të përfunduara' : 'Finished']];
    const facts: [string, number, boolean?][] = [[sq ? 'Sot' : 'Today', list.filter(o => groupOf(o) === 'todo' && today(o)).length], [sq ? 'Me vonesë' : 'Late', list.filter(late).length, true],
      [sq ? 'Inspektime' : 'Inspections', checks.length], [sq ? 'Përfunduar këtë javë' : 'Finished this week', list.filter(o => o.status === 'completed' && o.completed_at && +new Date(o.completed_at) > Date.now() - 7 * 864e5).length]];
    return <div className="inspections technician-workspace">
      <div className="page-heading"><div><h1>{sq ? 'Punët e mia' : 'My work'}</h1><p>{name && `${name} · `}{dateText(new Date(), lang, 'full')}</p></div>
        <button type="button" className="secondary-btn" onClick={() => void load()}>{sq ? 'Rifresko' : 'Refresh'}</button></div>
      {messages}
      <dl className="technician-facts four">{facts.map(([label, value, alert]) => <div key={label} className={alert && value ? 'alert' : ''}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="segments" role="group" aria-label={sq ? 'Filtri' : 'Filter'}>{tabs.map(([g, label]) => <button type="button" key={g} aria-pressed={tab === g} onClick={() => setTab(g)}>{label} <b>{count(g)}</b></button>)}</div>
      {!orders && !error && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
      {orders && !count(tab) && <p className="panel empty">{tab === 'todo' ? (sq ? 'Nuk keni punë për momentin.' : 'You have no work right now.') : (sq ? 'Asnjë punë këtu.' : 'No jobs here.')}</p>}
      <div className="inspection-grid">
        {shown.map((o, n) => { const [tone, label] = state(o), items = o.checklist || [], next = tab === 'todo' && n === 0; return <article key={o.id} id={`order-${o.id}`} className={`panel inspection-card ${next ? 'next' : ''}`}>
          <div className="vehicle-card-top"><span className={`status ${tone}`}>{label}</span>{next && <em>{sq ? 'E para në radhë' : 'First in line'}</em>}</div>
          <h2>{o.vehicles?.registration || '—'}</h2><p>{o.vehicles?.make} {o.vehicles?.model}</p>
          <p><b>{say(o.title, lang)}</b></p>
          <small className={late(o) ? 'late' : ''}>{late(o) && `${sq ? 'Me vonesë' : 'Late'} · `}{when(o)}</small>
          {isPaused(o) && o.parts_note && <small>{o.parts_note}</small>}
          {tab !== 'done' && !toHandOver(o) && bar(items.filter(i => i.done).length, items.length)}
          <button type="button" className={`${tab === 'todo' ? 'primary-btn' : 'secondary-btn'} open-order`} onClick={() => openOrder(o)}>{toHandOver(o) ? (sq ? 'Konfirmo dorëzimin' : 'Confirm the hand-over') : tab !== 'todo' ? (sq ? 'Shiko' : 'View') : o.status === 'in_progress' ? (sq ? 'Vazhdo punën' : 'Continue job') : (sq ? 'Hap punën' : 'Open job')}</button>
        </article>; })}
        {tab === 'todo' && checks.map(i => { const points = i.inspection_results || []; return <article key={i.id} className="panel inspection-card">
          <div className="vehicle-card-top"><span className={`status ${i.visit_waiting || i.payment_waiting ? 'maintenance' : 'waiting'}`}>{i.visit_waiting ? (sq ? 'Në pritje të klientit' : 'Waiting for client') : i.payment_waiting ? (sq ? 'Në pritje të pagesës' : 'Waiting for payment') : sq ? 'Inspektim' : 'Inspection'}</span></div>
          <h2>{i.vehicles?.registration || '—'}</h2><p>{i.vehicles?.make} {i.vehicles?.model}</p>
          <p><b>{sq ? 'Raporti OBD dhe lista e kontrollit' : 'OBD report and checklist'}</b></p><small>{i.visit_at || i.visit_place ? [i.visit_at && dateText(new Date(i.visit_at), lang, 'dateTime'), i.visit_place].filter(Boolean).join(' · ') : dateText(new Date(i.started_at), lang)}</small>
          {bar(points.filter(p => p.result !== 'pending').length, points.length)}
          <button type="button" className={`${i.visit_waiting || i.payment_waiting ? 'secondary-btn' : 'primary-btn'} open-check`} onClick={() => onOpen({ kind: 'inspection', id: i.id })}>{i.visit_waiting || i.payment_waiting ? (sq ? 'Shiko' : 'View') : sq ? 'Plotëso' : 'Fill in'}</button></article>; })}
      </div>
    </div>;
  }

  const items = selected.checklist || [], done = items.filter(i => i.done).length, sent = !['approved', 'in_progress', 'waiting_parts'].includes(selected.status) || !!selected.technician_submitted_at, paused = isPaused(selected);
  const needsProof = !!(selected.source_inspection_id || selected.parent_order_id);
  const missing = [
    paused && (sq ? 'puna është në pauzë për pjesë' : 'the job is paused for parts'),
    done < items.length && (items.length - done === 1 ? (sq ? '1 pikë e listës' : '1 checklist point') : sq ? `${items.length - done} pika të listës` : `${items.length - done} checklist points`),
    items.some(i => i.done && i.state === 'problem' && !i.note?.trim()) && (sq ? 'përshkrimi i problemit' : 'the problem description'),
    !fields.resolution.trim() && (sq ? 'puna e kryer' : 'work performed'),
    needsProof && !files.photos && (sq ? 'një foto' : 'a photo'), needsProof && !files.reports && (sq ? 'raporti DTC' : 'the DTC report'),
    (needsProof || selected.planned_service) && !fields.odometer.trim() && (sq ? 'kilometrazhi' : 'the mileage')
  ].filter(Boolean) as string[];
  const v = selected.vehicles;
  // The automatic text on orders from an inspection is a note for the admin, not for the technician.
  const instructions = /^Urdh[eë]r i krijuar automatikisht/.test(selected.procedure_instructions || '') ? '' : selected.procedure_instructions;

  return <div className="inspections technician-workspace technician-detail">
    <div className="inspection-head">
      <button type="button" className="secondary-btn" disabled={saving} onClick={() => void close()}><ArrowLeft size={18} />{sq ? 'Kthehu' : 'Back'}</button>
      <div><h1>{v?.registration || '—'} <small>{v?.make} {v?.model}</small></h1>
        <div className="inspection-progress"><progress max={items.length || 1} value={done} aria-label={sq ? 'Ecuria' : 'Progress'} /><span>{done}/{items.length} {sq ? 'pika' : 'points'} · {say(selected.title, lang)}</span></div></div>
      <span className={`status ${state(selected)[0]}`}>{state(selected)[1]}</span>
    </div>
    {messages}
    {toHandOver(selected) && <div className="start-job hand-over"><span>{selected.status === 'cancelled' ? (sq ? 'Riparimi nuk u krye. Dorëzojani automjetin klientit, pastaj konfirmojeni këtu.' : 'The repair was not done. Hand the vehicle over to the client, then confirm it here.') : (sq ? 'Puna u miratua. Dorëzojani automjetin klientit, pastaj konfirmojeni këtu.' : 'The work is approved. Hand the vehicle over to the client, then confirm it here.')}</span>
      <button type="button" className="primary-btn" disabled={saving} onClick={() => void handOver()}>{sq ? 'Automjeti u dorëzua' : 'Vehicle handed over'}</button></div>}
    {selected.parts_missing && !sent && <div className="start-job"><span>{sq ? 'Pjesët nuk janë ende në magazinë. Puna hapet vetë sapo të mbërrijnë.' : 'The parts are not in storage yet. The job opens by itself as soon as they arrive.'}</span></div>}
    {selected.status === 'approved' && !selected.parts_missing && !sent && <div className="start-job"><span>{sq ? 'Lexoni udhëzimet, pastaj filloni punën.' : 'Read the instructions, then start the job.'}</span>
      <button type="button" className="primary-btn" disabled={saving} onClick={() => void update({}).then(ok => { if (ok) setNotice(sq ? 'Puna filloi.' : 'Job started.'); })}><Play size={18} />{sq ? 'Fillo punën' : 'Start job'}</button></div>}
    <div className="inspection-layout">
      <div className="inspection-side">
        <section className="panel"><h2>{sq ? 'Automjeti' : 'Vehicle'}</h2><dl className="job-vehicle">
          {([[sq ? 'Viti' : 'Year', v?.model_year], [sq ? 'Motori' : 'Engine', v?.engine], [sq ? 'Kilometrazhi' : 'Mileage', km(v?.current_odometer)], ['VIN', v?.vin], [sq ? 'Takimi' : 'Appointment', <>{when(selected)}{selected.planned_service && !selected.second_visit_at && <small> · {visitText(selected.appointment_state, lang)}</small>}</>], [sq ? 'Urdhri' : 'Order', selected.order_number]] as [string, React.ReactNode][])
            .map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x || '—'}</dd></div>)}</dl></section>
        {selected.complaint && <section className="panel"><h2>{sq ? 'Ankesa dhe gjetjet' : 'Complaint and findings'}</h2><p style={{ whiteSpace: 'pre-line' }}>{say(selected.complaint, lang)}</p></section>}
        <section className="panel"><h2>{sq ? 'Kode aktive' : 'Active codes'} <span className="count">{history.codes.length}</span></h2>
          {history.codes.length ? <ul className="line-list">{history.codes.map(c => <li key={c.id}><b>{c.fault_code}</b><span>{c.description}</span></li>)}</ul> : <p className="muted">{sq ? 'Asnjë kod.' : 'No codes.'}</p>}</section>
        <section className="panel"><h2>{sq ? 'Servise të mëparshme' : 'Previous services'}</h2>
          {history.events.length ? <ul className="line-list">{history.events.map(e => <li key={e.id}><span>{say(e.title, lang)}<small>{dateText(new Date(e.performed_at), lang)} · {km(e.odometer)}</small></span></li>)}</ul> : <p className="muted">{sq ? 'Asnjë servis i regjistruar.' : 'No recorded services.'}</p>}</section>
      </div>
      <div className="inspection-main">
        {(instructions || !!selected.evaluation?.length) && <section className="panel job-guide"><h2>{sq ? 'Udhëzimet e punës' : 'Work instructions'}</h2>
          {instructions && <p style={{ whiteSpace: 'pre-line' }}>{say(instructions, lang)}</p>}
          <Evaluation findings={selected.evaluation} /></section>}
        <section className="panel"><div className="category-head"><h2>{sq ? 'Lista e kontrollit' : 'Work checklist'} <span className={`count ${items.length && done === items.length ? 'full' : ''}`}>{done}/{items.length}</span></h2></div>
          <JobChecklist items={items} onChange={sent || selected.parts_missing ? undefined : answer} /></section>
        <JobParts key={`parts-${selected.id}`} orderId={selected.id} admin={false} editable={!sent} />
        <PartsPause key={`${selected.id}-${selected.parts_waiting_since}-${selected.second_visit_at}`} order={selected} admin={false} onChanged={() => void pauseChanged()} />
        <JobFiles key={selected.id} order={selected} checking={checking(selected)} editable={!sent && !selected.parts_missing} onCount={setFiles}
          onReport={r => setFields(f => ({ ...f, remaining: r.codes.join(', '), odometer: r.km ? String(r.km) : f.odometer }))} />
        {sent ? <section className="panel"><h2>{sq ? 'Puna e kryer' : 'Work performed'}</h2><p style={{ whiteSpace: 'pre-line' }}>{selected.resolution || '—'}</p>{selected.technician_notes && <p>{selected.technician_notes}</p>}
          <p className="muted">{selected.status === 'completed' ? (sq ? 'Kjo punë është mbyllur.' : 'This job is closed.') : (sq ? 'Kjo punë është dërguar për shqyrtim dhe nuk mund të ndryshohet.' : 'This work has been submitted for review and can no longer be edited.')}</p></section>
          : !selected.parts_missing && <><section className="panel"><h2>{sq ? 'Rezultati' : 'Result'}</h2><div className="technician-fields">
            <label className="wide">{sq ? 'Zgjidhja / puna e kryer' : 'Resolution / work performed'}<textarea rows={4} value={fields.resolution} onChange={e => setFields({ ...fields, resolution: e.target.value })} /></label>
            <label className="wide">{sq ? 'Shënime për administratorin' : 'Notes for manager'}<textarea rows={2} value={fields.notes} onChange={e => setFields({ ...fields, notes: e.target.value })} /></label>
            <label>{sq ? 'Kilometrazhi në dalje' : 'Odometer out'}<input type="number" min="0" inputMode="numeric" value={fields.odometer} onChange={e => setFields({ ...fields, odometer: e.target.value })} /></label>
            <label>{sq ? 'Kode DTC të mbetura (bosh nëse nuk ka)' : 'Remaining DTC codes (empty if none)'}<input value={fields.remaining} onChange={e => setFields({ ...fields, remaining: e.target.value })} /></label></div></section>
          <div className="inspection-send"><span>{missing.length ? <><b>{sq ? 'Mungon' : 'Still needed'}:</b> {missing.join(', ')}</> : (sq ? 'Gjithçka është gati për dërgim' : 'Everything is ready to send')}</span>
            <div className="parts-actions"><button type="button" className="secondary-btn" disabled={saving} onClick={() => void saveForm()}>{sq ? 'Ruaj progresin' : 'Save progress'}</button>
              <button type="button" className="primary-btn" disabled={saving || missing.length > 0} onClick={() => void submit()}><Send size={16} />{sq ? 'Dërgo për shqyrtim' : 'Submit for review'}</button></div></div></>}
      </div>
    </div>
  </div>;
}
