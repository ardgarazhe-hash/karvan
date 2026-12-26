'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';

export type DriverReport = { id: string; driver_name: string; phone: string | null; description: string; can_drive: boolean; odometer: number | null;
  inspection_id: string | null; handled_at: string | null; handled_note: string | null; created_at: string };

/** What drivers wrote after scanning the code on the vehicle. */
export function ReportList({ rows, children }: { rows: DriverReport[]; children?: (row: DriverReport) => React.ReactNode }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  return <ul className="driver-report-list">{rows.map(r => <li key={r.id} className={r.handled_at ? 'handled' : ''}>
    <p>{r.description}</p>
    <small>{r.driver_name}{r.phone && <> · <a href={`tel:${r.phone.replace(/[^+\d]/g, '')}`}>{r.phone}</a></>} · {dateText(new Date(r.created_at), lang, 'dateTime')}{r.odometer != null && ` · ${Number(r.odometer).toLocaleString(numberLocale(lang))} km`}</small>
    {!r.can_drive && <span className="status attention">{sq ? 'Nuk është i sigurt për udhëtim' : 'Not safe to drive'}</span>}
    {r.handled_at && <small>{sq ? 'U trajtua' : 'Handled'} {dateText(new Date(r.handled_at), lang)}{r.handled_note && ` · ${r.handled_note}`}</small>}
    {children?.(r)}</li>)}</ul>;
}

/** Reports on the vehicle card: the admin sends one to a technician or marks it as handled. */
export default function DriverReports({ vehicleId, onChanged }: { vehicleId: string; onChanged: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [rows, setRows] = useState<DriverReport[]>([]);
  const [techs, setTechs] = useState<{ id: string; full_name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [r, t] = await Promise.all([
      supabase!.from('driver_reports').select('*').eq('vehicle_id', vehicleId).order('created_at', { ascending: false }).limit(50),
      supabase!.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true).order('full_name'),
    ]);
    if (r.error || t.error) return setMsg((r.error || t.error)!.message);
    setRows(r.data as DriverReport[]); setTechs(t.data || []);
  }, [vehicleId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (name: string, args: object, done: string) => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc(name, args);
    setBusy(false); setMsg(error ? error.message : done);
    if (!error) { await load(); onChanged(); }
  };
  const open = rows.filter(r => !r.handled_at), old = rows.filter(r => r.handled_at);

  return <section className="panel driver-reports"><h2>{sq ? 'Raportet e shoferëve' : 'Driver reports'} <span className="count">{open.length}</span></h2>
    {msg && <p role="status" className="notice">{sayError(msg, lang)}</p>}
    {open.length ? <ReportList rows={open}>{r => r.inspection_id ? <span className="status waiting">{sq ? 'Në inspektim' : 'In inspection'}</span>
      : <div className="report-actions">
        <select aria-label={sq ? 'Dërgo te tekniku' : 'Send to a technician'} disabled={busy} value="" onChange={e => { if (e.target.value) void run('inspect_driver_report', { p_report: r.id, p_technician: e.target.value }, sq ? 'Inspektimi u krijua.' : 'Inspection created.'); }}>
          <option value="">{sq ? 'Krijo inspektim për…' : 'Create an inspection for…'}</option>{techs.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => { const note = window.prompt(sq ? 'Si u zgjidh? (opsionale)' : 'How was it settled? (optional)'); if (note !== null) void run('settle_driver_report', { p_report: r.id, p_note: note }, sq ? 'Raporti u mbyll.' : 'Report closed.'); }}>{sq ? 'Shëno si të trajtuar' : 'Mark as handled'}</button></div>}</ReportList>
      : <p className="muted">{sq ? 'Asnjë raport i hapur. Shoferët raportojnë duke skanuar kodin e automjetit, pa llogari.' : 'No open reports. Drivers report by scanning the code on the vehicle, without an account.'}</p>}
    {old.length > 0 && <details><summary>{sq ? 'Raportet e mëparshme' : 'Earlier reports'} ({old.length})</summary><ReportList rows={old} /></details>}
  </section>;
}
