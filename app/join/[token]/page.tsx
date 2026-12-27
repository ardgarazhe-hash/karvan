'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import AccountPage, { minPassword } from '@/components/AccountPage';
import { roleText, sayError, useLang } from '@/lib/language';

type Invite = { company: string; name: string; email: string; role: string; status: 'open' | 'used' | 'expired' };

/** Opened from the private link of an invitation: the person chooses a password and joins the organization. */
export default function Join() {
  const { token } = useParams<{ token: string }>();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [invite, setInvite] = useState<Invite | null | undefined>(undefined);
  const [other, setOther] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);

  const accept = useCallback(async () => {
    const r = await supabase!.rpc('accept_invite', { p_token: token });
    if (r.error) { setBusy(false); return setError(r.error.message); }
    window.location.replace('/');
  }, [token]);

  useEffect(() => {
    void (async () => {
      if (!supabase) { setError('Supabase configuration is missing.'); return setInvite(null); }
      const r = await supabase.rpc('get_invite', { p_token: token });
      if (r.error) { setError(r.error.message); return setInvite(null); }
      const found = r.data as Invite | null;
      const { data: { session } } = await supabase.auth.getSession();
      const mine = session?.user.email?.toLowerCase() || '';
      if (found?.status === 'open' && mine === found.email) { setBusy(true); await accept(); } // back from the confirmation email
      else if (mine) setOther(mine);
      setInvite(found);
    })();
  }, [token, accept]);

  const join = async () => {
    setError('');
    if (password.length < minPassword) return setError('Use at least 8 characters.');
    setBusy(true);
    const auth = supabase!.auth, email = invite!.email;
    const made = await auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/join/${token}` } });
    if (made.data.session) return accept();
    // The address has an account already, for example confirmed on another device: the same password opens it.
    if (made.error?.code === 'user_already_exists' || (!made.error && made.data.user?.identities?.length === 0)) {
      const r = await auth.signInWithPassword({ email, password });
      if (!r.error) return accept();
      setBusy(false);
      return setError(r.error.code === 'email_not_confirmed' ? 'Confirm your email first: open the link we sent you.' : 'This email already has an account. Enter its password, or set a new one on the sign-in page.');
    }
    setBusy(false);
    if (made.error) return setError(made.error.message);
    setConfirmEmail(true);
  };
  const leave = async () => { await supabase!.auth.signOut({ scope: 'local' }); setOther(''); setError(''); };

  return <AccountPage onSubmit={() => void join()}>
    {invite === undefined ? <p className="login-text">{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : !invite || invite.status !== 'open' ? <><h1>{sq ? 'Ftesa' : 'Invitation'}</h1>
        <p className="login-text" role="alert">{error ? sayError(error, lang) : !invite ? (sq ? 'Kjo lidhje nuk është e vlefshme. Kërkoni një të re nga administratori.' : 'This link is not valid. Ask the administrator for a new one.')
          : invite.status === 'used' ? (sq ? 'Kjo ftesë është përdorur. Hyni me email-in dhe fjalëkalimin tuaj.' : 'This invitation has already been used. Sign in with your email and password.')
          : (sq ? 'Kjo ftesë ka skaduar. Kërkoni një të re nga administratori.' : 'This invitation has expired. Ask the administrator for a new one.')}</p>
        <a className="primary-btn" href="/login">{sq ? 'Shko te hyrja' : 'Go to sign in'}</a></>
      : <><h1>{sq ? `Mirë se vini, ${invite.name}` : `Welcome, ${invite.name}`}</h1>
        <p className="login-text">{invite.company} · {roleText(invite.role, lang)}<br />{invite.email}</p>
        {confirmEmail ? <p className="login-text" role="status">{sq ? 'Ju dërguam një email. Hapni lidhjen në të për të përfunduar regjistrimin.' : 'We sent you an email. Open the link in it to finish.'}</p>
          : other ? <><p className="login-text">{sq ? `Tani jeni i kyçur si ${other}. Dilni që të vazhdoni me këtë ftesë.` : `You are signed in as ${other}. Sign out to continue with this invitation.`}</p>
            <button type="button" className="primary-btn" onClick={() => void leave()}>{sq ? 'Dil' : 'Sign out'}</button></>
          : <>
            <input type="email" autoComplete="username" value={invite.email} readOnly hidden />
            <label>{sq ? `Zgjidhni një fjalëkalim (të paktën ${minPassword} shenja)` : `Choose a password (at least ${minPassword} characters)`}<input type="password" required autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
            {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
            <button type="submit" className="primary-btn" disabled={busy}>{busy ? (sq ? 'Duke krijuar llogarinë...' : 'Creating the account...') : (sq ? 'Krijo llogarinë' : 'Create account')}</button></>}</>}
  </AccountPage>;
}
