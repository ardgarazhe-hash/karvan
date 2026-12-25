'use client';
import { useLang } from '@/lib/language';
import type { Lang } from '@/lib/i18n';

// Each language is listed under its own name, so it can be found from either one.
const languages: [Lang, string][] = [['sq', 'Shqip'], ['en', 'English']];

export default function LanguageSelect({ onChange }: { onChange?: () => void }) {
  const [lang, setLang] = useLang();
  return <select
    className="language-select"
    aria-label={lang === 'sq' ? 'Gjuha' : 'Language'}
    value={lang}
    onChange={e => { setLang(e.target.value as Lang); onChange?.(); }}
  >
    {languages.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
  </select>;
}
