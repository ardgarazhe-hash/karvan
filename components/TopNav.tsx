'use client';
import { useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { ChevronDown, LogOut } from 'lucide-react';
import Logo from '@/components/Logo';
import LanguageSelect from '@/components/LanguageSelect';
import ThemeButton from '@/components/ThemeButton';
import { roleText, useLang } from '@/lib/language';
import { supabase } from '@/lib/supabase';

type Item = { key: string; icon: ComponentType<{ size?: number }> };
type Group = { label: string; items: readonly Item[] };
type Props = {
  groups: readonly Group[]; section: string; name: string; role: string;
  title: (key: string) => string; onGo: (key: string) => void; onLanguage: () => void; children: ReactNode;
};

/** The main menu: a bar across the top, and on phones a bar at the bottom of the screen. */
export default function TopNav({ groups, section, name, role, title, onGo, onLanguage, children }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [open, setOpen] = useState('');
  const groupName = (label: string) => label === 'fleet' ? (sq ? 'Flota' : 'Fleet') : label === 'service' ? (sq ? 'Servisi' : 'Workshop') : label === 'clients' ? (sq ? 'Klientët' : 'Clients') : (sq ? 'Menaxhimi' : 'Management');
  const toggle = (label: string) => setOpen(open === label ? '' : label);
  const go = (key: string) => { setOpen(''); onGo(key); };

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(''); };
    const outside = (e: PointerEvent) => { if (!(e.target as Element).closest('.nav-group, .user-menu')) setOpen(''); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside); };
  }, [open]);

  const item = ({ key, icon: Icon }: Item) => <button type="button" key={key} className={`nav-item ${section === key ? 'selected' : ''}`}
    aria-current={section === key ? 'page' : undefined} onClick={() => go(key)}><Icon size={19} /><span>{title(key)}</span></button>;

  return <header className="topbar">
    <button type="button" className="brand" onClick={() => go(groups[0].items[0].key)} aria-label={`KARVAN: ${title(groups[0].items[0].key)}`}>
      <Logo size={30} /><span className="wordmark">KARVAN</span></button>
    <nav className="main-nav" aria-label={sq ? 'Menuja kryesore' : 'Main menu'}>{groups.map(group => {
      if (group.items.length === 1) return <div className="nav-group" key={group.label}>{item(group.items[0])}</div>;
      const Icon = group.items[0].icon;
      const here = group.items.some(i => i.key === section);
      return <div className="nav-group" key={group.label}>
        <button type="button" className={`nav-toggle ${here ? 'selected' : ''}`} aria-expanded={open === group.label} onClick={() => toggle(group.label)}>
          <Icon size={19} /><span>{groupName(group.label)}</span><ChevronDown size={15} className="nav-arrow" /></button>
        {open === group.label && <div className="nav-menu">{group.items.map(item)}</div>}
      </div>;
    })}</nav>
    <div className="top-actions">
      <LanguageSelect onChange={onLanguage} />
      <ThemeButton />
      {children}
      <div className="user-menu">
        <button type="button" className="avatar" aria-label={sq ? 'Llogaria' : 'Account'} aria-expanded={open === 'user'} onClick={() => toggle('user')}>{(name || 'KA').slice(0, 2).toUpperCase()}</button>
        {open === 'user' && <div className="nav-menu"><p><b>{name || (sq ? 'Përdorues KARVAN' : 'KARVAN User')}</b><small>{roleText(role, lang)}</small></p>
          <button type="button" className="nav-item" onClick={async () => { if (supabase) await supabase.auth.signOut(); window.location.assign('/login'); }}><LogOut size={19} /><span>{sq ? 'Dil' : 'Sign out'}</span></button></div>}
      </div>
    </div>
  </header>;
}
