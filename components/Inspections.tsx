'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { say, sayError, severityText } from '@/lib/language';

type Props = { lang: 'sq' | 'en'; admin: boolean; vehicles: { id: string | number; plate: string }[] };
const box = { display: 'block', width: '100%', padding: 12, margin: '6px 0', fontSize: 16, color: '#f3f0e8', background: '#151b18', border: '1px solid #4a574d', borderRadius: 8 } as const;
const card = { padding: 16, marginBottom: 12 } as const;

export default function Inspections({ lang, admin, vehicles }: Props) {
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
  const [part, setPart] = useState({ part_number: '', description: '', quantity: '1' });
  const [msg, setMsg] = useState('');
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    const r = await db.from('inspections').select('*,vehicles(registration,make,model,vin)').order('started_at', { ascending: false });
    if (r.error) return setMsg(r.error.message);
    setList(r.data || []);
    if (!admin) return;
    const [a, b] = await Promise.all([
      db.from('inspection_templates').select('id,name').eq('active', true),
      db.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true),
    ]);
    setTemplates(a.data || []); setTechs(b.data || []);
  }, [admin, db]);
  useEffect(() => { void load(); }, [load]);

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
    setMsg(''); setOpen(i); setPoints([]); setCodes([]); setParts([]); setDocs([]);
    const [r, c, p, a] = await Promise.all(['inspection_results', 'diagnostic_records', 'inspection_recommended_parts', 'attachments']
      .map(t => db.from(t).select('*').eq('inspection_id', i.id)));
    setPoints((r.data || []).sort((x, y) => (x.category + x.label).localeCompare(y.category + y.label)));
    setCodes(c.data || []); setParts(p.data || []);
    setDocs(await Promise.all((a.data || []).map(async d => ({ ...d, url: (await db.storage.from('inspection-reports').createSignedUrl(d.storage_path, 3600)).data?.signedUrl }))));
  };
  const create = async () => {
    if (!form.vehicle_id || !form.template_id) return setMsg(L('Zgjidh mjetin dhe listën e kontrollit.', 'Select a vehicle and a checklist.'));
    const u = await me();
    const r = await db.from('inspections').insert({ ...form, performed_by: form.performed_by || null, organization_id: u.org });
    setMsg(r.error ? r.error.message : L('Inspektimi u krijua.', 'Inspection created.'));
    if (!r.error) { setForm({ vehicle_id: '', template_id: '', performed_by: '' }); await load(); }
  };
  const point = (id: string, patch: object) => { setPoints(a => a.map(p => p.id === id ? { ...p, ...patch } : p)); void save('inspection_results', id, patch); };
  const add = async (table: string, row: object, set: (f: (a: any[]) => any[]) => void) => {
    const u = await me();
    const extra = table === 'diagnostic_records' ? { vehicle_id: open.vehicle_id, recorded_by: u.id, severity: 'warning' } : { created_by: u.id, unit: 'piece' };
    const r = await db.from(table).insert({ ...row, ...extra, organization_id: u.org, inspection_id: open.id }).select().single();
    if (r.error) { setMsg(r.error.message); return false; }
    set(a => [...a, r.data]); return true;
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
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      let text = '';
      for (let n = 1; n <= pdf.numPages; n++) text += (await (await pdf.getPage(n)).getTextContent()).items.map((x: any) => x.str || '').join(' ') + ' ';
      const found = [...new Set(text.toUpperCase().match(/\b[PBCU][0-3][0-9A-F]{3}\b/g) || [])].filter(c => !codes.some(x => x.fault_code === c));
      await show(open);
      setMsg(found.length ? L(`PDF u ngarkua. Kode të gjetura: ${found.join(', ')}. Shtoni ato që janë të sakta.`, `PDF uploaded. Codes found: ${found.join(', ')}. Add the ones that are correct.`) : L('PDF u ngarkua.', 'PDF uploaded.'));
    } catch (e: any) { setMsg(e.message || L('Ngarkimi dështoi.', 'Upload failed.')); }
  };
  const close = async () => {
    await queue.current;
    const left = points.filter(p => p.result === 'pending').length;
    if (left) return setMsg(L(`Mbeten ${left} pika pa plotësuar.`, `${left} points still to complete.`));
    if (!open.odometer) return setMsg(L('Shkruaj kilometrazhin.', 'Enter the mileage.'));
    if (!window.confirm(L('Mbyll inspektimin? Nuk mund të ndryshohet më.', 'Close the inspection? It can no longer be changed.'))) return;
    if (await save('inspections', open.id, { status: 'closed', closed_at: new Date().toISOString(), odometer: open.odometer })) { setOpen(null); await load(); setMsg(L('Inspektimi u mbyll dhe iu dërgua adminit.', 'Inspection closed and sent to the administrator.')); }
  };

  const pick = (value: string, set: (v: string) => void, label: string, rows: [string, string][]) =>
    <select style={box} value={value} onChange={e => set(e.target.value)}><option value="">{label}</option>{rows.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
  const techRows: [string, string][] = techs.map(t => [t.id, t.full_name]);
  const name = (i: any) => i.vehicles ? `${i.vehicles.registration} · ${i.vehicles.make} ${i.vehicles.model}` : L('Automjet', 'Vehicle');
  const locked = admin || open?.status === 'closed';
  const done = points.filter(p => p.result !== 'pending').length;

  return <div style={{ maxWidth: 720 }}>
    <h1>{L('Inspektimet', 'Inspections')}</h1>
    {msg && <p role="status" className="panel" style={card}>{sayError(msg, lang)}</p>}
    {!open && admin && <div className="panel" style={card}>
      <h2>{L('Inspektim i ri', 'New inspection')}</h2>
      {pick(form.vehicle_id, v => setForm({ ...form, vehicle_id: v }), L('Zgjidh mjetin', 'Select vehicle'), vehicles.map(v => [String(v.id), v.plate]))}
      {pick(form.template_id, v => setForm({ ...form, template_id: v }), L('Lista e kontrollit', 'Checklist'), templates.map(t => [t.id, say(t.name, lang)]))}
      {pick(form.performed_by, v => setForm({ ...form, performed_by: v }), L('Tekniku (mund të caktohet më vonë)', 'Technician (can be assigned later)'), techRows)}
      {!techs.length && <p>{L('Nuk ka teknik aktiv.', 'No active technician.')}</p>}
      <button className="primary-btn" onClick={() => void create()}>{L('Krijo inspektimin', 'Create inspection')}</button>
    </div>}
    {!open && list.map(i => <div key={i.id} className="panel" style={card}>
      <b>{name(i)}</b><p>{String(i.started_at).slice(0, 10)} · {i.status === 'closed' ? L('Mbyllur', 'Closed') : i.performed_by ? L('Te tekniku', 'With technician') : L('Pa teknik', 'No technician')}</p>
      {admin && i.status !== 'closed' && pick(i.performed_by || '', async v => { if (v && await save('inspections', i.id, { performed_by: v })) await load(); }, L('Cakto teknikun', 'Assign technician'), techRows)}
      <button className="secondary-btn" onClick={() => void show(i)}>{admin || i.status === 'closed' ? L('Shiko', 'View') : L('Plotëso', 'Fill in')}</button>
    </div>)}
    {open && <>
      <button className="secondary-btn" onClick={() => { setOpen(null); void load(); }}>{L('← Kthehu', '← Back')}</button>
      <div className="panel" style={card}><h2>{name(open)}</h2><p>VIN: {open.vehicles?.vin || '—'} · {done}/{points.length} {L('pika', 'points')}</p>
        <label>{L('Kilometrazhi', 'Mileage')}<input style={box} type="number" min="0" disabled={locked} key={open.id} defaultValue={open.odometer ?? ''}
          onBlur={e => { const km = Number(e.target.value); if (!locked && km > 0) { setOpen({ ...open, odometer: km }); void save('inspections', open.id, { odometer: km }); } }} /></label></div>
      {points.map(p => <div key={p.id} className="panel" style={card}>
        <small>{say(p.category, lang)}</small><p><b>{say(p.label, lang)}</b></p>
        <div style={{ display: 'flex', gap: 8 }}>{[['ok', L('Në rregull', 'OK')], ['defect', L('Defekt', 'Defect')], ['na', L('Nuk aplikohet', 'Not applicable')]].map(([v, t]) =>
          <button key={v} disabled={locked} className={p.result === v ? 'primary-btn' : 'secondary-btn'} style={{ flex: 1 }} onClick={() => point(p.id, { result: v, severity: v === 'defect' ? 'warning' : 'info' })}>{t}</button>)}</div>
        {p.result === 'defect' && <>
          <select style={box} disabled={locked} value={p.severity || 'warning'} onChange={e => point(p.id, { severity: e.target.value })}><option value="info">{severityText('info', lang)}</option><option value="warning">{severityText('warning', lang)}</option><option value="critical">{severityText('critical', lang)}</option></select>
          <textarea style={box} disabled={locked} placeholder={L('Përshkruaj problemin', 'Describe the problem')} defaultValue={p.comment || ''} onBlur={e => !locked && point(p.id, { comment: e.target.value })} />
        </>}
      </div>)}
      <div className="panel" style={card}><h3>{L('Kodet DTC', 'DTC codes')}</h3>
        {codes.map(c => <p key={c.id}>{c.fault_code} · {c.description}</p>)}
        {!locked && <><input style={box} placeholder={L('Kodi', 'Code')} value={code.fault_code} onChange={e => setCode({ ...code, fault_code: e.target.value.toUpperCase() })} />
          <input style={box} placeholder={L('Përshkrimi', 'Description')} value={code.description} onChange={e => setCode({ ...code, description: e.target.value })} />
          <button className="secondary-btn" onClick={async () => { if (code.fault_code && await add('diagnostic_records', code, setCodes)) setCode({ fault_code: '', description: '' }); }}>{L('Shto kodin', 'Add code')}</button></>}
      </div>
      <div className="panel" style={card}><h3>{L('Pjesët e nevojshme', 'Required parts')}</h3>
        {parts.map(p => <p key={p.id}>{p.part_number} · {p.description} · {p.quantity}</p>)}
        {!locked && <>{(['part_number', 'description', 'quantity'] as const).map(k => <input key={k} style={box} placeholder={{ part_number: L('Numri ose emri i pjesës', 'Part number or name'), description: L('Përshkrimi', 'Description'), quantity: L('Sasia', 'Quantity') }[k]} value={part[k]} onChange={e => setPart({ ...part, [k]: e.target.value })} />)}
          <button className="secondary-btn" onClick={async () => { if (part.part_number && Number(part.quantity) > 0 && await add('inspection_recommended_parts', { ...part, quantity: Number(part.quantity) }, setParts)) setPart({ part_number: '', description: '', quantity: '1' }); }}>{L('Shto pjesën', 'Add part')}</button></>}
      </div>
      <div className="panel" style={card}><h3>{L('Raporti i skanerit (PDF)', 'Scanner report (PDF)')}</h3>
        {docs.map(d => <p key={d.id}><a href={d.url} target="_blank" rel="noreferrer">{d.file_name}</a></p>)}
        {!locked && <label className="secondary-btn" style={{ position: 'relative' }}>{L('Zgjidh PDF', 'Choose PDF')}<input type="file" accept="application/pdf" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} onChange={e => e.target.files?.[0] && void upload(e.target.files[0])} /></label>}
      </div>
      {!locked && <button className="primary-btn" style={{ width: '100%', padding: 16 }} onClick={() => void close()}>{L('Mbyll inspektimin', 'Close inspection')}</button>}
    </>}
  </div>;
}
