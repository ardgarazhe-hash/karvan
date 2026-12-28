'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRecords } from '@/lib/db';
import MaintenancePlans from './MaintenancePlans';
import Staff from './Staff';
import { ScreensaverSetting } from './Screensaver';
import { ThemeSetting } from './ThemeButton';
import type { Target } from '@/lib/tasks';
import type { Lang } from '@/lib/i18n';
import { say, sayError } from '@/lib/language';

export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => { try { const s = localStorage.getItem(key); if (s) setValue(JSON.parse(s)); } catch {} setReady(true); }, [key]);
  useEffect(() => { if (ready) try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }, [key, value, ready]);
  return [value, setValue] as const;
}

type Field = [key: string, en: string, sq: string, type?: 'number' | 'date' | 'vehicle' | string[][]];
type Row = Record<string, string>;
const status = [['open','Open','Hapur'],['progress','In progress','Në proces'],['done','Completed','Përfunduar']];
const vehicle: Field = ['vehicle','Vehicle','Automjeti','vehicle'];

const modules: Record<string, Field[]> = {
  maintenance: [vehicle,['title','Service','Shërbimi'],['description','Description','Përshkrimi'],['date','Date done','Data e kryerjes','date'],['km','Mileage','Kilometrazhi','number'],['next','Next due','Afati i radhës','date'],['cost','Labour cost (EUR)','Kosto e punës (EUR)','number'],['partsCost','Parts cost (EUR)','Kosto e pjesëve (EUR)','number']],
  workOrders: [vehicle,['title','Job','Puna'],['tech','Technician','Tekniku'],['date','Opened','Hapur më','date'],['status','Status','Statusi',status],['cost','Cost (EUR)','Kosto (EUR)','number']],
  diagnostics: [vehicle,['code','Fault code','Kodi i defektit'],['title','Description','Përshkrimi'],['date','Date','Data','date'],['status','Status','Statusi',status]],
  parts: [['title','Expense','Shpenzimi'],vehicle,['supplier','Supplier','Furnitori'],['date','Date','Data','date'],['qty','Quantity','Sasia','number'],['cost','Total cost (EUR)','Kosto totale (EUR)','number']],
};

