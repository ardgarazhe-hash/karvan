'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang } from '@/lib/language';

type Fault = { id: string; page: string; message: string; detail: string | null; who: 'staff' | 'client' | 'visitor'; times: number; last_at: string };

/** Settings: faults of the app itself, reported by the pages where they happened. */
export default function AppErrors({ onChanged }: { onChanged?: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [faults, setFaults] = useState<Fault[] | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    const r = await supabase!.from('app_errors').select('id,page,message,detail,who,times,last_at').is('solved_at', null).order('last_at', { ascending: false }).order('id').limit(50);
    if (r.error) setError(r.error.message); else { setError(''); setFaults(r.data as Fault[]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const who = { staff: sq ? 'personeli' : 'staff', client: sq ? 'klienti' : 'client', visitor: sq ? 'vizitor me lidhje' : 'visitor with a link' };
  const copy = async () => {
    try { await navigator.clipboard.writeText(faults!.map(f => `${f.last_at} · ${f.page} · ${f.times}×\n${f.message}\n${f.detail || ''}`).join('\n\n')); setCopied(true); }
    catch { setError(sq ? 'Kopjimi nuk u lejua.' : 'Copying was not allowed.'); }
  };
  const solve = async () => { const r = await supabase!.rpc('solve_app_errors'); if (r.error) setError(r.error.message); else { await load(); onChanged?.(); } };

  return <div className="module-card app-errors"><h2>{sq ? 'Problemet e aplikacionit' : 'App problems'}</h2>
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    {faults && !faults.length && <p>{sq ? 'Asnjë problem i hapur. Nëse diçka prishet, shfaqet këtu dhe te njoftimet.' : 'No open problems. If something breaks, it appears here and in the notifications.'}</p>}
    {!!faults?.length && <><p>{sq ? 'Diçka në aplikacion nuk funksionoi. Kopjojeni tekstin dhe dërgojani personit që mirëmban aplikacionin.' : 'Something in the app did not work. Copy the text and send it to the person who maintains the app.'}</p>
      <ul>{faults.map(f => <li key={f.id}><b>{f.page}</b> <span>{dateText(new Date(f.last_at), lang, 'dateTime')} · {f.times}× · {who[f.who]}</span>
        <details><summary>{sq ? 'Hollësi teknike' : 'Technical details'}</summary><code>{f.message}{f.detail ? `\n${f.detail}` : ''}</code></details></li>)}</ul>
      <button className="secondary-btn" onClick={() => void copy()}>{copied ? (sq ? 'U kopjua' : 'Copied') : (sq ? 'Kopjo tekstin' : 'Copy the text')}</button>{' '}
      <button className="primary-btn" onClick={() => void solve()}>{sq ? 'U zgjidhën' : 'Mark as solved'}</button></>}
  </div>;
}
