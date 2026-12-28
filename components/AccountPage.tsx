'use client';
import type { FormEvent, ReactNode } from 'react';
import LanguageSelect from './LanguageSelect';
import ThemeButton from './ThemeButton';
import Logo from './Logo';
import Besa from './Besa';
import { useLang } from '@/lib/language';

export const minPassword = 8;

/** The van of the KARVAN brand photo. The wheels are cut out of it, so they can turn. */
const Van = ({ place = '' }: { place?: string }) => <div className={`login-van ${place}`}>
  <img className="body" src="/scene/van.webp" alt="" />
  <span className="wheel" style={{ position: 'absolute' }}><img src="/scene/wheel-a.webp" alt="" /></span><span className="wheel rear" style={{ position: 'absolute' }}><img src="/scene/wheel-b.webp" alt="" /></span></div>;

/** The page around the login, new password and invitation forms: the KARVAN vans on the road. */
export default function AccountPage({ onSubmit, children }: { onSubmit?: () => void; children: ReactNode }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  return <main className="login">
    <div className="login-scene" aria-hidden="true">
      <div className="login-hills" /><div className="login-rail" /><div className="login-road" />
      <Van place="ahead" /><Van place="behind" /><Van />
      <p className="login-slogan">{sq ? <>Lëvizja<br />nuk ndalet.</> : <>Movement<br />never stops.</>}</p>
    </div>
    <Besa className="on-scene" />
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.(); }}>
      <div className="login-tools"><LanguageSelect /><ThemeButton /></div>
      <div className="login-brand"><Logo size={48} /><div><div className="wordmark">KARVAN</div>
        <small>{sq ? 'KONTROLLI I FLOTËS' : 'FLEET CONTROL'}</small></div></div>
      {children}
    </form>
  </main>;
}
