'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { say, priorityText, sayError, severityText } from '@/lib/language';
import { readReport, type ObdReport } from '@/lib/obd';
import { ArrowLeft, Check, FileText, Plus, ScanLine, X } from 'lucide-react';
import CodeScanner from './CodeScanner';
import PartPicker, { emptyPart, partTyped } from './PartPicker';
import { partState, priorities, type Priority } from '@/lib/stock';
import { ReportList, type DriverReport } from './DriverReports';
import { PauseFields } from './PartsPause';
import ChecklistEditor from './ChecklistEditor';
import { dateText, numberLocale } from '@/lib/language';
import { spotlight } from '@/lib/focus';
import type { Target } from '@/lib/tasks';

type Props = { lang: 'sq' | 'en'; admin: boolean; vehicles: { id: string | number; plate: string }[]; target?: Target | null; onTargetDone?: () => void; onChanged?: () => void };


export default function Inspections({ lang, admin, vehicles, target, onTargetDone, onChanged }: Props) {
  const L = (sq: string, en: string) => (lang === 'sq' ? sq : en);
  const db = supabase!;
  const [list, setList] = useState<any[]>([]);
  const [techs, setTechs] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [points, setPoints] = useState<any[]>([]);
  const [codes, setCodes] = useState<any[]>([]);
  const [parts, setParts] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [form, setForm] = useState({ vehicle_id: '', template_id: '', performed_by: '' });
  const [code, setCode] = useState({ fault_code: '', description: '' });
  const [part, setPart] = useState(emptyPart);
  const [partMsg, setPartMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [report, setReport] = useState<ObdReport | null>(null);
  const [msg, setMsg] = useState('');
  const [closed, setClosed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [noteFor, setNoteFor] = useState('');
  const [scan, setScan] = useState(false);
  const [driver, setDriver] = useState<DriverReport[]>([]);
  const [pause, setPause] = useState({ on: false, note: '', visit: '' });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const typedKm = useRef('');
  // Fields are saved when they lose focus. On some phones a tap on a button does not do that.
  const leaveField = () => (document.activeElement as HTMLElement | null)?.blur();

  const load = useCallback(async () => {
    const r = await allRows(() => db.from('inspections').select('*,vehicles(registration,make,model,vin)', counted).order('started_at', { ascending: false }).order('id'));
    if (r.error) { setMsg(r.error.message); return []; }
    setList(r.data || []);
    if (!admin) return r.data || [];
    const [a, b] = await Promise.all([
      db.from('inspection_templates').select('id,name').eq('active', true),
      db.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true),
    ]);
    setTemplates(a.data || []); setTechs(b.data || []);
    return r.data || [];
  }, [admin, db]);
  useEffect(() => { void load(); }, [load]);
  // Opened from a notification: show that inspection.
  useEffect(() => {
    if (target?.kind !== 'inspection') return;
    void load().then(rows => {
      const i = rows.find((x: any) => x.id === target.id);
      if (i && admin && !i.performed_by) { setOpen(null); setClosed(false); spotlight(`#inspection-${i.id}`); }
      else if (i) { void show(i); window.scrollTo(0, 0); }
      onTargetDone?.();
    });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const me = async () => {
    const id = (await db.auth.getUser()).data.user!.id;
    const p = await db.from('profiles').select('organization_id').eq('id', id).single();
    return { id, org: p.data!.organization_id as string };
  };
  const save = (table: string, id: string, patch: object) => {
    const task = queue.current.then(async () => {
      const r = await db.from(table).update(patch).eq('id', id).select('id');
      const ok = !r.error && !!r.data?.length;
      setMsg(ok ? L('U ruajt.', 'Saved.') : r.error?.message || L('Nuk u ruajt: nuk keni leje.', 'Not saved: you do not have permission.'));
      return ok;
    });
    queue.current = task;
    return task;
  };
  const show = async (i: any) => {
    typedKm.current = ''; setMsg(''); setPartMsg(''); setPart(emptyPart); setCode({ fault_code: '', description: '' }); setReport(null); setPause({ on: false, note: '', visit: '' }); setOpen(i); setPoints([]); setCodes([]); setParts([]); setDocs([]); setScan(false); setDriver([]);
    // Extra information: the inspection opens even if the reports cannot be read.
    void db.from('driver_reports').select('*').eq('inspection_id', i.id).order('created_at').then(({ data }) => setDriver((data || []) as DriverReport[]));
    const [r, c, a, p]: any[] = await Promise.all([...['inspection_results', 'diagnostic_records', 'attachments']
      .map(t => db.from(t).select('*').eq('inspection_id', i.id)), db.rpc('inspection_parts', { p_inspection: i.id })]);
    setPoints((r.data || []).sort((x: any, y: any) => (x.position || 0) - (y.position || 0) || (x.category + x.label).localeCompare(y.category + y.label)));
    setCodes(c.data || []); setParts(p.data || []); if (p.error) setPartMsg(p.error.message);
    setDocs(await Promise.all((a.data || []).map(async (d: any) => ({ ...d, url: (await db.storage.from('inspection-reports').createSignedUrl(d.storage_path, 3600)).data?.signedUrl }))));
  };
  const create = async () => {
    if (!form.vehicle_id || !form.template_id) return setMsg(L('Zgjidh mjetin dhe listën e kontrollit.', 'Select a vehicle and a checklist.'));
    const u = await me();
    const r = await db.from('inspections').insert({ ...form, performed_by: form.performed_by || null, organization_id: u.org });
    setMsg(r.error ? r.error.message : L('Inspektimi u krijua.', 'Inspection created.'));
    if (!r.error) { setForm({ vehicle_id: '', template_id: '', performed_by: '' }); setAdding(false); await load(); onChanged?.(); }
  };
  const point = (id: string, patch: object) => { setPoints(a => a.map(p => p.id === id ? { ...p, ...patch } : p)); void save('inspection_results', id, patch); };
  const add = async (table: string, row: object, set: (f: (a: any[]) => any[]) => void) => {
    const u = await me();
    const extra = table === 'diagnostic_records' ? { vehicle_id: open.vehicle_id, recorded_by: u.id, severity: 'warning' } : { created_by: u.id, unit: 'piece' };
    const r = await db.from(table).insert({ ...row, ...extra, organization_id: u.org, inspection_id: open.id }).select().single();
    if (r.error) { setMsg(r.error.message); return false; }
    set(a => [...a, r.data]); return true;
  };
  // A part in storage, or a new request by name or number. The database checks who asks, and for which inspection.
  const reloadParts = async (id: string) => { const r = await db.rpc('inspection_parts', { p_inspection: id }); if (r.error) setPartMsg(r.error.message); else setParts(r.data || []); };
  const addPart = async () => {
    const quantity = Number(part.quantity.replace(',', '.'));
    if (!partTyped(part)) { setPartMsg('Enter the name or number of the part.'); return false; }
    if (!(quantity > 0)) { setPartMsg('Enter a valid quantity.'); return false; }
    setSending(true); setPartMsg('');
    const r = await db.rpc('request_inspection_part', { p_inspection: open.id, p_number: part.stock ? '' : part.number, p_name: part.stock ? '' : part.text, p_quantity: quantity, p_part: part.stock?.id || null, p_priority: part.priority });
    setSending(false);
    if (r.error) { setPartMsg(r.error.message); return false; }
    setPart(emptyPart); await reloadParts(open.id); return true;
  };
  const changePart = async (p: any, patch: { quantity?: number; priority?: Priority }) => {
    const r = await db.rpc('change_inspection_part', { p_part: p.id, p_quantity: patch.quantity ?? p.quantity, p_priority: patch.priority ?? p.priority });
    setPartMsg(r.error?.message || ''); await reloadParts(open.id);
  };
  const dropPart = async (id: string) => {
    const r = await db.rpc('withdraw_inspection_part', { p_part: id });
    if (r.error) setPartMsg(r.error.message); else { setPartMsg(''); setParts(a => a.filter(p => p.id !== id)); }
  };
  const upload = async (file: File) => {
    try {
      setMsg(L('Po ngarkohet...', 'Uploading...'));
      const u = await me();
      const path = `${u.org}/${open.vehicle_id}/${open.id}/${Date.now()}.pdf`;
      const up = await db.storage.from('inspection-reports').upload(path, file, { contentType: 'application/pdf' });
      if (up.error) throw up.error;
      const at = await db.from('attachments').insert({ organization_id: u.org, vehicle_id: open.vehicle_id, inspection_id: open.id, file_name: file.name, storage_path: path, mime_type: 'application/pdf', uploaded_by: u.id });
      if (at.error) throw at.error;
      const r = await readReport(file).catch(() => null);
      await show(open);
      if (!r) return setMsg(L('PDF u ngarkua, por nuk u lexua dot. Shkruani të dhënat me dorë.', 'PDF uploaded, but it could not be read. Enter the data by hand.'));
      setReport(r);
      setMsg(L('Raporti u lexua. Kontrolloni të dhënat dhe konfirmojini.', 'Report read. Check the data and confirm it.'));
    } catch (e: any) { setMsg(e.message || L('Ngarkimi dështoi.', 'Upload failed.')); }
  };
  const addPhoto = async (p: any, file: File) => {
    try {
      setMsg(L('Po ngarkohet...', 'Uploading...'));
      const u = await me();
      const path = `${u.org}/${open.vehicle_id}/${open.id}/${crypto.randomUUID()}.${file.type.split('/')[1] || 'jpg'}`;
      const up = await db.storage.from('inspection-reports').upload(path, file, { contentType: file.type });
      if (up.error) throw up.error;
      const at = await db.from('attachments').insert({ organization_id: u.org, vehicle_id: open.vehicle_id, inspection_id: open.id, file_name: file.name, storage_path: path, mime_type: file.type, uploaded_by: u.id });
      if (at.error) throw at.error;
      const url = (await db.storage.from('inspection-reports').createSignedUrl(path, 3600)).data?.signedUrl;
      setDocs(d => [...d, { id: path, storage_path: path, mime_type: file.type, file_name: file.name, url }]);
      point(p.id, { photos: [...(p.photos || []), path] });
    } catch (e: any) { setMsg(e.message || L('Ngarkimi dështoi.', 'Upload failed.')); }
  };
  const useReport = async () => {
    if (!report) return;
    if (report.km) typedKm.current = '';
    const patch = { ...(report.vin ? { vin_read: report.vin } : {}), ...(report.km ? { odometer: report.km } : {}) };
    if (Object.keys(patch).length) {
      if (!await save('inspections', open.id, patch)) return;
      setOpen((o: any) => ({ ...o, ...patch }));
    }
    for (const c of report.codes.filter(c => !codes.some(x => x.fault_code === c.code && (x.control_module || '') === c.system)))
      if (!await add('diagnostic_records', { fault_code: c.code, description: c.description, control_module: c.system || null }, setCodes)) return;
    setReport(null); setMsg(L('Të dhënat e raportit u ruajtën.', 'The report data was saved.'));
  };
  const vin = report?.vin || open?.vin_read || '';
  const wrongVin = !!vin && !!open?.vehicles?.vin && vin.toUpperCase() !== open.vehicles.vin.trim().toUpperCase();
  // Only an inspection with findings becomes a job that can wait for parts.
  const findings = points.some(p => p.result === 'defect') || codes.length > 0 || parts.length > 0;
  const close = async () => {
    leaveField();
    await queue.current;
    const odometer = Number(typedKm.current) || open.odometer;
    const left = points.filter(p => p.result === 'pending').length;
    if (left) return setMsg(L(`Mbeten ${left} pika pa plotësuar.`, `${left} points still to complete.`));
    if (report) return setMsg(L('Konfirmoni ose hiqni të dhënat e raportit.', 'Confirm or discard the report data first.'));
    // A part or a code that was typed but not added is not lost.
    if (partTyped(part) && !await addPart()) return setMsg(L('Kontrolloni pjesën që keni shkruar.', 'Check the part you have typed.'));
    if (code.fault_code.trim()) { if (!await add('diagnostic_records', code, setCodes)) return; setCode({ fault_code: '', description: '' }); }
    else if (code.description.trim()) return setMsg(L('Shkruani kodin DTC, ose fshijeni përshkrimin.', 'Enter the DTC code, or clear the description.'));
    if (!docs.some(d => !d.mime_type?.startsWith('image/')) && !window.confirm(L('Nuk keni ngarkuar raportin OBD. Të vazhdoj pa të?', 'No OBD report has been uploaded. Continue without it?'))) return;
    if (!(odometer > 0)) return setMsg(L('Shkruaj kilometrazhin.', 'Enter the mileage.'));
    if (!window.confirm(L('Të konfirmoj defektet dhe ta dërgoj për shqyrtim? Nuk mund të ndryshohet më.', 'Confirm the defects and send for review? It can no longer be changed.'))) return;
    if (await save('inspections', open.id, { status: 'closed', closed_at: new Date().toISOString(), odometer,
      ...(pause.on && findings ? { parts_waiting: true, parts_note: pause.note.trim() || null, second_visit_at: pause.visit ? new Date(pause.visit).toISOString() : null } : {}) })) { setOpen(null); await load(); onChanged?.(); setMsg(L('Inspektimi u dërgua për shqyrtim.', 'Inspection sent for review.')); }
  };

  // The technician has to be at the vehicle: nothing can be filled in before its code is scanned.
  // It belongs to a visit the client has not accepted yet. The database refuses it too.
  const held = !!open && open.status !== 'closed' && (!!open.visit_waiting || !!open.payment_waiting), unpaid = held && !open.visit_waiting;
  const unscanned = !!open && open.status !== 'closed' && open.scanned_at === null;
  const confirmScan = async (code: string) => {
    setScan(false);
    const r = await db.rpc('confirm_vehicle_scan', { p_inspection: open.id, p_code: code });
    if (r.error) return setMsg(r.error.message);
    setMsg(''); setOpen((o: any) => o && { ...o, scanned_at: r.data || new Date().toISOString(), scan_method: 'scan' }); window.scrollTo(0, 0);
  };
  const allow = async () => {
    if (!window.confirm(L('Të lejohet ky inspektim pa skanuar automjetin?', 'Allow this inspection without scanning the vehicle?'))) return;
    const r = await db.rpc('allow_without_scan', { p_inspection: open.id });
    if (r.error) return setMsg(r.error.message);
    setOpen({ ...open, scanned_at: new Date().toISOString(), scan_method: 'admin' });
  };
  // The code may be scanned with a phone, or allowed by the admin, while this screen is open.
  useEffect(() => {
    if (admin || !unscanned) return;
    const id = open.id;
    const timer = setInterval(async () => {
      const { data } = await db.from('inspections').select('id,scanned_at,scan_method,visit_waiting,payment_waiting,visit_at,visit_place').eq('id', id).maybeSingle();
      if (data) setOpen((o: any) => o?.id === id && (o.scanned_at !== data.scanned_at || o.visit_waiting !== data.visit_waiting || o.payment_waiting !== data.payment_waiting) ? { ...o, ...data } : o);
    }, 5000);
    return () => clearInterval(timer);
  }, [admin, unscanned, open?.id, db]);

  const pick = (value: string, set: (v: string) => void, label: string, rows: [string, string][]) =>
    <label>{label}<select value={value} onChange={e => set(e.target.value)}><option value="">—</option>{rows.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  const techRows: [string, string][] = techs.map(t => [t.id, t.full_name]);
  const locked = admin || open?.status === 'closed';
  const done = points.filter(p => p.result !== 'pending').length;
  const defects = points.filter(p => p.result === 'defect').length;
  const watched = points.filter(p => p.result === 'watch').length;
  const reports = docs.filter(d => !d.mime_type?.startsWith('image/'));
  const detailed = (p: any) => ['defect', 'watch'].includes(p.result) || !!p.comment || !!p.measurement || !!p.photos?.length || noteFor === p.id;
  const groups = [...new Set(points.map(p => p.category))].map(category => ({ category, rows: points.filter(p => p.category === category) }));
  const shown = list.filter(i => (i.status === 'closed') === closed);
  const day = (x: string) => dateText(new Date(x), lang);
  const state = (i: any) => i.status === 'closed' ? ['ready', L('Mbyllur', 'Closed')] : i.visit_waiting ? ['maintenance', L('Në pritje të klientit', 'Waiting for client')] : i.payment_waiting ? ['maintenance', L('Në pritje të pagesës', 'Waiting for payment')] : i.performed_by ? ['waiting', L('Te tekniku', 'With technician')] : ['attention', L('Pa teknik', 'No technician')];
  const visit = (i: any) => i.status !== 'closed' && [i.visit_at && dateText(new Date(i.visit_at), lang, 'dateTime'), i.visit_place].filter(Boolean).join(' · ');
  const message = msg && <p role="status" className="notice">{sayError(msg, lang)}<button type="button" aria-label={L('Mbyll', 'Close')} onClick={() => setMsg('')}><X size={16} /></button></p>;

  if (!open) return <div className="inspections">
    <div className="page-heading"><div><h1>{L('Inspektimet', 'Inspections')}</h1><p>{admin ? L('Caktoni teknikun dhe shihni gjetjet.', 'Assign a technician and see the findings.') : L('Inspektimet e caktuara për ju.', 'The inspections assigned to you.')}</p></div>
      {admin && <button type="button" className="primary-btn add-inspection" onClick={() => setAdding(true)}><Plus size={18} />{L('Inspektim i ri', 'New inspection')}</button>}</div>
    {message}
    <div className="segments" role="group" aria-label={L('Filtri', 'Filter')}>
      {[false, true].map(c => <button type="button" key={String(c)} aria-pressed={!editing && closed === c} onClick={() => { setClosed(c); setEditing(false); }}>{c ? L('Të mbyllura', 'Closed') : L('Për t’u bërë', 'To do')} <b>{list.filter(i => (i.status === 'closed') === c).length}</b></button>)}
      {admin && <button type="button" aria-pressed={editing} className="edit-checklist" onClick={() => setEditing(true)}>{L('Lista e kontrollit', 'Checklist')}</button>}</div>
    {editing && <ChecklistEditor />}
    {!editing && !shown.length && <p className="panel empty">{closed ? L('Ende nuk ka inspektime të mbyllura.', 'No closed inspections yet.') : L('Nuk ka inspektime për t’u bërë.', 'No inspections to do.')}</p>}
    <div className="inspection-grid">{!editing && shown.map(i => { const [tone, label] = state(i); return <article key={i.id} id={`inspection-${i.id}`} className="panel inspection-card">
      <div className="vehicle-card-top"><span className={`status ${tone}`}>{label}</span><small>{day(i.closed_at && i.status === 'closed' ? i.closed_at : i.started_at)}</small></div>
      <h2>{i.vehicles?.registration || '—'}</h2><p>{i.vehicles?.make} {i.vehicles?.model}</p>
      {visit(i) && <p>{L('Vizita', 'Visit')}: <b>{visit(i)}</b></p>}
      {admin && i.status !== 'closed' ? pick(i.performed_by || '', async v => { if (v && await save('inspections', i.id, { performed_by: v })) { await load(); onChanged?.(); } }, L('Tekniku', 'Technician'), techRows)
        : i.odometer != null && <p>{Number(i.odometer).toLocaleString(numberLocale(lang))} km</p>}
      <button type="button" className={`${admin || i.status === 'closed' || i.visit_waiting || i.payment_waiting ? 'secondary-btn' : 'primary-btn'} open-inspection`} onClick={() => void show(i)}>{admin || i.status === 'closed' || i.visit_waiting || i.payment_waiting ? L('Shiko', 'View') : L('Plotëso', 'Fill in')}</button>
    </article>; })}</div>
    {adding && <div className="modal-backdrop" onClick={() => setAdding(false)}><div className="modal" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
      <div className="modal-head"><h2>{L('Inspektim i ri', 'New inspection')}</h2><button type="button" className="icon-btn" aria-label={L('Mbyll', 'Close')} onClick={() => setAdding(false)}><X /></button></div>
      <div className="form-grid">
        {pick(form.vehicle_id, v => setForm({ ...form, vehicle_id: v }), L('Automjeti', 'Vehicle'), vehicles.map(v => [String(v.id), v.plate]))}
        {pick(form.template_id, v => setForm({ ...form, template_id: v }), L('Lista e kontrollit', 'Checklist'), templates.map(t => [t.id, say(t.name, lang)]))}
        {pick(form.performed_by, v => setForm({ ...form, performed_by: v }), L('Tekniku (mund të caktohet më vonë)', 'Technician (can be assigned later)'), techRows)}</div>
      {!techs.length && <p>{L('Nuk ka teknik aktiv.', 'No active technician.')}</p>}
      {msg && <p role="alert">{sayError(msg, lang)}</p>}
      <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setAdding(false)}>{L('Anulo', 'Cancel')}</button><button type="button" className="primary-btn" onClick={() => void create()}>{L('Krijo inspektimin', 'Create inspection')}</button></div>
    </div></div>}
  </div>;

  return <div className="inspections">
    <div className="inspection-head">
      <button type="button" className="secondary-btn" onClick={() => { leaveField(); setOpen(null); setMsg(''); void queue.current.then(load); }}><ArrowLeft size={18} />{L('Kthehu', 'Back')}</button>
      <div><h1>{open.vehicles?.registration || '—'} <small>{open.vehicles?.make} {open.vehicles?.model}</small></h1>
        <div className="inspection-progress"><progress max={points.length || 1} value={done} aria-label={L('Pika të plotësuara', 'Completed points')} /><span>{done}/{points.length} {L('pika', 'points')}{defects > 0 && <> · <b>{defects} {defects === 1 ? L('defekt', 'defect') : L('defekte', 'defects')}</b></>}{watched > 0 && <> · {watched} {L('për t’u ndjekur', 'to monitor')}</>}</span></div></div>
      <span className={`status ${state(open)[0]}`}>{state(open)[1]}</span>
    </div>
    {message}
    {driver.length > 0 && <section className="panel driver-reports"><h2>{L('Çfarë raportoi shoferi', 'What the driver reported')}</h2><ReportList rows={driver} /></section>}
    {visit(open) && <p className="scan-state">{L('Vizita', 'Visit')}: <b>{visit(open)}</b></p>}
    {admin && held && <p className="scan-state">{unpaid ? L('Inspektimi hapet kur të paguhet vizita. Shihni te Pagesat.', 'The inspection opens when the visit is paid. See Payments.') : L('Inspektimi hapet kur klienti të pranojë vizitën. Shihni te Ofertat.', 'The inspection opens when the client accepts the visit. See Quotes.')}</p>}
    {admin && unscanned && !held && <section className="scan-state"><span>{L('Tekniku nuk e ka skanuar ende automjetin.', 'The technician has not scanned the vehicle yet.')}</span><button type="button" className="text-btn" onClick={() => void allow()}>{L('Lejo pa skanim', 'Allow without a scan')}</button></section>}
    {admin && open.scanned_at && <p className="scan-state">{open.scan_method === 'admin' ? L('Lejuar pa skanim', 'Allowed without a scan') : L('Automjeti u skanua', 'Vehicle scanned')}: {dateText(new Date(open.scanned_at), lang, 'dateTime')}</p>}
    {!admin && held ? <section className="panel scan-gate visit-gate"><h2>{unpaid ? L('Në pritje të pagesës', 'Waiting for payment') : L('Në pritje të klientit', 'Waiting for the client')}</h2>
      <p>{unpaid ? L('Klienti e pranoi vizitën. Inspektimi hapet vetë sapo të regjistrohet pagesa.', 'The client accepted the visit. The inspection opens by itself once the payment is recorded.') : L('Klienti ende nuk e ka pranuar vizitën. Inspektimi hapet vetë sapo ta pranojë.', 'The client has not accepted the visit yet. The inspection opens by itself once they do.')}</p></section>
    : !admin && unscanned ? <section className="panel scan-gate"><ScanLine size={44} />
      <h2>{L('Skanoni automjetin për të filluar', 'Scan the vehicle to start')}</h2>
      <p>{L('Skanoni kodin KARVAN ose barkodin e VIN-it në automjet. Mund ta skanoni edhe me kamerën e telefonit.', 'Scan the KARVAN code or the VIN barcode on the vehicle. You can also use your phone’s camera app.')}</p>
      <button type="button" className="primary-btn" onClick={() => { setMsg(''); setScan(true); }}><ScanLine size={20} />{L('Skano automjetin', 'Scan the vehicle')}</button>
      <p className="muted">{L('Kodi mungon ose është i dëmtuar? Kërkojini administratorit ta lejojë inspektimin.', 'Is the code missing or damaged? Ask the admin to allow the inspection.')}</p></section> : <div className="inspection-layout">
      <div className="inspection-side">
        {(open.instructions || admin) && <details className="panel" open={admin || open.status !== 'closed'}><summary>{L('Udhëzimet', 'Instructions')}</summary>
          {admin && open.status !== 'closed' ? <textarea rows={6} aria-label={L('Udhëzimet', 'Instructions')} key={`${open.id}-${lang}`} defaultValue={say(open.instructions, lang)} onBlur={e => { const text = e.target.value; if (text !== say(open.instructions, lang)) { setOpen({ ...open, instructions: text }); void save('inspections', open.id, { instructions: text }); } }} />
            : <p style={{ whiteSpace: 'pre-line' }}>{say(open.instructions, lang)}</p>}</details>}
        <section className="panel"><h2>{L('Raporti dhe kilometrazhi', 'Report and mileage')}</h2>
          {reports.map(d => <a className="file-line" key={d.id} href={d.url} target="_blank" rel="noreferrer"><FileText size={18} />{d.file_name || 'PDF'}</a>)}
          {!locked && <label className={`${reports.length ? 'secondary-btn' : 'primary-btn'} file-pick`}>{L('Ngarko raportin e skanerit (PDF)', 'Upload scanner report (PDF)')}<input type="file" accept="application/pdf" onChange={e => e.target.files?.[0] && void upload(e.target.files[0])} /></label>}
          {report && <div className="report-box">
            <p>VIN: <b>{report.vin || '—'}</b> · {L('Kilometrazhi', 'Mileage')}: <b>{report.km ?? '—'}</b></p>
            <ul>{report.codes.map(c => <li key={c.code + c.system}><b>{c.code}</b> {c.description}{c.system && ` (${c.system})`}</li>)}</ul>
            {!report.codes.length && <p>{L('Nuk u gjetën kode DTC. Krahasojeni me PDF-në dhe shtoni me dorë çdo kod që mungon.', 'No DTC codes found. Compare with the PDF and add any missing code by hand.')}</p>}
            <div className="parts-actions"><button type="button" className="primary-btn" onClick={() => void useReport()}>{L('Konfirmo të dhënat', 'Confirm the data')}</button><button type="button" className="secondary-btn" onClick={() => setReport(null)}>{L('Hiqi', 'Discard')}</button></div>
          </div>}
          {wrongVin && <p role="alert" className="form-error">{L('Kujdes: VIN-i i raportit nuk përputhet me automjetin.', 'Warning: the VIN in the report does not match this vehicle.')} ({vin})</p>}
          <label>{L('Kilometrazhi', 'Mileage')}<input type="number" min="0" inputMode="numeric" disabled={locked} key={`${open.id}-${open.odometer}`} defaultValue={open.odometer ?? ''} onChange={e => { typedKm.current = e.target.value; }}
            onBlur={e => { const km = Number(e.target.value); if (!locked && km > 0 && km !== open.odometer) { setOpen({ ...open, odometer: km }); void save('inspections', open.id, { odometer: km }); } }} /></label>
          <p className="muted">VIN: {open.vehicles?.vin || '—'}</p></section>
        <section className="panel"><h2>{L('Kodet DTC', 'DTC codes')} <span className="count">{codes.length}</span></h2>
          {codes.length ? <ul className="line-list">{codes.map(c => <li key={c.id}><b>{c.fault_code}</b><span>{c.description}{c.control_module && ` (${c.control_module})`}</span></li>)}</ul> : <p className="muted">{L('Asnjë kod.', 'No codes.')}</p>}
          {!locked && <div className="add-line"><input placeholder={L('Kodi', 'Code')} aria-label={L('Kodi', 'Code')} value={code.fault_code} onChange={e => setCode({ ...code, fault_code: e.target.value.toUpperCase() })} />
            <input placeholder={L('Përshkrimi', 'Description')} aria-label={L('Përshkrimi', 'Description')} value={code.description} onChange={e => setCode({ ...code, description: e.target.value })} />
            <button type="button" className="secondary-btn" onClick={async () => { if (!code.fault_code.trim()) return setMsg(L('Shkruani kodin DTC.', 'Enter the DTC code.')); if (await add('diagnostic_records', code, setCodes)) setCode({ fault_code: '', description: '' }); }}>{L('Shto kodin', 'Add code')}</button></div>}</section>
      </div>
      <div className="inspection-main">
        <section className="panel needed-parts"><div className="category-head"><h2>{L('Pjesët e nevojshme', 'Required parts')} <span className="count">{parts.length}</span></h2></div>
          {parts.length ? <ul className="needed-list">{parts.map(p => { const s = partState(p.state, lang === 'sq'); return <li key={p.id} className={p.priority}>
            <span><b>{p.description || p.part_number}</b><small>{[p.description && p.part_number, p.location && `${L('Rafti', 'Shelf')} ${p.location}`].filter(Boolean).join(' · ')}</small></span>
            <em className={`status ${s.tone}`}>{s.label}</em>
            {locked ? <><b>{Number(p.quantity).toLocaleString(numberLocale(lang))} ×</b><em className={`status ${p.priority === 'urgent' ? 'attention' : p.priority === 'later' ? 'archived' : 'maintenance'}`}>{priorityText(p.priority, lang)}</em></> : <>
              <input inputMode="decimal" aria-label={`${L('Sasia', 'Quantity')}: ${p.description || p.part_number}`} key={p.quantity} defaultValue={String(Number(p.quantity))} onBlur={e => { const n = Number(e.target.value.replace(',', '.')); if (n !== Number(p.quantity)) void changePart(p, { quantity: n || 0 }); }} />
              <select aria-label={`${L('Përparësia', 'Priority')}: ${p.description || p.part_number}`} value={p.priority} onChange={e => void changePart(p, { priority: e.target.value as Priority })}>{priorities.map(x => <option key={x} value={x}>{priorityText(x, lang)}</option>)}</select>
              <button type="button" className="icon-btn" aria-label={`${L('Hiq', 'Remove')}: ${p.description || p.part_number}`} onClick={() => void dropPart(p.id)}><X size={18} /></button></>}</li>; })}</ul> : <p className="muted">{L('Asnjë pjesë.', 'No parts.')}</p>}
          {!locked && <><PartPicker draft={part} busy={sending} onChange={setPart} onAdd={() => void addPart()} label={L('Shto pjesën', 'Add part')} />
            <p className="muted">{L('Kërkesa për pjesët i shkon administratorit kur dërgoni inspektimin.', 'The request for these parts goes to the admin when you send the inspection.')}</p></>}
          {partMsg && <p role="alert" className="form-error">{sayError(partMsg, lang)}</p>}</section>
        {groups.map(({ category, rows }) => { const left = rows.filter(p => p.result === 'pending'); return <section className="panel" key={category}>
          <div className="category-head"><h2>{say(category, lang)} <span className={`count ${left.length ? '' : 'full'}`}>{left.length ? `${rows.length - left.length}/${rows.length}` : <Check size={15} aria-label={L('Plotësuar', 'Complete')} />}</span></h2>
            {!locked && left.length > 1 && <button type="button" className="text-btn" onClick={() => left.forEach(p => point(p.id, { result: 'ok', severity: 'info' }))}>{L('Të tjerat në rregull', 'Rest are OK')}</button>}</div>
          {rows.map(p => <div key={p.id} className={`point ${p.result}`}><div className="point-row"><b>{say(p.label, lang)}</b>
            {!locked && !detailed(p) && <button type="button" className="text-btn" onClick={() => setNoteFor(p.id)}>{L('+ Shënim', '+ Note')}</button>}
            <div className="choices" role="group" aria-label={say(p.label, lang)}>{[['ok', L('Në rregull', 'OK')], ['watch', L('Për t’u ndjekur', 'Monitor')], ['defect', L('Defekt', 'Defect')], ['na', L('Nuk aplikohet', 'Not applicable')]].map(([v, t]) =>
              <button type="button" key={v} disabled={locked} aria-pressed={p.result === v} className={v} onClick={() => point(p.id, { result: v, severity: v === 'defect' ? 'warning' : 'info' })}>{t}</button>)}</div></div>
            {detailed(p) && <div className={`defect-fields ${p.result}`}>
              {p.result === 'defect' && <select aria-label={L('Rëndësia', 'Severity')} disabled={locked} value={p.severity || 'warning'} onChange={e => point(p.id, { severity: e.target.value })}><option value="info">{severityText('info', lang)}</option><option value="warning">{severityText('warning', lang)}</option><option value="critical">{severityText('critical', lang)}</option></select>}
              <input className="measure" disabled={locked} maxLength={60} placeholder={L('Matja, p.sh. 3 mm', 'Measurement, e.g. 3 mm')} aria-label={L('Matja', 'Measurement')} defaultValue={p.measurement || ''} onBlur={e => { if (!locked && e.target.value !== (p.measurement || '')) point(p.id, { measurement: e.target.value.trim() || null }); }} />
              <input className="comment" disabled={locked} placeholder={p.result === 'defect' ? L('Përshkruaj problemin', 'Describe the problem') : L('Shënim', 'Note')} aria-label={p.result === 'defect' ? L('Përshkruaj problemin', 'Describe the problem') : L('Shënim', 'Note')} defaultValue={p.comment || ''} onBlur={e => { if (!locked && e.target.value !== (p.comment || '')) point(p.id, { comment: e.target.value }); }} />
              {(!locked || !!p.photos?.length) && <div className="point-photos">{(p.photos || []).map((path: string) => { const url = docs.find(d => d.storage_path === path)?.url; return url && <a key={path} href={url} target="_blank" rel="noreferrer"><img src={url} alt={say(p.label, lang)} /></a>; })}
                {!locked && <label className="secondary-btn file-pick">{L('Shto foto', 'Add photo')}<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={e => { const input = e.target, file = input.files?.[0]; if (file) void addPhoto(p, file).then(() => { input.value = ''; }); }} /></label>}</div>}</div>}
          </div>)}</section>; })}
        {!locked && findings && <section className={`parts-panel ${pause.on ? 'on' : ''}`}>
          <label className="pause-switch"><input type="checkbox" checked={pause.on} onChange={e => setPause({ ...pause, on: e.target.checked })} /><span><b>{L('Në pritje të pjesëve', 'Waiting for parts')}</b>{L('Automjeti kthehet për një vizitë të dytë kur të vijnë pjesët.', 'The vehicle returns for a second visit when the parts arrive.')}</span></label>
          {pause.on && <PauseFields note={pause.note} visit={pause.visit} admin={false} onNote={note => setPause(p => ({ ...p, note }))} onVisit={visit => setPause(p => ({ ...p, visit }))} />}</section>}
        {open.status === 'closed' && open.parts_waiting && <section className="parts-panel on"><h3>{L('Në pritje të pjesëve', 'Waiting for parts')}</h3><p>{open.parts_note || '—'} · {L('Vizita e dytë', 'Second visit')}: {open.second_visit_at ? dateText(new Date(open.second_visit_at), lang, 'dateTime') : L('pa datë', 'no date')}</p></section>}
        {!locked && <div className="inspection-send"><span>{done < points.length ? (points.length - done === 1 ? L('Mbetet 1 pikë', '1 point left') : L(`Mbeten ${points.length - done} pika`, `${points.length - done} points left`)) : L('Të gjitha pikat u plotësuan', 'All points are complete')}</span>
          <button type="button" className="primary-btn" onClick={() => void close()}>{L('Konfirmo dhe dërgo për shqyrtim', 'Confirm and send for review')}</button></div>}
      </div>
    </div>}
    {scan && <CodeScanner onClose={() => setScan(false)} onCode={code => void confirmScan(code)} />}
  </div>;
}
