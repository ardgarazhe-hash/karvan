'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import LanguageSelect from '@/components/LanguageSelect';
import Logo from '@/components/Logo';
import ServiceTimeline, { type PlannedVisit } from '@/components/ServiceTimeline';
import { localTime } from '@/components/PartsPause';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';

type Name = { sq: string; en: string };
type Plan = {
  company: string; plate: string; vehicle: string; services: (Name & { expected_at: string | null })[];
  approval: { status: 'sent' | 'accepted' | 'declined' | 'expired'; valid_until: string | null; items: (Name & { plan_id: string; km: number | null; months: number | null; price: number })[] } | null;
  visits: { id: string; at: string; minutes: number; state: string; wish: string | null; approved: boolean; total: number; services: Name[] }[];
};

// Opened by the client from the private link, without an account.
export default function ClientPlan() {
  const { token } = useParams<{ token: string }>();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [plan, setPlan] = useState<Plan | null | undefined>(undefined);
  const [timeline, setTimeline] = useState<PlannedVisit[]>([]);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [other, setOther] = useState({ id: '', at: '', note: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.rpc('get_service_plan', { p_token: token });
    if (r.error) { setError(r.error.message); setPlan(null); return; }
    setPlan(r.data as Plan | null);
    const v = await supabase!.rpc('get_plan_timeline', { p_token: token });
    if (v.error) setError(v.error.message); else setTimeline(v.data as PlannedVisit[]);
  }, [token]);
  // The request is only sent once then() is called.
  useEffect(() => { void load(); supabase!.rpc('link_opened', { p_kind: 'plan', p_token: token }).then(() => {}); }, [load, token]);

  const send = async (fn: string, args: object) => {
    setBusy(true); setError('');
    const r = await supabase!.rpc(fn, { p_token: token, ...args });
    if (r.error) setError(r.error.message); else { setOther({ id: '', at: '', note: '' }); await load(); }
    setBusy(false);
  };
  const answer = (accept: boolean) => {
    if (!name.trim()) return setError('Enter your name.');
    if (confirm(accept ? (sq ? 'T’i miratoni këto shpenzime për 12 muaj?' : 'Approve these costs for 12 months?') : (sq ? 'Të mos miratohen këto shpenzime?' : 'Do not approve these costs?'))) void send('respond_service_plan', { p_accept: accept, p_name: name, p_note: note });
  };
  const t = (x: Name) => sq ? x.sq : x.en;
  const money = (n: number) => `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const every = (x: { km: number | null; months: number | null }) => [x.km && `${Number(x.km).toLocaleString(numberLocale(lang))} km`, x.months && `${x.months} ${sq ? 'muaj' : 'months'}`].filter(Boolean).join(sq ? ' ose ' : ' or ');
  const a = plan?.approval;

  return <main className="client-quote"><div className="panel">
    <div className="client-quote-head"><span className="login-brand"><Logo size={36} /><b className="wordmark">{plan?.company || 'KARVAN'}</b></span><LanguageSelect /></div>
    {plan === undefined ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : !plan ? <p>{error ? sayError(error, lang) : sq ? 'Kjo lidhje nuk është e vlefshme.' : 'This link is not valid.'}</p> : <>
      <h1>{sq ? 'Mirëmbajtja e automjetit' : 'Vehicle maintenance'}</h1>
      <p>{plan.vehicle} · <b>{plan.plate}</b></p>
      {error && <p className="notice" role="alert">{sayError(error, lang)}</p>}
      {plan.visits.map(v => <section className="client-visit" key={v.id}>
        <h2>{sq ? 'Takimi' : 'Appointment'}</h2>
        <p className="client-visit-time">{dateText(new Date(v.at), lang, 'dateTime')}</p>
        <p>{v.state === 'confirmed' ? (sq ? 'I konfirmuar. Ju presim!' : 'Confirmed. See you then!') : v.state === 'change' ? (sq ? 'Kërkuat kohë tjetër. Do t’ju përgjigjemi' : 'You asked for another time. We will get back to you') : (sq ? 'Pret konfirmimin tuaj' : 'Waiting for your confirmation')}{v.wish && `: ${dateText(new Date(v.wish), lang, 'dateTime')}`}</p>
        <ul>{v.services.map((s, n) => <li key={n}>{t(s)}</li>)}</ul>
        <p>{sq ? 'Shuma' : 'Amount'}: <b>{money(v.total)}</b> · {v.approved ? (sq ? 'e miratuar' : 'approved') : (sq ? 'pret miratimin tuaj' : 'waiting for your approval')}</p>
        {new Date(v.at) < new Date() ? null : other.id === v.id ? <>
          <label>{sq ? 'Kur ju përshtatet?' : 'When would suit you?'}<input type="datetime-local" min={localTime(new Date().toISOString())} value={other.at} onChange={e => setOther({ ...other, at: e.target.value })} /></label>
          <label>{sq ? 'Koment (opsional)' : 'Comment (optional)'}<textarea rows={2} maxLength={500} value={other.note} onChange={e => setOther({ ...other, note: e.target.value })} /></label>
          <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => setOther({ id: '', at: '', note: '' })}>{sq ? 'Anulo' : 'Cancel'}</button>
            <button className="primary-btn" disabled={busy || (!other.at && !other.note.trim())} onClick={() => void send('respond_appointment', { p_order: v.id, p_confirm: false, p_wish: other.at ? new Date(other.at).toISOString() : null, p_note: other.note })}>{sq ? 'Dërgo kërkesën' : 'Send request'}</button></div></>
          : <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => setOther({ id: v.id, at: '', note: '' })}>{sq ? 'Kërko kohë tjetër' : 'Ask for another time'}</button>
            {v.state !== 'confirmed' && <button className="primary-btn" disabled={busy} onClick={() => void send('respond_appointment', { p_order: v.id, p_confirm: true })}>{sq ? 'Konfirmo takimin' : 'Confirm appointment'}</button>}</div>}
      </section>)}
      {a && <><h2>{sq ? 'Shërbimet dhe çmimet' : 'Services and prices'}</h2>
        <table><tbody>{a.items.map(x => <tr key={x.plan_id}><td>{t(x)}<br /><small>{sq ? 'çdo' : 'every'} {every(x)}</small></td><td><b>{Number(x.price) ? money(x.price) : (sq ? 'Falas' : 'Free')}</b></td></tr>)}</tbody></table>
        {a.status === 'sent' ? <>
          <p>{sq ? 'Duke miratuar, pranoni që secili shërbim të kryhet kur t’i vijë koha, deri në këtë çmim, për 12 muaj. Për çdo shpenzim tjetër do t’ju pyesim.' : 'By approving, you agree that each service is done when it is due, up to this price, for 12 months. We will ask you about any other cost.'}</p>
          <label>{sq ? 'Emri juaj' : 'Your name'}<input value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} /></label>
          <label>{sq ? 'Koment (opsional)' : 'Comment (optional)'}<textarea rows={3} value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label>
          <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => answer(false)}>{sq ? 'Mos mirato' : 'Do not approve'}</button><button className="primary-btn" disabled={busy} onClick={() => answer(true)}>{sq ? 'Mirato shpenzimet' : 'Approve costs'}</button></div></>
          : <p className="notice" role="status">{a.status === 'accepted' ? `${sq ? 'Faleminderit! Shpenzimet janë të miratuara deri më' : 'Thank you! The costs are approved until'} ${dateText(new Date(`${a.valid_until}T12:00:00`), lang)}.`
            : a.status === 'declined' ? (sq ? 'Shpenzimet nuk u miratuan. Do t’ju kontaktojmë.' : 'The costs were not approved. We will contact you.') : (sq ? 'Miratimi ka skaduar. Do t’ju dërgojmë një të ri.' : 'The approval has expired. We will send you a new one.')}</p>}
        {a.status === 'accepted' && <details><summary>{sq ? 'Tërhiq miratimin' : 'Withdraw approval'}</summary><label>{sq ? 'Emri juaj' : 'Your name'}<input value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} /></label>
          <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => answer(false)}>{sq ? 'Tërhiqe' : 'Withdraw'}</button></div></details>}</>}
      {timeline.length > 0 && <><h2>{sq ? 'Kalendari i vizitave' : 'Visit timeline'}</h2><ServiceTimeline visits={timeline} />
        <p><small>{sq ? 'Shërbimet bashkohen që të vini sa më rrallë. Datat varen nga kilometrat dhe mund të ndryshojnë.' : 'Services are grouped so you come as rarely as possible. Dates depend on mileage and may change.'}</small></p></>}
    </>}
  </div></main>;
}
