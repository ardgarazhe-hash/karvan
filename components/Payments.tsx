'use client';
import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';
import { spotlight } from '@/lib/focus';
import { localDay } from '@/lib/stock';
import { chargeState, chargeTitle, methodText, payTone, type Charge } from '@/lib/payments';
import type { Target } from '@/lib/tasks';

type Props = { customer?: string; target?: Target | null; onTargetDone?: () => void; onOpen: (target: Target) => void; onCustomer?: (id: string) => void; onChanged: () => void };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const left = (c: Charge) => c.due - c.paid;

/** What clients owe for each accepted phase, and what they paid. The work of an unpaid phase waits here. With "customer", only that client. */
export default function Payments({ customer, target, onTargetDone, onOpen, onCustomer, onChanged }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [rows, setRows] = useState<Charge[] | null>(null);
  const [filter, setFilter] = useState<'owed' | 'paid' | 'all'>(customer ? 'all' : 'owed');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<{ id: string; amount: string; date: string; method: string; note: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const money = (n: number) => `${n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;

  const load = useCallback(async () => {
    const r = await supabase!.rpc('payments_overview', { p_customer: customer || null });
    if (r.error) { setError(r.error.message); return []; }
    const list = ((r.data || []) as Charge[]).map(c => ({ ...c, due: Number(c.due), paid: Number(c.paid) }));
    setRows(list); return list;
  }, [customer]);
  useEffect(() => { void load(); }, [load]);
  // Opened from a notification or an order: show that amount.
  useEffect(() => {
    if (target?.kind !== 'payments') return;
    setFilter('all'); setQuery('');
    void load().then(list => { const c = list.find(x => [x.id, x.visit_id].includes(target.id)) || list.find(x => x.order_id === target.id && x.blocking) || list.find(x => x.order_id === target.id); if (c) { start(c); spotlight(`#charge-${c.id}`); } onTargetDone?.(); });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = (c: Charge) => { setError(''); setForm(left(c) > 0 ? { id: c.id, amount: left(c).toFixed(2), date: today(), method: 'cash', note: '' } : null); };
  const run = async (name: string, args: object) => {
    setBusy(true); setError('');
    const r = await supabase!.rpc(name, args);
    setBusy(false);
    if (r.error) return setError(r.error.message);
    setForm(null); await load(); onChanged();
  };

  const of = (f: typeof filter) => (rows || []).filter(c => f === 'all' || (f === 'owed' ? left(c) > 0 : left(c) <= 0));
  const words = query.trim().toLowerCase();
  const shown = of(filter).filter(c => !words || `${c.customer || ''} ${c.number} ${c.plates.join(' ')} ${c.plates.join(' ').replace(/\s/g, '')}`.toLowerCase().includes(words));
  const owed = of('owed').reduce((n, c) => n + left(c), 0);

  return <>
    {!customer && <div className="page-heading"><div><h1>{sq ? 'Pagesat' : 'Payments'}</h1><p>{sq ? 'Çfarë kanë për të paguar klientët dhe cila punë pret pagesën.' : 'What clients have to pay, and which work waits for a payment.'}</p></div></div>}
    {rows && (!customer || rows.length > 0) && <p className="pay-owed">{sq ? 'Për t’u paguar' : 'To be paid'}: <b>{money(owed)}</b></p>}
    {!customer && <div className="order-filters"><div className="segments" role="group" aria-label={sq ? 'Statusi' : 'Status'}>{([['owed', sq ? 'Për t’u paguar' : 'To be paid'], ['paid', sq ? 'Paguar' : 'Paid'], ['all', sq ? 'Të gjitha' : 'All']] as const).map(([f, label]) =>
      <button type="button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label}<b>{of(f).length}</b></button>)}</div>
      <div className="searchbox"><input value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko klientin, targën ose numrin…' : 'Search customer, plate or number…'} aria-label={sq ? 'Kërko' : 'Search'} /></div></div>}
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    {!rows && !error && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {rows && !shown.length && <p className="panel empty">{customer || !rows.length ? (sq ? 'Ende nuk ka asgjë për të paguar. Shumat shfaqen kur klienti pranon një fazë të ofertës.' : 'Nothing to pay yet. Amounts appear when the client accepts a phase of a quote.') : (sq ? 'Asgjë në këtë pamje.' : 'Nothing in this view.')}</p>}
    <div className="charge-list">{shown.map(c => { const state = chargeState(c); return <section className="phase" key={c.id} id={`charge-${c.id}`}>
      <div className="phase-head"><h3>{!customer && (onCustomer && c.customer_id ? <button type="button" className="text-btn" onClick={() => onCustomer(c.customer_id!)}>{c.customer}</button> : c.customer || (sq ? 'Pa klient' : 'No customer'))}{!customer && ' · '}{chargeTitle(c.kind, sq)}</h3>
        <em className={`status ${payTone[state]}`}>{c.blocking ? (sq ? 'Puna pret pagesën' : 'Work waits for payment') : { paid: sq ? 'Paguar' : 'Paid', part: sq ? 'Paguar pjesërisht' : 'Partly paid', due: sq ? 'Pa paguar' : 'Not paid', back: sq ? 'Për t’u kthyer' : 'To pay back' }[state]}</em></div>
      <p>{c.plates.join(', ')} · {c.number} · {dateText(new Date(c.since), lang)}{c.released && left(c) > 0 && c.kind !== 'service' && ` · ${sq ? 'Puna vazhdon pa pagesë' : 'Work goes ahead unpaid'}`}</p>
      <dl className="charge-sums"><div><dt>{sq ? 'Shuma' : 'Amount'}</dt><dd>{money(c.due)}</dd></div><div><dt>{sq ? 'Paguar' : 'Paid'}</dt><dd>{money(c.paid)}</dd></div><div><dt>{state === 'back' ? (sq ? 'Për t’u kthyer' : 'To pay back') : (sq ? 'Mbetet' : 'Remaining')}</dt><dd><b>{money(Math.abs(left(c)))}</b></dd></div></dl>
      {c.payments.length > 0 && <ul className="line-list">{c.payments.map(p => <li key={p.id}><span>{dateText(localDay(p.paid_on), lang)} · {methodText(p.method, sq)}{p.note && <small>{p.note}</small>}</span><span className="line-end"><strong>{money(Number(p.amount))}</strong>
        <button type="button" className="text-btn" disabled={busy} aria-label={sq ? 'Fshi pagesën' : 'Delete payment'} onClick={() => { if (confirm(sq ? 'Ta fshij këtë pagesë? Puna që ka filluar nuk ndalet.' : 'Delete this payment? Work that has started is not stopped.')) void run('remove_payment', { p_payment: p.id }); }}><Trash2 size={16} /></button></span></li>)}</ul>}
      {form?.id === c.id ? <form className="pay-form" onSubmit={e => { e.preventDefault(); void run('record_payment', { p_charge: c.id, p_amount: Number(form.amount) || 0, p_paid_on: form.date || null, p_method: form.method, p_note: form.note }); }}>
        <label>{sq ? 'Shuma (EUR)' : 'Amount (EUR)'}<input type="number" min="0.01" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></label>
        <label>{sq ? 'Data' : 'Date'}<input type="date" max={today()} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></label>
        <label>{sq ? 'Mënyra' : 'Method'}<select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{['cash', 'bank'].map(m => <option key={m} value={m}>{methodText(m, sq)}</option>)}</select></label>
        <label>{sq ? 'Shënim (vetëm për ju)' : 'Note (only for you)'}<input maxLength={300} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        <div className="parts-actions"><button type="submit" className="primary-btn" disabled={busy}>{sq ? 'Ruaj pagesën' : 'Save payment'}</button><button type="button" className="secondary-btn" onClick={() => setForm(null)}>{sq ? 'Anulo' : 'Cancel'}</button></div></form>
        : <div className="parts-actions">{left(c) > 0 && <button type="button" className="primary-btn" onClick={() => start(c)}>{sq ? 'Regjistro pagesën' : 'Record payment'}</button>}
          {c.blocking && <button type="button" className="secondary-btn" disabled={busy} onClick={() => { if (confirm(sq ? 'Ta lejoj punën pa pagesë? Shuma mbetet për t’u paguar.' : 'Let the work go ahead without payment? The amount stays owed.')) void run('release_charge', { p_charge: c.id }); }}>{sq ? 'Lejo pa pagesë' : 'Go ahead unpaid'}</button>}
          <button type="button" className="secondary-btn" onClick={() => onOpen(c.visit_id ? { kind: 'quotes', id: c.visit_id } : { kind: 'order', id: c.order_id!, focus: c.kind === 'extra' ? '.quote-additions' : '.quote-editor' })}>{c.visit_id ? (sq ? 'Hap ofertën' : 'Open quote') : (sq ? 'Hap urdhrin e punës' : 'Open work order')}</button></div>}
    </section>; })}</div>
  </>;
}
