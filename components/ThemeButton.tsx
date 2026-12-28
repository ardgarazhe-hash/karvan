'use client';
import { Moon, Sun } from 'lucide-react';
import { useLang } from '@/lib/language';
import { useTheme, type Theme } from '@/lib/theme';

/** Changes between day and evening colours. */
export default function ThemeButton() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const { day, setTheme } = useTheme();
  const text = day ? (sq ? 'Pamja e natës' : 'Night view') : (sq ? 'Pamja e ditës' : 'Day view');
  return <button type="button" className="theme-button" title={text} aria-label={text} onClick={() => setTheme(day ? 'night' : 'day')}>{day ? <Moon size={20} /> : <Sun size={20} />}</button>;
}

export function ThemeSetting() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const { theme, setTheme } = useTheme();
  return <div className="module-card choice-setting"><h2>{sq ? 'Pamja' : 'Appearance'}</h2>
    <p>{sq ? 'Automatike: ditë nga ora 7:00 deri në 19:00, pastaj natë. Vlen vetëm për këtë kompjuter.' : 'Automatic: day from 7:00 to 19:00, then night. This applies to this computer only.'}</p>
    <label>{sq ? 'Ngjyrat' : 'Colours'} <select value={theme} onChange={e => setTheme(e.target.value as Theme)}>
      <option value="auto">{sq ? 'Automatike' : 'Automatic'}</option><option value="day">{sq ? 'Ditë' : 'Day'}</option><option value="night">{sq ? 'Natë' : 'Night'}</option></select></label></div>;
}
