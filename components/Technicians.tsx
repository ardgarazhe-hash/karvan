'use client';
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Printer } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, sayError, statusText, useLang } from '@/lib/language';
import type { Target } from '@/lib/tasks';

type Job = { key: string; plate: string; car: string; title: string; status: string; tone: string; done: number; total: number; when?: string; late: boolean; target: Target };
type Finished = { key: string; plate: string; title: string; at: string };
type Technician = { id: string; name: string; active: boolean; jobs: Job[]; finished: Finished[]; repairs: number; checks: number; hours: number | null };

const day = 864e5;

/** What every technician is working on, how far each job is, and what was finished in the chosen period. */
export default function Technicians({ onOpen }: { onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [days, setDays] = useState(7);
  const [data, setData] = useState<{ people: any[]; orders: any[]; inspections: any[] } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!supabase) return;
    const from = new Date(Date.now() - days * day).toISOString();
    const [p, w, i] = await Promise.all([
      supabase.from('profiles').select('id,full_name,active').eq('role', 'technician').order('full_name'),
      supabase.from('work_orders').select('id,title,status,assigned_to,checklist,appointment_at,opened_at,client_confirmed_at,technician_submitted_at,completed_at,parts_waiting_since,parts_missing,second_visit_at,vehicles!work_orders_vehicle_id_fkey(registration,make,model)')
        .not('assigned_to', 'is', null).or(`status.in.(approved,in_progress,waiting_parts),and(status.eq.completed,completed_at.gte.${from})`).order('created_at', { ascending: false }),
      supabase.from('inspections').select('id,status,performed_by,started_at,closed_at,vehicles(registration,make,model),inspection_results(result)')
        .not('performed_by', 'is', null).or(`status.neq.closed,closed_at.gte.${from}`).order('started_at', { ascending: false })
    ]);
    const failed = p.error || w.error || i.error;
    setError(failed?.message || '');
    if (!failed) setData({ people: p.data || [], orders: w.data || [], inspections: i.data || [] });
  }, [days]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, [load]);

  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const since = Date.now() - days * day;
  const technicians: Technician[] = (data?.people || []).map(p => {
    const orders = data!.orders.filter(o => o.assigned_to === p.id);
    const inspections = data!.inspections.filter(i => i.performed_by === p.id);
    const car = (v: any) => ({ plate: v?.registration || '—', car: `${v?.make || ''} ${v?.model || ''}`.trim() });
    const repaired = orders.filter(o => o.status === 'completed' && o.completed_at && +new Date(o.completed_at) >= since);
    const checked = inspections.filter(i => i.status === 'closed' && i.closed_at && +new Date(i.closed_at) >= since);
    const times = repaired.filter(o => o.technician_submitted_at).map(o => (+new Date(o.technician_submitted_at) - +new Date(o.client_confirmed_at || o.opened_at)) / 36e5).filter(h => h >= 0);
    return {
      id: p.id, name: p.full_name || '—', active: p.active, repairs: repaired.length, checks: checked.length,
      hours: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
      jobs: [
        ...inspections.filter(i => i.status !== 'closed').map((i): Job => {
          const points = i.inspection_results || [];
          return { key: i.id, ...car(i.vehicles), title: sq ? 'Inspektim' : 'Inspection', status: sq ? 'Në inspektim' : 'In inspection', tone: 'waiting',
            done: points.filter((r: any) => r.result !== 'pending').length, total: points.length, when: i.started_at, late: false, target: { kind: 'inspection', id: i.id } };
        }),
        ...orders.filter(o => ['approved', 'in_progress', 'waiting_parts'].includes(o.status)).map((o): Job => {
          const list = o.checklist || [], paused = !!o.parts_waiting_since || !!o.parts_missing || o.status === 'waiting_parts', sent = !!o.technician_submitted_at, when = o.second_visit_at || o.appointment_at;
          return { key: o.id, ...car(o.vehicles), title: say(o.title, lang), status: sent ? (sq ? 'Kontrolli përfundimtar' : 'Final check') : statusText(paused ? 'waiting_parts' : o.status, lang),
            tone: sent ? 'ready' : paused ? 'maintenance' : 'waiting', done: list.filter((c: any) => c.done).length, total: list.length, when,
            late: !sent && !paused && !!when && new Date(when) < midnight, target: { kind: 'order', id: o.id, focus: sent ? '.closing-panel' : paused ? '.parts-panel' : undefined } };
        })
      ],
      finished: [
        ...repaired.map(o => ({ key: o.id, ...car(o.vehicles), title: say(o.title, lang), at: o.completed_at })),
        ...checked.map(i => ({ key: i.id, ...car(i.vehicles), title: sq ? 'Inspektim' : 'Inspection', at: i.closed_at }))
      ].sort((a, b) => b.at.localeCompare(a.at))
    };
  }).filter(t => t.active || t.jobs.length || t.finished.length);

  const time = (h: number | null) => h === null ? '—' : h < 1 ? (sq ? 'nën 1 orë' : 'under 1 h') : h < 48 ? `${Math.round(h)} ${sq ? 'orë' : 'h'}`
    : `${(h / 24).toLocaleString(numberLocale(lang), { maximumFractionDigits: 1 })} ${sq ? 'ditë' : 'days'}`;
  const periods: [number, string][] = [[7, sq ? '7 ditë' : '7 days'], [30, sq ? '30 ditë' : '30 days'], [90, sq ? '90 ditë' : '90 days']];

  return <div className="tech-report">
    <div className="page-heading"><div><h1>{sq ? 'Teknikët' : 'Technicians'}</h1>
      <p>{sq ? 'Puna në vazhdim dhe raporti i ecurisë' : 'Work in progress and progress report'} · {dateText(new Date(since), lang)} – {dateText(new Date(), lang)}</p></div>
      <button type="button" className="secondary-btn no-print" onClick={() => window.print()}><Printer size={18} />{sq ? 'Printo raportin' : 'Print report'}</button></div>
    <div className="segments no-print" role="group" aria-label={sq ? 'Periudha' : 'Period'}>{periods.map(([n, label]) =>
      <button type="button" key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{label}</button>)}</div>
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    {!data && !error && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {data && !technicians.length && <p className="panel empty">{sq ? 'Nuk ka teknik aktiv.' : 'No active technician.'}</p>}

    {technicians.map(t => {
      const late = t.jobs.filter(j => j.late).length;
      const facts: [string, string | number, boolean?][] = [
        [sq ? 'Punë në vazhdim' : 'Jobs in progress', t.jobs.length],
        [sq ? 'Me vonesë' : 'Late', late, late > 0],
        [sq ? 'Riparime të përfunduara' : 'Repairs finished', t.repairs],
        [sq ? 'Inspektime të mbyllura' : 'Inspections closed', t.checks],
        [sq ? 'Koha mesatare e riparimit' : 'Average repair time', time(t.hours)]];
      return <section className="panel technician-card" key={t.id}>
        <div className="technician-head"><h2>{t.name}</h2><span className={`status ${!t.active ? 'attention' : t.jobs.length ? 'waiting' : 'ready'}`}>{!t.active ? (sq ? 'Llogari joaktive' : 'Inactive account') : t.jobs.length ? (sq ? 'Me punë' : 'Working') : (sq ? 'I lirë' : 'Free')}</span></div>
        <dl className="technician-facts">{facts.map(([label, value, alert]) => <div key={label} className={alert ? 'alert' : ''}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <h3>{sq ? 'Në vazhdim' : 'In progress'}</h3>
        {!t.jobs.length && <p className="muted">{sq ? 'Asnjë punë e hapur.' : 'No open jobs.'}</p>}
        <div className="technician-jobs">{t.jobs.map(j => <button type="button" key={j.key} onClick={() => onOpen(j.target)}>
          <span><b>{j.plate}</b><small>{j.car}</small></span>
          <span>{j.title}{j.when && <small className={j.late ? 'late' : ''}>{j.late && `${sq ? 'Me vonesë' : 'Late'} · `}{dateText(new Date(j.when), lang)}</small>}</span>
          <span className="job-progress"><progress max={j.total || 1} value={j.done} aria-label={sq ? 'Ecuria' : 'Progress'} /><small>{j.done}/{j.total} {sq ? 'pika' : 'points'}</small></span>
          <span className={`status ${j.tone}`}>{j.status}</span><ArrowRight size={18} className="no-print" /></button>)}</div>
        {t.finished.length > 0 && <details open><summary>{sq ? 'Të përfunduara në këtë periudhë' : 'Finished in this period'} ({t.finished.length})</summary>
          <ul className="line-list">{t.finished.map(f => <li key={f.key}><b>{f.plate}</b><span>{f.title}</span><small>{dateText(new Date(f.at), lang)}</small></li>)}</ul></details>}
      </section>;
    })}
    {technicians.length > 0 && <p className="muted">{sq ? 'Koha mesatare llogaritet nga miratimi deri te dorëzimi i punës dhe përfshin pritjen e pjesëve.' : 'Average time runs from approval until the work is submitted, and includes waiting for parts.'}</p>}
  </div>;
}
