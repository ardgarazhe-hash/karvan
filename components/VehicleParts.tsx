'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, priorityText, say, sayError, statusText, useLang } from '@/lib/language';
import { localDay, partState, type JobPart, type Priority } from '@/lib/stock';
import type { Target } from '@/lib/tasks';

type Job = { id: string; order_number: string; title: string; status: string; created_at: string };
type Line = { id: string; work_order_id: string; description: string; description_en: string | null; quantity: number; priority: Priority; confirmed_at: string | null; used_at: string | null };
type Asked = { id: string; started_at: string; inspection_recommended_parts: { id: string; part_number: string; description: string | null; quantity: number; priority: Priority }[] };
const closed = (j: Job) => ['completed', 'cancelled'].includes(j.status);

/** The parts of a vehicle, separately for each of its jobs: open jobs first, then what earlier jobs used. */
export default function VehicleParts({ vehicleId, onOpen }: { vehicleId: string; onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [data, setData] = useState<{ jobs: Job[]; lines: Line[]; states: JobPart[]; asked: Asked[] } | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [w, i] = await Promise.all([
        supabase!.from('work_orders').select('id,order_number,title,status,created_at').eq('vehicle_id', vehicleId).order('created_at', { ascending: false }).order('id').limit(40),
        supabase!.from('inspections').select('id,started_at,inspection_recommended_parts(id,part_number,description,quantity,priority)').eq('vehicle_id', vehicleId).eq('status', 'draft').order('started_at'),
      ]);
      const jobs = (w.data || []) as Job[], ids = jobs.map(j => j.id);
      const [l, ...s] = await Promise.all([
        ids.length ? supabase!.from('job_parts').select('id,work_order_id,description,description_en,quantity,priority,confirmed_at,used_at').in('work_order_id', ids).order('created_at').order('id') : { data: [], error: null },
        ...jobs.filter(j => !closed(j)).map(j => supabase!.rpc('job_parts_status', { p_order: j.id })),
      ]);
      if (!alive) return;
      const error = w.error || i.error || l.error || s.find(r => r.error)?.error;
      if (error) return setMsg(error.message);
      setData({ jobs, lines: (l.data || []) as Line[], states: s.flatMap(r => (r.data || []) as JobPart[]), asked: ((i.data || []) as unknown as Asked[]).filter(x => x.inspection_recommended_parts.length) });
    })();
    return () => { alive = false; };
  }, [vehicleId]);

  const count = (n: number) => Number(n).toLocaleString(numberLocale(lang), { maximumFractionDigits: 2 });
  const urgency = (p: Priority) => p !== 'normal' && <em className={`status ${p === 'urgent' ? 'attention' : 'archived'}`}>{priorityText(p, lang)}</em>;
  const linesOf = (j: Job) => (data?.lines || []).filter(l => l.work_order_id === j.id);
  const stateOf = (l: Line, j: Job): { label: string; tone: string; note?: string } => {
    if (l.used_at) return partState('used', sq);
    if (closed(j)) return { label: sq ? 'Nuk u përdor' : 'Not used', tone: 'archived' };
    if (!l.confirmed_at) return { label: sq ? 'Për t’u konfirmuar' : 'To confirm', tone: 'attention' };
    const s = data!.states.find(x => x.id === l.id);
    return s ? { ...partState(s.state, sq), note: [s.location && `${sq ? 'Rafti' : 'Shelf'} ${s.location}`, s.state === 'incoming' && s.expected_at && `${sq ? 'Pritet më' : 'Expected'} ${dateText(localDay(s.expected_at), lang)}`].filter(Boolean).join(' · ') } : { label: '—', tone: 'maintenance' };
  };
  const job = (j: Job) => { const lines = linesOf(j), waiting = closed(j) ? 0 : lines.filter(l => !l.confirmed_at).length; return <article className="phase vehicle-job" key={j.id}>
    <div className="phase-head"><h3>{say(j.title, lang)}</h3><span className={`status ${closed(j) ? 'archived' : 'waiting'}`}>{statusText(j.status, lang)}</span></div>
    <p className="muted">{j.order_number} · {dateText(new Date(j.created_at), lang)}</p>
    {lines.length ? <ul className="line-list">{lines.map(l => { const s = stateOf(l, j); return <li key={l.id}><span><b>{count(l.quantity)} ×</b> {sq ? l.description : l.description_en || l.description}{s.note && <small>{s.note}</small>}</span>{!closed(j) && urgency(l.priority)}<em className={`status ${s.tone}`}>{s.label}</em></li>; })}</ul>
      : <p>{sq ? 'Kjo punë nuk ka pjesë.' : 'This job has no parts.'}</p>}
    <div className="parts-actions">{waiting > 0 && <button type="button" className="primary-btn" onClick={() => onOpen({ kind: 'stock', id: j.id, focus: 'requests' })}>{sq ? 'Konfirmo pjesët' : 'Confirm the parts'} ({waiting})</button>}
      <button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'order', id: j.id, focus: lines.length ? '.job-parts' : undefined })}>{sq ? 'Hap punën' : 'Open job'}</button></div>
  </article>; };
  const open = (data?.jobs || []).filter(j => !closed(j)), past = (data?.jobs || []).filter(j => closed(j) && linesOf(j).length);

  return <section className="panel plan-page vehicle-parts">
    <h2>{sq ? 'Pjesët sipas punës' : 'Parts by job'}</h2>
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
    {!data && !msg && <p className="muted">{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>}
    {data && !open.length && !past.length && !data.asked.length && <p className="muted">{sq ? 'Ky automjet nuk ka ende punë me pjesë.' : 'This vehicle has no jobs with parts yet.'}</p>}
    {data?.asked.map(i => <article className="phase vehicle-job" key={i.id}>
      <div className="phase-head"><h3>{sq ? 'Inspektimi' : 'Inspection'}</h3><span className="status waiting">{sq ? 'Në inspektim' : 'In inspection'}</span></div>
      <p className="muted">{sq ? 'Tekniku i ka kërkuar. I konfirmoni pasi ta dërgojë inspektimin.' : 'Asked for by the technician. You confirm them once the inspection is sent.'}</p>
      <ul className="line-list">{i.inspection_recommended_parts.map(p => <li key={p.id}><span><b>{count(p.quantity)} ×</b> {[p.part_number, p.description].filter(Boolean).join(' · ')}</span>{urgency(p.priority)}</li>)}</ul>
      <div className="parts-actions"><button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'inspection', id: i.id })}>{sq ? 'Hap inspektimin' : 'Open inspection'}</button></div></article>)}
    {open.map(job)}
    {past.length > 0 && <details><summary>{sq ? 'Punë të mbyllura' : 'Closed jobs'} ({past.length})</summary><div className="vehicle-jobs">{past.map(job)}</div></details>}
  </section>;
}
