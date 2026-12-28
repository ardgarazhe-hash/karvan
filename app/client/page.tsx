'use client';
import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import LanguageSelect from '@/components/LanguageSelect';
import ThemeButton from '@/components/ThemeButton';
import Logo from '@/components/Logo';
import Besa from '@/components/Besa';
import ServiceTimeline, { type PlannedVisit } from '@/components/ServiceTimeline';
import { supabase } from '@/lib/supabase';
import { localDay } from '@/lib/stock';
import { chargeState, chargeTitle, methodText, payTone, type ChargeKind } from '@/lib/payments';
import { dateText, numberLocale, say, sayError, useLang, visitText } from '@/lib/language';

type Line = { sq: string; en: string; quantity: number; total: number };
type Pay = { due: number; paid: number } | null;
type Extra = { id: string; status: string; reason: string | null; items: Line[]; total: number; since: string; payment: Pay };
type Job = { id: string; order_number: string; vehicle: string; plate: string; status: string; items: Line[]; total: number; since: string; additions: Extra[]; cancelled: boolean; payment: Pay };
type Visit = { number: string; status: string; visit_at: string | null; place: string | null; visit_fee: number; since: string; payment: Pay; vehicles: { plate: string; vehicle: string; fee: number; waived: boolean }[] };
type Space = {
  id: string; company: string; name: string; quotes: { id: string; since: string; visit: Visit | null; jobs: Job[] }[];
  payments: { id: string; kind: ChargeKind; number: string; plates: string[]; since: string; due: number; paid: number; payments: { amount: number; paid_on: string; method: string }[] }[];
  history: { id: string; number: string; title: string; plate: string; vehicle: string; completed_at: string; km: number | null; work_done: string | null }[];
  vehicles: { plate: string; vehicle: string; services: { sq: string; en: string; at: string | null; km: number | null }[]; appointment: { at: string; state: string } | null }[];
};
type Tab = 'quotes' | 'payments' | 'history' | 'next';
const dead = ['declined', 'withdrawn', 'replaced', 'changing'];

