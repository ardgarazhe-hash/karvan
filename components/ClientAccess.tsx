'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang } from '@/lib/language';
import ClientMessage, { clientOf, hello, type Message } from './ClientMessage';

type Access = { accounts: { id: string; email: string; active: boolean; last_sign_in: string | null }[]; invites: { id: string; email: string; expires_at: string }[] };

/** Who can sign in to this client's own space, and the invitation for it. */
export default function ClientAccess({ customer, email: known }: { customer: string; email: string | null }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [data, setData] = useState<Access | null>(null);
  const [email, setEmail] = useState(known || '');
  const [message, setMessage] = useState<Message | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.rpc('client_access', { p_customer: customer });
    if (r.error) setError(r.error.message); else setData(r.data as Access);
  }, [customer]);
  useEffect(() => { void load(); }, [load]);

  const run = async (name: string, args: object) => {
    setBusy(true); setError('');
    const r = await supabase!.rpc(name, args);
    setBusy(false);
    if (r.error) { setError(r.error.message); return null; }
    await load(); return r;
  };
  const invite = async (to: string) => {
    setMessage(null);
    const r = await run('invite_client', { p_customer: customer, p_email: to });
    if (!r) return;
    const who = await clientOf({ customer });
    setMessage({ ...who, email: to.trim(), subject: sq ? 'Hapësira juaj te KARVAN' : 'Your space at KARVAN', text: [hello(who.name, sq), sq ? 'Tani mund t’i shihni ofertat, pagesat dhe historinë e punëve në një vend.' : 'You can now see your quotes, payments and work history in one place.',
      sq ? 'Zgjidhni një fjalëkalim këtu (lidhja vlen 7 ditë):' : 'Choose a password here (the link is valid for 7 days):', `${location.origin}/join/${r.data}`].join('\n') });
  };

  return <div className="panel overview-card client-access"><div className="panel-head"><h2>{sq ? 'Hapësira e klientit' : 'Client space'}</h2></div>
    <p className="muted">{sq ? 'Klienti hyn me email dhe fjalëkalim dhe sheh vetëm ofertat, pagesat, punët e kryera dhe servisin e radhës.' : 'The client signs in with email and password, and sees only their quotes, payments, finished work and next service.'}</p>
    {data && [...data.accounts.map(a => <div className="access-row" key={a.id}><span><b>{a.email}</b><small>{a.active ? a.last_sign_in ? `${sq ? 'Hyrja e fundit' : 'Last sign-in'}: ${dateText(new Date(a.last_sign_in), lang, 'dateTime')}` : (sq ? 'Ende nuk ka hyrë' : 'Has not signed in yet') : (sq ? 'Pa qasje' : 'No access')}</small></span>
      <button type="button" className="text-btn" disabled={busy} onClick={() => void run('set_client_access', { p_customer: customer, p_user: a.id, p_active: !a.active })}>{a.active ? (sq ? 'Hiq qasjen' : 'Remove access') : (sq ? 'Rikthe qasjen' : 'Restore access')}</button></div>),
    ...data.invites.map(i => <div className="access-row" key={i.id}><span><b>{i.email}</b><small>{new Date(i.expires_at) < new Date() ? (sq ? 'Ftesa skadoi' : 'The invitation expired') : `${sq ? 'Ftuar, vlen deri më' : 'Invited, valid until'} ${dateText(new Date(i.expires_at), lang)}`}</small></span>
      <span><button type="button" className="text-btn" disabled={busy} onClick={() => void invite(i.email)}>{sq ? 'Lidhje e re' : 'New link'}</button> <button type="button" className="text-btn" disabled={busy} onClick={() => { setMessage(null); void run('cancel_client_invite', { p_invite: i.id }); }}>{sq ? 'Anulo ftesën' : 'Cancel invitation'}</button></span></div>)]}
    <form className="access-form" onSubmit={e => { e.preventDefault(); void invite(email); }}><input type="email" required aria-label={sq ? 'Email-i i klientit' : 'Client’s email'} placeholder={sq ? 'Email-i i klientit' : 'Client’s email'} value={email} onChange={e => setEmail(e.target.value)} />
      <button type="submit" className="secondary-btn" disabled={busy}>{sq ? 'Fto klientin' : 'Invite the client'}</button></form>
    {message && <div className="service-link"><ClientMessage message={message} /></div>}
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
  </div>;
}
