'use client';
import type { FormEvent, ReactNode } from 'react';
import LanguageSelect from './LanguageSelect';
import Logo from './Logo';
import { useLang } from '@/lib/language';

export const minPassword = 8;

/** The page around the login, new password and invitation forms. */
export default function AccountPage({ onSubmit, children }: { onSubmit?: () => void; children: ReactNode }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  return <main className="login">
    <div className="login-photo"><p>{sq ? 'Lëvizja nuk ndalet.' : 'Movement never stops.'}</p></div>
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.(); }}>
      <LanguageSelect />
      <div className="login-brand"><Logo size={56} /><div><div className="wordmark">KARVAN</div>
        <small>{sq ? 'KONTROLLI I FLOTËS' : 'FLEET CONTROL'}</small></div></div>
      {children}
    </form>
  </main>;
}