export default function Module({ section, lang, vehicles, initialTab = 'history', target, onTargetDone, onChanged, onOpen }: { section: string; lang: Lang; vehicles: { id: string | number; plate: string }[]; initialTab?: 'history' | 'plans'; target?: Target | null; onTargetDone?: () => void; onChanged?: () => void; onOpen?: (target: Target) => void }) {
  const sq = lang === 'sq';
  const fields = modules[section];
  const { data, save: saveRow, remove, error } = useRecords(vehicles);
  const [draft, setDraft] = useState<Row | null>(null);
  const [query, setQuery] = useState('');
  const [maintenanceTab, setMaintenanceTab] = useState<'history' | 'plans'>(initialTab);

  if (section === 'settings') return <><ThemeSetting /><ScreensaverSetting /><div className="module-card"><h2>{sq ? 'Të dhënat' : 'Your data'}</h2>
    <p>{sq ? 'Regjistrimet ruhen në databazë. Këtu mund të shkarkoni një kopje.' : 'Records are saved in your database. You can download a copy here.'}</p>
    <button className="primary-btn" onClick={() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ vehicles, records: data }, null, 2)], { type: 'application/json' }));
      a.download = 'karvan-backup.json'; a.click();
    }}>{sq ? 'Shkarko kopjen' : 'Download backup'}</button>
    {supabase && <button className="secondary-btn" style={{ marginLeft: 10 }} onClick={async () => { await supabase!.auth.signOut(); location.href = '/login'; }}>{sq ? 'Dil' : 'Sign out'}</button>}
    <p><a className="text-btn" href="/reset-password">{sq ? 'Ndrysho fjalëkalimin tim' : 'Change my password'}</a></p></div>
    {supabase && <Staff />}</>;

  if (section === 'reports') {
    const sum = (plate: string, m: string) => (data[m] || []).filter(r => r.vehicle === plate && !r.order // a job in the service history is counted under work orders
      && (m !== 'workOrders' || r.status === 'done')) // quotes, open jobs and cancelled jobs are not costs
      .reduce((n, r) => n + (Number(r.cost) || 0) + (Number(r.partsCost) || 0), 0);
    const cols = ['maintenance','workOrders','parts'];
    return <div className="panel table-panel"><div className="panel-head"><div><h2>{sq ? 'Kosto për automjet (EUR)' : 'Cost per vehicle (EUR)'}</h2><p>{sq ? 'Llogariten vetëm urdhrat e punës të përfunduar.' : 'Only completed work orders are counted.'}</p></div></div>{error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}<div className="table-wrap"><table>
      <thead><tr>{(sq ? ['Targa','Mirëmbajtja','Urdhra pune','Shpenzime','Totali'] : ['Plate','Maintenance','Work orders','Expenses','Total']).map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{vehicles.map((v, i) => { const c = cols.map(m => sum(v.plate, m)); return <tr key={i}><td>{v.plate}</td>{c.map((n, j) => <td key={j}>{n.toFixed(2)}</td>)}<td><b>{c.reduce((a, b) => a + b, 0).toFixed(2)}</b></td></tr>; })}</tbody>
    </table></div></div>;
  }

  if (section === 'maintenance' && maintenanceTab === 'plans') return <><div className="list-toolbar"><button className="secondary-btn" onClick={() => setMaintenanceTab('history')}>{sq ? 'Historiku i serviseve' : 'Service history'}</button><button className="primary-btn" onClick={() => setMaintenanceTab('plans')}>{sq ? 'Planet preventive' : 'Preventive plans'}</button></div><MaintenancePlans vehicles={vehicles} lang={lang} target={target} onTargetDone={onTargetDone} onChanged={onChanged} onOpen={onOpen} /></>;

  if (!fields) return null;
  const rows = data[section] || [];
  const show = (r: Row, [k, , , type]: Field) => Array.isArray(type) ? type.find(o => o[0] === r[k])?.[sq ? 2 : 1] : say(r[k], lang) || '-';
  const shown = rows.filter(r => Object.values(r).join(' ').toLowerCase().includes(query.toLowerCase()));
  const save = async () => { if (draft && await saveRow(section, draft)) setDraft(null); };
  const blank = () => Object.fromEntries(fields.map(([k, , , type]) => [k, Array.isArray(type) ? type[0][0] : '']));

  return <>
    {section === 'maintenance' && <div className="list-toolbar">
      <button className="primary-btn" onClick={() => setMaintenanceTab('history')}>{sq ? 'Historiku i serviseve' : 'Service history'}</button>
      <button className="secondary-btn" onClick={() => setMaintenanceTab('plans')}>{sq ? 'Planet preventive' : 'Preventive plans'}</button>
    </div>}
    {error && <p style={{ color: 'var(--danger)', margin: '0 0 12px' }}>{sayError(error, lang)}</p>}
    <div className="panel table-panel">
      <div className="list-toolbar"><div className="searchbox"><input value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko…' : 'Search…'} /></div>
        <button className="primary-btn" onClick={() => setDraft(blank())}>{sq ? 'Shto' : 'Add'}</button></div>
      <div className="table-wrap"><table><thead><tr>{fields.map(f => <th key={f[0]}>{sq ? f[2] : f[1]}</th>)}<th />{section === "maintenance" && <th>{sq ? "Totali (EUR)" : "Total (EUR)"}</th>}</tr></thead>
        <tbody>{shown.length ? shown.map(r => <tr key={r.id}>{fields.map(f => <td key={f[0]}>{show(r, f)}</td>)}<td>
          <button className="text-btn" onClick={() => setDraft(r)}>{sq ? 'Ndrysho' : 'Edit'}</button>
          <button className="text-btn" onClick={() => confirm(sq ? 'Ta fshij?' : 'Delete this record?') && remove(section, r.id)}>{sq ? 'Fshi' : 'Delete'}</button>
        </td>{section === "maintenance" && <td><b>{((Number(r.cost) || 0) + (Number(r.partsCost) || 0)).toFixed(2)}</b></td>}</tr>) : <tr><td className="empty" colSpan={fields.length + 1}>{sq ? 'Asnjë regjistrim. Shtypni Shto.' : 'No records. Press Add.'}</td></tr>}</tbody></table></div>
    </div>
    {draft && <div className="modal-backdrop"><div className="modal"><div className="form-grid">
      {fields.map(([k, en, al, type]) => { const set = (v: string) => setDraft({ ...draft, [k]: v }); const options = type === 'vehicle' ? [['','-','-'], ...vehicles.map(v => [v.plate, v.plate, v.plate])] : Array.isArray(type) ? type : null;
        return <label key={k}>{sq ? al : en}{options
          ? <select value={draft[k]} onChange={e => set(e.target.value)}>{options.map(o => <option key={o[0]} value={o[0]}>{o[sq ? 2 : 1]}</option>)}</select>
          : <input type={(type as string) || 'text'} value={draft[k]} onChange={e => set(e.target.value)} />}</label>; })}
    </div>{error && <p style={{ color: 'var(--danger)' }}>{sayError(error, lang)}</p>}<div className="modal-actions"><button className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button>
      <button className="primary-btn" onClick={save} disabled={!draft[fields[0][0]]}>{sq ? 'Ruaj' : 'Save'}</button></div></div></div>}
  </>;
}