/** The client's own space, behind a password: quotes, payments, finished work and the next service. */
export default function ClientSpace() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [planned, setPlanned] = useState<PlannedVisit[]>([]);
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState<Tab>('quotes');
  const [error, setError] = useState('');

  useEffect(() => { void (async () => {
    if (!supabase) return setError('Supabase configuration is missing.');
    const r = await supabase.rpc('client_space');
    if (r.error) setError(r.error.message); else setSpaces((r.data || []) as Space[]);
    const v = await supabase.rpc('client_timeline');
    if (v.error) setError(v.error.message); else setPlanned((v.data || []) as PlannedVisit[]);
  })(); }, []);

  const leave = async () => { await supabase?.auth.signOut(); window.location.assign('/login'); };
  const money = (n: number) => `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const states: Record<string, [string, string, string]> = { sent: ['Pret përgjigjen tuaj', 'Waiting for your answer', 'waiting'], accepted: ['Pranuar', 'Accepted', 'ready'], declined: ['Refuzuar', 'Declined', 'attention'], expired: ['Skaduar', 'Expired', 'maintenance'],
    changing: ['Po përditësohet', 'Being updated', 'maintenance'], replaced: ['Anuluar', 'Cancelled', 'archived'], cancelled: ['Anuluar', 'Cancelled', 'archived'] };
  const badge = (s: string) => <em className={`status ${states[s]?.[2] || ''}`}>{states[s]?.[sq ? 0 : 1]}</em>;
  const paid = { paid: sq ? 'Paguar' : 'Paid', part: sq ? 'Paguar pjesërisht' : 'Partly paid', due: sq ? 'Për t’u paguar' : 'To be paid', back: sq ? 'Për t’u kthyer' : 'To be refunded' };
  const payBadge = (p: Pay) => p && (Number(p.due) > 0 || Number(p.paid) > 0) && <em className={`status ${payTone[chargeState(p)]}`}>{paid[chargeState(p)]}</em>;
  const lines = (items: Line[]) => <ul className="line-list">{items.map((x, n) => <li key={n}><span>{sq ? x.sq : x.en || x.sq} × {Number(x.quantity).toLocaleString(numberLocale(lang))}</span><strong>{money(x.total)}</strong></li>)}</ul>;

  const space = spaces?.find(s => s.id === chosen) || spaces?.[0];
  const owed = (space?.payments || []).reduce((n, p) => n + Math.max(0, Number(p.due) - Number(p.paid)), 0);
  const tabs: [Tab, string, number][] = space ? [['quotes', sq ? 'Ofertat' : 'Quotes', space.quotes.length], ['payments', sq ? 'Pagesat' : 'Payments', space.payments.length], ['history', sq ? 'Punët e kryera' : 'Work done', space.history.length], ['next', sq ? 'Servisi i radhës' : 'Next service', space.vehicles.length]] : [];
  const none = (text: string) => <p className="panel empty">{text}</p>;

  return <main className="client-space"><div className="client-space-in">
    <header className="client-quote-head"><span className="login-brand"><Logo size={36} /><b className="wordmark">{space?.company || 'KARVAN'}</b></span>
      <span className="client-space-tools"><LanguageSelect /><ThemeButton /><button type="button" className="secondary-btn" onClick={() => void leave()}><LogOut size={16} />{sq ? 'Dil' : 'Sign out'}</button></span></header>
    {space && <Besa firstVisit />}
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    {!spaces && !error && none(sq ? 'Duke ngarkuar…' : 'Loading…')}
    {spaces && !space && none(sq ? 'Kjo llogari nuk ka qasje. Na kontaktoni.' : 'This account has no access. Contact us.')}
    {space && <>
      <div className="page-heading"><div><h1>{space.name}</h1><p>{sq ? 'Ofertat, pagesat dhe historia e punëve tuaja.' : 'Your quotes, payments and work history.'}</p></div>
        {spaces!.length > 1 && <select aria-label={sq ? 'Klienti' : 'Customer'} value={space.id} onChange={e => setChosen(e.target.value)}>{spaces!.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</div>
      <p className="pay-owed">{sq ? 'Për t’u paguar' : 'To be paid'}: <b>{money(owed)}</b></p>
      <div className="segments" role="group" aria-label={sq ? 'Pamja' : 'View'}>{tabs.map(([k, label, n]) => <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{label}<b>{n}</b></button>)}</div>

      {tab === 'quotes' && (!space.quotes.length ? none(sq ? 'Ende pa oferta.' : 'No quotes yet.') : <div className="charge-list">{space.quotes.map(q => { const v = q.visit;
        const phases = [...(v ? [{ since: v.since, id: q.id, job: null as Job | null, extra: null as Extra | null }] : []), ...q.jobs.flatMap(j => [{ since: j.since, id: j.id, job: j as Job | null, extra: null as Extra | null }, ...j.additions.map(a => ({ since: a.since, id: a.id, job: j as Job | null, extra: a as Extra | null }))])].sort((a, b) => a.since.localeCompare(b.since));
        const visitTotal = v ? Number(v.visit_fee) + v.vehicles.reduce((n, x) => n + (x.waived ? 0 : Number(x.fee)), 0) : 0;
        const stateOf = (p: typeof phases[number]) => p.job?.cancelled ? 'cancelled' : p.extra ? p.extra.status : p.job ? p.job.status : v!.status;
        const totalOf = (p: typeof phases[number]) => p.extra ? Number(p.extra.total) : p.job ? Number(p.job.total) : visitTotal;
        const plates = [...new Set([...(v?.vehicles || []).map(x => x.plate), ...q.jobs.map(j => j.plate)])];
        const waits = phases.some(p => stateOf(p) === 'sent');
        return <details className="panel client-item" key={q.id} open={waits || undefined}><summary><span><b>{plates.join(', ')}</b><small>{dateText(new Date(q.since), lang)}{phases.length > 1 && ` · ${phases.length} ${sq ? 'faza' : 'phases'}`}</small></span>
          <strong>{money(phases.filter(p => ![...dead, 'cancelled'].includes(stateOf(p))).reduce((n, p) => n + totalOf(p), 0))}</strong>{waits && badge('sent')}</summary>
          {waits && <p>{sq ? 'Për t’u përgjigjur, hapni lidhjen që ju kemi dërguar.' : 'To answer, open the link we sent you.'}</p>}
          {phases.map((p, n) => { const s = stateOf(p); return <section className="phase" key={p.id}><div className="phase-head"><h3>{phases.length > 1 && `${sq ? 'Faza' : 'Phase'} ${n + 1}: `}{chargeTitle(p.extra ? 'extra' : p.job ? 'repair' : 'visit', sq)}</h3><span className="line-end">{badge(s)}{payBadge((p.extra || p.job || v!).payment)}</span></div>
            {p.job ? <p>{p.job.vehicle} · <b>{p.job.plate}</b> · {p.job.order_number}</p> : <p>{[v!.visit_at && dateText(new Date(v!.visit_at), lang, 'dateTime'), v!.place, v!.number].filter(Boolean).join(' · ')}</p>}
            {p.extra?.reason && <p>{p.extra.reason}</p>}
            {!p.job ? <ul className="line-list">{Number(v!.visit_fee) > 0 && <li><span>{sq ? 'Vizita' : 'Visit'}</span><strong>{money(v!.visit_fee)}</strong></li>}{v!.vehicles.map(x => <li key={x.plate}><span>{sq ? 'Diagnostikimi' : 'Diagnosis'} {x.plate}</span><strong>{x.waived ? (sq ? 'Falas' : 'Free') : money(x.fee)}</strong></li>)}</ul>
              : ['changing', 'replaced'].includes(s) ? null : lines((p.extra || p.job).items)}
            {!['changing', 'replaced'].includes(s) && <p className="phase-total">{sq ? 'Totali' : 'Total'}: <b>{money(totalOf(p))}</b></p>}</section>; })}</details>; })}</div>)}

      {tab === 'payments' && (!space.payments.length ? none(sq ? 'Ende nuk ka asgjë për të paguar.' : 'Nothing to pay yet.') : <div className="charge-list">{space.payments.map(c => { const rest = Number(c.due) - Number(c.paid); return <section className="phase" key={c.id}>
        <div className="phase-head"><h3>{chargeTitle(c.kind, sq)}</h3>{payBadge(c)}</div><p>{c.plates.join(', ')} · {c.number} · {dateText(new Date(c.since), lang)}</p>
        <dl className="charge-sums"><div><dt>{sq ? 'Shuma' : 'Amount'}</dt><dd>{money(c.due)}</dd></div><div><dt>{sq ? 'Paguar' : 'Paid'}</dt><dd>{money(c.paid)}</dd></div><div><dt>{rest < 0 ? paid.back : (sq ? 'Mbetet' : 'Remaining')}</dt><dd><b>{money(Math.abs(rest))}</b></dd></div></dl>
        {c.payments.length > 0 && <ul className="line-list">{c.payments.map((p, n) => <li key={n}><span>{dateText(localDay(p.paid_on), lang)} · {methodText(p.method, sq)}</span><strong>{money(p.amount)}</strong></li>)}</ul>}</section>; })}</div>)}

      {tab === 'history' && (!space.history.length ? none(sq ? 'Ende pa punë të përfunduara.' : 'No finished work yet.') : <div className="charge-list">{space.history.map(h => <section className="phase" key={h.id}>
        <div className="phase-head"><h3>{h.plate} · {say(h.title, lang)}</h3><time dateTime={h.completed_at}>{dateText(new Date(h.completed_at), lang)}</time></div>
        <p>{[h.vehicle, h.number, h.km != null && `${Number(h.km).toLocaleString(numberLocale(lang))} km`].filter(Boolean).join(' · ')}</p>
        {h.work_done && <p style={{ whiteSpace: 'pre-line' }}>{h.work_done}</p>}</section>)}</div>)}

      {tab === 'next' && (!space.vehicles.length ? none(sq ? 'Asnjë automjet.' : 'No vehicles.') : <div className="charge-list">{space.vehicles.map(v => <section className="phase" key={v.plate}>
        <div className="phase-head"><h3>{v.plate} · {v.vehicle}</h3></div>
        {v.appointment && <p><b>{sq ? 'Takimi' : 'Appointment'}: {dateText(new Date(v.appointment.at), lang, 'dateTime')}</b> · {visitText(v.appointment.state as any, lang)}</p>}
        {!v.services.length ? <p className="muted">{sq ? 'Ende pa plan mirëmbajtjeje.' : 'No maintenance plan yet.'}</p>
          : planned.some(x => x.plate === v.plate) ? <ServiceTimeline visits={planned.filter(x => x.plate === v.plate)} />
          : <ul className="line-list">{v.services.map((s, n) => <li key={n}><span>{sq ? s.sq : s.en}</span><strong>{[s.at && dateText(localDay(s.at), lang), s.km != null && `${Number(s.km).toLocaleString(numberLocale(lang))} km`].filter(Boolean).join(sq ? ' ose ' : ' or ')}</strong></li>)}</ul>}</section>)}</div>)}
    </>}
  </div></main>;
}
