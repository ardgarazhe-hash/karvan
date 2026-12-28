'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { makeZip } from '@/lib/zip';
import { localDate } from '@/lib/tasks';
import { dateText, sayError, useLang } from '@/lib/language';

const KEY = 'karvan-last-copy';
const PART = 1.5e9; // more photos than this go into a second file
const read = `KARVAN Fleet Control

data.json   Të gjitha regjistrimet / All records
files/      Fotot dhe raportet PDF / Photos and PDF reports
missing.txt Skedarët që nuk u shkarkuan, nëse ka / Files that could not be downloaded, if any

Kopja përmban të dhëna personale. Ruajeni në vend të sigurt.
This copy contains personal data. Keep it in a safe place.

Restore: node scripts/restore.mjs (see CLAUDE.md)
`;

/** Settings: a complete copy of the records, photos and PDFs, as a ZIP file. */
export default function Backup() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [last, setLast] = useState('');
  const [progress, setProgress] = useState<[done: number, all: number] | null>(null);
  const [result, setResult] = useState<{ files: number; missing: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { try { setLast(localStorage.getItem(KEY) || ''); } catch { /* not remembered */ } }, []);

  const download = async () => {
    setError(''); setResult(null); setProgress([0, 0]);
    try {
      const { data, error } = await supabase!.rpc('backup_data');
      if (error) throw error;
      const rows = data.tables as Record<string, { storage_path?: string }[]>;
      const paths = [...new Set([...(rows.attachments || []), ...(rows.vehicle_documents || [])].map(x => x.storage_path).filter((x): x is string => !!x))];
      const missing: string[] = [];
      let zip = makeZip(), part = 1, done = 0;
      const save = (more: boolean) => {
        const a = document.createElement('a'), url = URL.createObjectURL(zip.finish());
        a.href = url; a.download = `karvan-${localDate()}${part > 1 || more ? `-${part}` : ''}.zip`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      };
      await zip.add('README.txt', new Blob([read]));
      await zip.add('data.json', new Blob([JSON.stringify(data)]));
      for (let i = 0; i < paths.length; i += 4) {
        setProgress([done, paths.length]);
        const group = paths.slice(i, i + 4);
        const files = await Promise.all(group.map(async path => {
          for (let turn = 0; turn < 3; turn++) { const r = await supabase!.storage.from('inspection-reports').download(path); if (r.data) return r.data; }
          return null;
        }));
        for (const [n, file] of files.entries()) {
          if (!file) { missing.push(group[n]); continue; }
          if (zip.size + file.size > PART) { save(true); part++; zip = makeZip(); }
          await zip.add(`files/${group[n]}`, file);
        }
        done += group.length;
      }
      if (missing.length) await zip.add('missing.txt', new Blob([missing.join('\n')]));
      save(false);
      const now = new Date().toISOString();
      try { localStorage.setItem(KEY, now); } catch { /* not remembered */ }
      setLast(now); setResult({ files: paths.length - missing.length, missing: missing.length });
    } catch (e) { setError((e as { message?: string }).message || String(e)); }
    setProgress(null);
  };

  return <div className="module-card"><h2>{sq ? 'Kopja e të dhënave' : 'Copy of your data'}</h2>
    <p>{sq ? 'Shkarkon të gjitha regjistrimet, fotot dhe raportet PDF në një skedar ZIP. Bëjeni çdo javë dhe ruajeni jashtë këtij kompjuteri.' : 'Downloads all records, photos and PDF reports in one ZIP file. Do this every week, and keep it somewhere other than this computer.'}</p>
    <p>{sq ? 'Kopja përmban të dhëna të klientëve: mos ia dërgoni askujt. Fjalëkalimet nuk përfshihen.' : 'The copy contains client data: do not send it to anyone. Passwords are not included.'}</p>
    <button className="primary-btn" disabled={!!progress} onClick={() => void download()}>{!progress ? (sq ? 'Shkarko kopjen e plotë' : 'Download full copy')
      : progress[1] ? (sq ? `Skedarët: ${progress[0]} nga ${progress[1]}` : `Files: ${progress[0]} of ${progress[1]}`) : (sq ? 'Duke u përgatitur…' : 'Preparing…')}</button>
    {result && <p role="status">{sq ? `Kopja u shkarkua. Foto dhe PDF: ${result.files}.` : `The copy was downloaded. Photos and PDFs: ${result.files}.`}</p>}
    {!!result?.missing && <p role="alert" className="form-error">{sq ? `Skedarë që nuk u gjetën: ${result.missing}. Lista është te missing.txt në kopje.` : `Files that were not found: ${result.missing}. They are listed in missing.txt in the copy.`}</p>}
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    <p className="setting-note">{last ? `${sq ? 'Kopja e fundit në këtë kompjuter' : 'Last copy on this computer'}: ${dateText(new Date(last), lang, 'dateTime')}` : (sq ? 'Nuk është bërë ende kopje në këtë kompjuter.' : 'No copy has been made on this computer yet.')}</p>
  </div>;
}
