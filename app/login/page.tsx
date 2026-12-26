'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import LanguageSelect from '@/components/LanguageSelect';
import Logo from '@/components/Logo';
import { sayError, useLang } from '@/lib/language';

export default function LoginPage() {
  const router = useRouter();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!supabase) {
      setError('Supabase configuration is missing.');
      return;
    }

    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    setLoading(false);

    if (error) {
      setError('Login failed. Check your email and password.');
      return;
    }

    const next = new URLSearchParams(window.location.search).get('next') || '';
    router.replace(/^\/vehicle\/[A-Za-z0-9-]+$/.test(next) ? next : '/');
    router.refresh();
  }

  return (
    <main className="login">
      <div className="login-photo"><p>{sq ? 'Lëvizja nuk ndalet.' : 'Movement never stops.'}</p></div>
      <form onSubmit={handleLogin}>
        <LanguageSelect />
        <div className="login-brand"><Logo size={56} /><div><div className="wordmark">KARVAN</div>
          <small>{sq ? 'KONTROLLI I FLOTËS' : 'FLEET CONTROL'}</small></div></div>
        <h1>{sq ? 'Hyni në llogari' : 'Sign in to your account'}</h1>
        <label>Email
          <input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>{sq ? 'Fjalëkalimi' : 'Password'}
          <input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
        {error && <p role="alert" style={{ color: '#ff9b8f', margin: 0 }}>{sayError(error, lang)}</p>}
        <button type="submit" className="primary-btn" disabled={loading}>{loading ? (sq ? 'Duke hyrë...' : 'Signing in...') : (sq ? 'Hyr' : 'Sign in')}</button>
        <p className="login-note">{sq ? 'Vetëm për personelin e autorizuar të KARVAN' : 'Authorized KARVAN personnel only'}</p>
      </form>
    </main>
  );
}
