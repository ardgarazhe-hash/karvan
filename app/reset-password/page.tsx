'use client';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import AccountPage, { minPassword } from '@/components/AccountPage';
import { sayError, useLang } from '@/lib/language';

/** Opened from the email of a forgotten password, or by a signed-in person who wants a new one. */
export default function ResetPassword() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const token = useRef('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!supabase) { setError('Supabase configuration is missing.'); return setReady(false); }
    // A link with a token works in every browser. It is used only on saving, so opening the email does not use it up.
    token.current = new URLSearchParams(window.location.search).get('token_hash') || '';
    if (token.current) { window.history.replaceState({}, '', window.location.pathname); return setReady(true); }
    // Otherwise Supabase reads the code in the address itself, before it answers.
    void supabase.auth.getSession().then(({ data }) => setReady(!!data.session));
  }, []);

  const save = async () => {
    setError('');
    if (password.length < minPassword) return setError('Use at least 8 characters.');
    if (password !== again) return setError('The passwords are not the same.');
    setBusy(true);
    if (token.current) {
      const r = await supabase!.auth.verifyOtp({ type: 'recovery', token_hash: token.current });
      if (r.error) { setBusy(false); if (r.error.status && r.error.status < 500 && r.error.status !== 429) return setReady(false); return setError(r.error.message); }
      token.current = '';
    }
    const { error } = await supabase!.auth.updateUser({ password });
    if (error) { setBusy(false); return setError(error.message); }
    await supabase!.auth.signOut({ scope: 'others' }); // someone who knew the old password is signed out
    setBusy(false); setDone(true);
  };

  return <AccountPage onSubmit={() => void save()}>
    <h1>{sq ? 'Fjalëkalimi i ri' : 'New password'}</h1>
    {ready === null ? <p className="login-text">{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : done ? <><p className="login-text" role="status">{sq ? 'Fjalëkalimi u ndryshua. Pajisjet e tjera u nxorën nga llogaria.' : 'Your password was changed. Other devices were signed out.'}</p>
        <a className="primary-btn" href="/">{sq ? 'Vazhdo' : 'Continue'}</a></>
      : !ready ? <><p className="login-text" role="alert">{error ? sayError(error, lang) : sq ? 'Kjo lidhje ka skaduar ose është përdorur. Kërkoni një të re dhe hapeni në të njëjtin shfletues.' : 'This link has expired or has already been used. Ask for a new one and open it in the same browser.'}</p>
        <a className="primary-btn" href="/login">{sq ? 'Kthehu te hyrja' : 'Back to sign in'}</a></>
      : <>
        <label>{sq ? `Fjalëkalimi i ri (të paktën ${minPassword} shenja)` : `New password (at least ${minPassword} characters)`}<input type="password" required autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
        <label>{sq ? 'Përsëriteni fjalëkalimin' : 'Repeat the password'}<input type="password" required autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} /></label>
        {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
        <button type="submit" className="primary-btn" disabled={busy}>{busy ? (sq ? 'Duke ruajtur...' : 'Saving...') : (sq ? 'Ruaj fjalëkalimin' : 'Save password')}</button></>}
  </AccountPage>;
}
