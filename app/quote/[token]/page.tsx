'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import LanguageSelect from '@/components/LanguageSelect';
import Logo from '@/components/Logo';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, sayError, severityText, useLang } from '@/lib/language';

type Quote = {
  company: string; order_number: string; vehicle: string; plate: string; status: 'sent' | 'accepted' | 'declined' | 'replaced' | 'expired';
  items: { sq: string; en: string; quantity: number; unit_price: number; total: number }[];
  findings: { source: string; severity: string }[]; total: number; currency: string; expires_at: string;
  progress: 'ready' | 'handed_over' | 'cancelled' | null; repaired: boolean; work_done: string | null;
};

// Opened by the client from the private link, without an account.
export default function ClientQuote() {
  const { token } = useParams<{ token: string }>();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [quote, setQuote] = useState<Quote | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.rpc('get_quote', { p_token: token });
    if (r.error) { setError(r.error.message); setQuote(null); } else setQuote(r.data as Quote | null);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const answer = async (accept: boolean) => {
    if (!name.trim()) return setError('Enter your name.');
    if (!confirm(accept ? (sq ? 'Ta pranoni këtë ofertë?' : 'Accept this quote?') : (sq ? 'Ta refuzoni këtë ofertë?' : 'Decline this quote?'))) return;
    setBusy(true); setError('');
    const r = await supabase!.rpc('respond_quote', { p_token: token, p_accept: accept, p_name: name, p_note: note });
    if (r.error) setError(r.error.message);
    await load(); setBusy(false);
  };
  const money = (n: number) => `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${quote?.currency || 'EUR'}`;
  const closed: Record<string, string> = {
    accepted: sq ? 'Faleminderit! Oferta u pranua dhe puna do të fillojë.' : 'Thank you! The quote is accepted and work will begin.',
    declined: sq ? 'Oferta u refuzua. Do t’ju kontaktojmë.' : 'The quote was declined. We will contact you.',
    replaced: sq ? 'Kjo ofertë është zëvendësuar. Kërkoni lidhjen e re.' : 'This quote has been replaced. Please ask for the new link.',
    expired: sq ? 'Kjo ofertë ka skaduar. Na kontaktoni për një të re.' : 'This quote has expired. Contact us for a new one.',
  };

  const progress = !quote?.progress ? '' : quote.progress === 'ready'
    ? quote.repaired ? (sq ? 'Automjeti juaj është gati. Mund ta merrni.' : 'Your vehicle is ready. You can collect it.')
      : (sq ? 'Riparimi nuk u krye. Mund ta merrni automjetin.' : 'The repair was not done. You can collect your vehicle.')
    : quote.progress === 'handed_over' ? (sq ? 'Automjeti u dorëzua. Faleminderit!' : 'The vehicle has been handed over. Thank you!')
    : (sq ? 'Ky urdhër u anulua.' : 'This order was cancelled.');

  return <main className="client-quote"><div className="panel">
    <div className="client-quote-head"><span className="login-brand"><Logo size={36} /><b className="wordmark">{quote?.company || 'KARVAN'}</b></span><LanguageSelect /></div>
    {quote === undefined ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : !quote ? <p>{error ? sayError(error, lang) : sq ? 'Kjo lidhje nuk është e vlefshme.' : 'This link is not valid.'}</p> : <>
      <h1>{sq ? 'Oferta për riparim' : 'Repair quote'}</h1>
      <p>{quote.vehicle} · <b>{quote.plate}</b> · {quote.order_number}</p>
      {quote.work_done && <><h2>{sq ? 'Puna e kryer' : 'Work done'}</h2><p style={{ whiteSpace: 'pre-line' }}>{quote.work_done}</p></>}
      {quote.findings.length > 0 && <><h2>{sq ? 'Çfarë gjetëm' : 'What we found'}</h2><ul>{quote.findings.map((f, n) => <li key={n}>{say(f.source, lang)}{f.severity && ` · ${severityText(f.severity, lang)}`}</li>)}</ul></>}
      <h2>{sq ? 'Pjesët dhe puna' : 'Parts and labour'}</h2>
      <table><tbody>{quote.items.map((x, n) => <tr key={n}><td>{sq ? x.sq : x.en}</td><td>{Number(x.quantity).toLocaleString(numberLocale(lang))} × {money(x.unit_price)}</td><td><b>{money(x.total)}</b></td></tr>)}</tbody></table>
      <p className="client-quote-total">{sq ? 'Totali' : 'Total'}: <b>{money(quote.total)}</b></p>
      {quote.status !== 'sent' ? <p className="notice" role="status">{progress || closed[quote.status]}</p> : <>
        <p>{sq ? 'E vlefshme deri më' : 'Valid until'} {dateText(new Date(quote.expires_at), lang)}</p>
        <label>{sq ? 'Emri juaj' : 'Your name'}<input value={name} maxLength={120} autoComplete="name" onChange={e => setName(e.target.value)} /></label>
        <label>{sq ? 'Koment (opsional)' : 'Comment (optional)'}<textarea rows={3} value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label>
        {error && <p role="alert">{sayError(error, lang)}</p>}
        <div className="modal-actions"><button className="secondary-btn" disabled={busy} onClick={() => void answer(false)}>{sq ? 'Refuzo' : 'Decline'}</button><button className="primary-btn" disabled={busy} onClick={() => void answer(true)}>{sq ? 'Prano ofertën' : 'Accept quote'}</button></div>
      </>}
    </>}
  </div></main>;
}
