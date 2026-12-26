'use client';
import { useCallback, useEffect, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, say, sayError, statusText, useLang } from '@/lib/language';
import type { Target } from '@/lib/tasks';
import CodeScanner from './CodeScanner';
import { StageBadge } from './VehicleStage';
import { ReportList, type DriverReport } from './DriverReports';

type File = { id: string; plate: string; make: string; model: string; year: number | null; engine: string | null; vin: string | null; odometer: number; stage: string | undefined; status: string;
  reports: DriverReport[]; codes: { id: string; code: string; description: string | null; module: string | null }[];
  services: { id: string; title: string; date: string; odometer: number | null }[]; inspection: { id: string; scanned: boolean } | null; orders: { id: string; number: string; status: string }[] };

/** The vehicle's id inside the link of a KARVAN label. */
export const vehicleIdIn = (code: string) => code.toLowerCase().match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/)?.[0] || '';

/** For technicians: scan a vehicle and see its file. The same scan opens the inspection assigned to them. */
export default function VehicleFile({ vehicleId, onVehicle, onOpen }: { vehicleId: string; onVehicle: (id: string) => void; onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [file, setFile] = useState<File | null>(null);
  const [scan, setScan] = useState(!vehicleId);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setFile(null); setMsg('');
    if (!vehicleId) return;
    const { data, error } = await supabase!.rpc('vehicle_file', { p_vehicle: vehicleId });
    if (error || !data) return setMsg(error?.message || 'Vehicle not found.');
    const next = data as File;
    if (next.inspection && !next.inspection.scanned) {
      const r = await supabase!.rpc('confirm_vehicle_scan', { p_inspection: next.inspection.id, p_code: vehicleId });
      if (r.error) setMsg(r.error.message);
    }
    setFile(next);
  }, [vehicleId]);
  useEffect(() => { void load(); }, [load]);

  const found = (code: string) => {
    setScan(false);
    const id = vehicleIdIn(code);
    if (!id) return setMsg('This is not a KARVAN vehicle code.');
    if (id === vehicleId) void load(); else onVehicle(id);
  };

  return <div className="inspections vehicle-file">
    <div className="page-heading"><div><h1>{file ? file.plate : sq ? 'Skano automjetin' : 'Scan a vehicle'}</h1>
      <p>{file ? `${file.make} ${file.model}` : sq ? 'Skanoni kodin KARVAN në automjet për të hapur kartelën e tij.' : 'Scan the KARVAN code on the vehicle to open its file.'}</p></div>
      <button type="button" className={`${file ? 'secondary-btn' : 'primary-btn'} scan-again`} onClick={() => setScan(true)}><ScanLine size={20} />{sq ? 'Skano' : 'Scan'}</button></div>
    {msg && <p role="alert" className="notice">{sayError(msg, lang)}</p>}
    {!file && !msg && vehicleId && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {file && <>
      {(file.inspection || file.orders.length > 0) && <div className="file-work">
        {file.inspection && <button type="button" className="primary-btn" onClick={() => onOpen({ kind: 'inspection', id: file.inspection!.id })}>{sq ? 'Hap inspektimin' : 'Open the inspection'}</button>}
        {file.orders.map(o => <button type="button" className="secondary-btn" key={o.id} onClick={() => onOpen({ kind: 'order', id: o.id })}>{o.number} · {statusText(o.status, lang)}</button>)}</div>}
      <div className="file-grid">
        <section className="panel driver-reports"><h2>{sq ? 'Raportet e shoferëve' : 'Driver reports'} <span className="count">{file.reports.filter(r => !r.handled_at).length}</span></h2>
          {file.reports.length ? <ReportList rows={file.reports} /> : <p className="muted">{sq ? 'Asnjë raport.' : 'No reports.'}</p>}</section>
        <section className="panel"><h2>{sq ? 'Automjeti' : 'Vehicle'}</h2><StageBadge vehicle={file} />
          <ul className="line-list"><li><b>{sq ? 'Kilometrazhi' : 'Mileage'}</b><span>{Number(file.odometer).toLocaleString(numberLocale(lang))} km</span></li><li><b>VIN</b><span>{file.vin || '—'}</span></li>
            <li><b>{sq ? 'Viti' : 'Year'}</b><span>{file.year || '—'}</span></li><li><b>{sq ? 'Motori' : 'Engine'}</b><span>{file.engine || '—'}</span></li></ul></section>
        <section className="panel"><h2>{sq ? 'Kodet aktive' : 'Active codes'} <span className="count">{file.codes.length}</span></h2>
          {file.codes.length ? <ul className="line-list">{file.codes.map(c => <li key={c.id}><b>{c.code}</b><span>{c.description}{c.module && ` (${c.module})`}</span></li>)}</ul> : <p className="muted">{sq ? 'Asnjë kod.' : 'No codes.'}</p>}</section>
        <section className="panel"><h2>{sq ? 'Shërbimet e mëparshme' : 'Previous services'}</h2>
          {file.services.length ? <ul className="line-list">{file.services.map(s => <li key={s.id}><b>{dateText(new Date(s.date), lang)}</b><span>{say(s.title, lang)}{s.odometer != null && ` · ${Number(s.odometer).toLocaleString(numberLocale(lang))} km`}</span></li>)}</ul> : <p className="muted">{sq ? 'Asnjë shërbim.' : 'No services.'}</p>}</section>
      </div></>}
    {scan && <CodeScanner onClose={() => setScan(false)} onCode={found} />}
  </div>;
}
