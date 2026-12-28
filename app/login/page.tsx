'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import AccountPage from '@/components/AccountPage';
import { sayError, useLang } from '@/lib/language';

export default function LoginPage() {
  const router = useRouter();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleLogin() {
    setError('');
    if (!supabase) return setError('Supabase configuration is missing.');
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) return setError('Login failed. Check your email and password.');

    const next = new URLSearchParams(window.location.search).get('next') || '';
    router.replace(/^\/vehicle\/[A-Za-z0-9-]+$/.test(next) ? next : '/');
    router.refresh();
  }

  async function sendReset() {
    setError('');
    if (!supabase) return setError('Supabase configuration is missing.');
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
    setLoading(false);
    if (error) return setError(error.message);
    setSent(true);
  }

  const change = (on: boolean) => { setForgot(on); setSent(false); setError(''); };

  return (
    <AccountPage onSubmit={() => void (forgot ? sendReset() : handleLogin())}>
      <h1>{forgot ? (sq ? 'Keni harruar fjalëkalimin?' : 'Forgot your password?') : (sq ? 'Hyni në llogari' : 'Sign in to your account')}</h1>
      {sent ? <p className="login-text" role="status">{sq ? `Nëse ${email} ka llogari, do të merrni një email me lidhjen për fjalëkalimin e ri. Shikoni edhe te mesazhet e padëshiruara.` : `If ${email} has an account, you will get an email with a link to set a new password. Check your spam folder too.`}</p> : <>
        {forgot && <p className="login-text">{sq ? 'Shkruani email-in tuaj dhe do t’ju dërgojmë një lidhje për fjalëkalimin e ri.' : 'Enter your email and we will send you a link to set a new password.'}</p>}
        <label>Email
          <input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
        {!forgot && <label>{sq ? 'Fjalëkalimi' : 'Password'}
          <input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>}
        {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
        <button type="submit" className="primary-btn" disabled={loading}>{forgot ? (loading ? (sq ? 'Duke dërguar...' : 'Sending...') : (sq ? 'Dërgo lidhjen' : 'Send the link'))
          : loading ? (sq ? 'Duke hyrë...' : 'Signing in...') : (sq ? 'Hyr' : 'Sign in')}</button></>}
      <button type="button" className="text-btn login-switch" onClick={() => change(!forgot)}>{forgot ? (sq ? 'Kthehu te hyrja' : 'Back to sign in') : (sq ? 'Keni harruar fjalëkalimin?' : 'Forgot your password?')}</button>
      <p className="login-note">{sq ? 'Për personelin dhe klientët e ftuar të KARVAN' : 'For KARVAN staff and invited clients'}</p>
    </AccountPage>
  );
}
