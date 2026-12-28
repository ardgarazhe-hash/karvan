'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import LanguageSelect from '@/components/LanguageSelect';
import Logo from '@/components/Logo';
import { BesaLine } from '@/components/Besa';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, sayError, severityText, useLang } from '@/lib/language';

type Line = { sq: string; en: string; quantity: number; unit_price: number; total: number };
type Pay = { due: number; paid: number; held: boolean } | null;
type Extra = { id: string; status: string; reason: string | null; items: Line[]; total: number; expires_at: string; version: string; since: string; payment: Pay };
type Job = {
  id: string; order_number: string; vehicle: string; plate: string; status: string; items: Line[]; previous: Line[] | null; total: number; currency: string; expires_at: string; since: string; additions: Extra[]; payment: Pay;
  findings: { source: string; severity: string }[]; progress: 'ready' | 'handed_over' | 'cancelled' | null; repaired: boolean; work_done: string | null;
};
type Visit = { payment: Pay; number: string; status: string; version: string; visit_at: string | null; place: string | null; note: string | null; visit_fee: number; expires_at: string; since: string; vehicles: { plate: string; vehicle: string; fee: number; waived: boolean }[] };
type Quote = { company: string; visit: Visit | null; jobs: Job[] };

// Opened by the client from the private link, without an account. One quote with all its phases, answered one by one.
export default function ClientQuote() {
  const { token } = useParams<{ token: string }>();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [quote, setQuote] = useState<Quote | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<{ id: string; text: string }>({ id: '', text: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.rpc('get_quote', { p_token: token });
    if (r.error) { setError({ id: '', text: r.error.message }); setQuote(q => q || null); } else setQuote(r.data as Quote | null);
  }, [token]);
  // The request is only sent once then() is called.
  useEffect(() => { void load(); supabase!.rpc('link_opened', { p_kind: 'quote', p_token: token }).then(() => {}); }, [load, token]);

  const answer = async (id: string, accept: boolean, fn: string, args: object) => {
    if (!name.trim()) return setError({ id, text: 'Enter your name.' });
    if (!confirm(accept ? (sq ? 'Ta pranoni këtë pjesë të ofertës?' : 'Accept this part of the quote?') : (sq ? 'Ta refuzoni këtë pjesë të ofertës?' : 'Decline this part of the quote?'))) return;
    setBusy(true); setError({ id: '', text: '' });
    const r = await supabase!.rpc(fn, { p_token: token, p_accept: accept, p_name: name, p_note: notes[id] || '', ...args });
    await load(); setBusy(false);
    if (r.error) setError({ id, text: r.error.message });
  };
  const money = (n: number, currency = 'EUR') => `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  const tones: Record<string, [string, string, string]> = { sent: ['Pret përgjigjen tuaj', 'Waiting for your answer', 'waiting'], accepted: ['Pranuar', 'Accepted', 'ready'], declined: ['Refuzuar', 'Declined', 'attention'], expired: ['Skaduar', 'Expired', 'maintenance'],
    changing: ['Po përditësohet', 'Being updated', 'maintenance'], withdrawn: ['Anuluar', 'Cancelled', 'archived'], replaced: ['Anuluar', 'Cancelled', 'archived'] };
  const badge = (status: string) => <em className={`status ${tones[status]?.[2] || ''}`}>{tones[status]?.[sq ? 0 : 1]}</em>;
  const said: Record<string, string> = {
    declined: sq ? 'Kjo pjesë u refuzua. Do t’ju kontaktojmë.' : 'This part was declined. We will contact you.',
    expired: sq ? 'Afati për përgjigje ka kaluar. Na kontaktoni për ta përditësuar.' : 'The time to answer has passed. Contact us to update it.',
    changing: sq ? 'Po e përditësojmë këtë pjesë. Çmimet e reja do të shfaqen këtu.' : 'We are updating this part. The new prices will appear here.',
  };
  const progress = (j: Job) => j.progress === 'ready' ? j.repaired ? (sq ? 'Automjeti juaj është gati. Mund ta merrni.' : 'Your vehicle is ready. You can collect it.') : (sq ? 'Riparimi nuk u krye. Mund ta merrni automjetin.' : 'The repair was not done. You can collect your vehicle.')
    : j.progress === 'handed_over' ? (sq ? 'Automjeti u dorëzua. Faleminderit!' : 'The vehicle has been handed over. Thank you!') : j.progress === 'cancelled' ? (sq ? 'Ky urdhër u anulua.' : 'This order was cancelled.')
    : j.status === 'accepted' && j.payment?.held ? (sq ? 'Faleminderit! Oferta u pranua. Puna fillon pasi të kryhet pagesa.' : 'Thank you! The quote is accepted. Work begins once it is paid.')
    : j.status === 'accepted' ? (sq ? 'Faleminderit! Oferta u pranua dhe puna do të fillojë.' : 'Thank you! The quote is accepted and work will begin.') : said[j.status];
  const payment = (p: Pay, currency?: string) => p && (Number(p.due) > 0 || Number(p.paid) > 0) && <p className="client-quote-total">{Number(p.paid) >= Number(p.due) ? <b>{sq ? 'Paguar' : 'Paid'}</b> : <>{sq ? 'Për t’u paguar' : 'To be paid'}: <b>{money(Number(p.due) - Number(p.paid), currency)}</b></>}</p>;
  const table = (items: Line[], currency?: string) => <table><tbody>{items.map((x, n) => <tr key={n}><td>{sq ? x.sq : x.en}</td><td>{Number(x.quantity).toLocaleString(numberLocale(lang))} × {money(x.unit_price, currency)}</td><td><b>{money(x.total, currency)}</b></td></tr>)}</tbody></table>;
  const form = (id: string, until: string, fn: string, args: object) => <>
    <p>{sq ? 'E vlefshme deri më' : 'Valid until'} {dateText(new Date(until), lang)}</p>
    <label>{sq ? 'Emri juaj' : 'Your name'}<input value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} /></label>
    <label>{sq ? 'Koment (opsional)' : 'Comment (optional)'}<textarea rows={2} value={notes[id] || ''} maxLength={1000} onChange={e => setNotes({ ...notes, [id]: e.target.value })} /></label>
    {error.id === id && error.text && <p role="alert">{sayError(error.text, lang)}</p>}
    <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => void answer(id, false, fn, args)}>{sq ? 'Refuzo' : 'Decline'}</button><button className="primary-btn" disabled={busy} onClick={() => void answer(id, true, fn, args)}>{sq ? 'Prano' : 'Accept'}</button></div>
  </>;

  const visit = quote?.visit, off = ['declined', 'withdrawn', 'replaced', 'changing'];
  const visitTotal = visit ? Number(visit.visit_fee) + visit.vehicles.reduce((n, v) => n + (v.waived ? 0 : Number(v.fee)), 0) : 0;
  const cancelled = (j: Job) => j.progress === 'cancelled' || (j.progress != null && !j.repaired);
  const phases = !quote ? [] : [...(visit ? [{ since: visit.since, id: 'visit', job: null as Job | null, extra: null as Extra | null }] : []),
    ...quote.jobs.flatMap(j => [{ since: j.since, id: j.id, job: j, extra: null as Extra | null }, ...j.additions.map(a => ({ since: a.since, id: a.id, job: j, extra: a as Extra | null }))])].sort((a, b) => a.since.localeCompare(b.since));
  const total = (visit && !off.includes(visit.status) ? visitTotal : 0) + (quote?.jobs || []).filter(j => !cancelled(j)).reduce((n, j) => n + (off.includes(j.status) ? 0 : Number(j.total)) + j.additions.filter(a => !off.includes(a.status)).reduce((m, a) => m + Number(a.total), 0), 0);

  return <main className="client-quote"><div className="panel">
    <div className="client-quote-head"><span className="login-brand"><Logo size={36} /><b className="wordmark">{quote?.company || 'KARVAN'}</b></span><LanguageSelect /></div>
    {quote === undefined ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : !quote ? <p>{error.text ? sayError(error.text, lang) : sq ? 'Kjo lidhje nuk është e vlefshme.' : 'This link is not valid.'}</p> : <>
      <h1>{visit ? (sq ? 'Oferta juaj' : 'Your quote') : (sq ? 'Oferta për riparim' : 'Repair quote')}</h1>
      <BesaLine />
      {phases.length > 1 && <p>{sq ? 'Një ofertë me disa faza. Përgjigjuni secilës veçmas.' : 'One quote in phases. Answer each one separately.'}</p>}
      {phases.map(({ id, job, extra }, n) => { const status = extra ? extra.status : job ? job.status : visit!.status; const title = extra ? (sq ? 'Punë shtesë' : 'Extra work') : job ? (sq ? 'Riparimi' : 'Repair') : (sq ? 'Vizita dhe diagnostikimi' : 'Visit and diagnosis');
        return <section key={id} className={`phase ${status === 'sent' ? 'answer' : ''}`}>
          <div className="phase-head"><h2>{phases.length > 1 && `${sq ? 'Faza' : 'Phase'} ${n + 1}: `}{title}</h2>{badge(status)}</div>
          {!job && visit && <>
            {(visit.visit_at || visit.place) && <p>{[visit.visit_at && dateText(new Date(visit.visit_at), lang, 'dateTime'), visit.place].filter(Boolean).join(' · ')}</p>}
            {visit.note && <p style={{ whiteSpace: 'pre-line' }}>{visit.note}</p>}
            <table><tbody>{Number(visit.visit_fee) > 0 && <tr><td>{sq ? 'Vizita' : 'Visit'}</td><td><b>{money(visit.visit_fee)}</b></td></tr>}
              {visit.vehicles.map(v => <tr key={v.plate}><td>{sq ? 'Diagnostikimi' : 'Diagnosis'} <b>{v.plate}</b> {v.vehicle}</td><td><b>{v.waived ? (sq ? 'Falas' : 'Free') : money(v.fee)}</b></td></tr>)}</tbody></table>
            <p className="client-quote-total">{sq ? 'Totali' : 'Total'}: <b>{money(visitTotal)}</b></p>{payment(visit.payment)}
            {status === 'sent' ? form(id, visit.expires_at, 'respond_visit', { p_version: visit.version }) : <p className="notice" role="status">{status === 'accepted' ? (sq ? 'Faleminderit! Vizita u pranua. Riparimet që duhen do të shtohen këtu.' : 'Thank you! The visit is accepted. Any repairs needed will be added here.') : status === 'withdrawn' ? (sq ? 'Kjo vizitë u anulua.' : 'This visit was cancelled.') : said[status]}</p>}</>}
          {job && <p>{job.vehicle} · <b>{job.plate}</b> · {job.order_number}</p>}
          {job && extra && <>{extra.reason && <p style={{ whiteSpace: 'pre-line' }}>{extra.reason}</p>}{table(extra.items, job.currency)}<p className="client-quote-total">{sq ? 'Totali' : 'Total'}: <b>{money(extra.total, job.currency)}</b></p>{payment(extra.payment, job.currency)}
            {status === 'sent' ? form(id, extra.expires_at, 'respond_quote_addition', { p_addition: extra.id, p_version: extra.version }) : <p className="notice" role="status">{status === 'accepted' ? (sq ? 'Faleminderit! Puna shtesë u pranua.' : 'Thank you! The extra work is accepted.') : said[status]}</p>}</>}
          {job && !extra && <>
            {job.work_done && <><h3>{sq ? 'Puna e kryer' : 'Work done'}</h3><p style={{ whiteSpace: 'pre-line' }}>{job.work_done}</p></>}
            {job.findings.length > 0 && <><h3>{sq ? 'Çfarë gjetëm' : 'What we found'}</h3><ul>{job.findings.map((f, k) => <li key={k}>{say(f.source, lang)}{f.severity && ` · ${severityText(f.severity, lang)}`}</li>)}</ul></>}
            {!['changing', 'replaced'].includes(status) && <><h3>{sq ? 'Pjesët dhe puna' : 'Parts and labour'}</h3>{table(job.items, job.currency)}<p className="client-quote-total">{sq ? 'Totali' : 'Total'}: <b>{money(job.total, job.currency)}</b></p>{payment(job.payment, job.currency)}</>}
            {status === 'sent' && job.previous && JSON.stringify(job.previous) !== JSON.stringify(job.items) && <details><summary>{sq ? 'Oferta ndryshoi. Shihni versionin e mëparshëm' : 'The quote changed. See the earlier version'}</summary>{table(job.previous, job.currency)}</details>}
            {status === 'sent' ? form(id, job.expires_at, 'respond_quote', { p_quote: job.id }) : progress(job) && <p className="notice" role="status">{progress(job)}</p>}</>}
        </section>; })}
      {phases.length > 1 && <p className="client-quote-total">{sq ? 'Totali i ofertës' : 'Quote total'}: <b>{money(total)}</b></p>}
      {!error.id && error.text && <p role="alert">{sayError(error.text, lang)}</p>}
    </>}
  </div></main>;
}
