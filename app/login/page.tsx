'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import LanguageSelect from '@/components/LanguageSelect';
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
    <main style={{
      minHeight: '100vh',
      display: 'grid',
      placeItems: 'center',
      background: '#101512',
      color: '#f3f0e8',
      padding: '24px',
      fontFamily: 'Arial, sans-serif'
    }}>
      <form onSubmit={handleLogin} style={{
        width: '100%',
        maxWidth: '400px',
        padding: '36px',
        background: '#1b241f',
        border: '1px solid #39473d',
        borderRadius: '12px'
      }}>
        <div style={{ float: 'right' }}><LanguageSelect /></div>
        <div style={{
          color: '#c19a58',
          fontSize: '30px',
          fontWeight: 800,
          letterSpacing: '4px'
        }}>KARVAN</div>

        <p style={{ color: '#a9b2aa', marginBottom: '30px' }}>
          {sq ? 'KONTROLLI I FLOTËS · HYRJA E ADMINISTRATORIT' : 'FLEET CONTROL · ADMIN ACCESS'}
        </p>

        <h2>{sq ? 'Hyrja e administratorit' : 'Administrator login'}</h2>

        <label style={{ display: 'block', marginTop: '22px' }}>
          Email
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={e => setEmail(e.target.value)}
            style={inputStyle}
          />
        </label>

        <label style={{ display: 'block', marginTop: '18px' }}>
          {sq ? 'Fjalëkalimi' : 'Password'}
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            style={inputStyle}
          />
        </label>

        {error && (
          <p style={{ color: '#ff8585', marginTop: '18px' }}>
            {sayError(error, lang)}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          style={{
            width: '100%',
            marginTop: '26px',
            padding: '14px',
            background: '#b18b50',
            color: '#101512',
            border: 0,
            borderRadius: '6px',
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          {loading ? (sq ? 'Duke hyrë...' : 'Signing in...') : (sq ? 'Hyr' : 'Sign in')}
        </button>

        <p style={{
          color: '#849087',
          fontSize: '12px',
          marginTop: '28px',
          textAlign: 'center'
        }}>
          {sq ? 'Vetëm për personelin e autorizuar të KARVAN' : 'Authorized KARVAN personnel only'}
        </p>
      </form>
    </main>
  );
}

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  boxSizing: 'border-box',
  marginTop: '8px',
  padding: '12px',
  background: '#101512',
  color: '#ffffff',
  border: '1px solid #465449',
  borderRadius: '5px'
};