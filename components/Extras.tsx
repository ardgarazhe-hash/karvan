'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { numberLocale, say, sayError, statusText, useLang } from '@/lib/language';

const d = (x: any) => (x ? String(x).slice(0, 10) : '—');
const km = (x: any, lang: 'sq' | 'en') => (x == null ? '—' : Number(x).toLocaleString(numberLocale(lang)));

export function TodoList() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [items, setItems] = useState<{ date: string; plate: string; title: string; status?: string }[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { void (async () => {
    const [w, i, m] = await Promise.all([
      supabase!.from('work_orders').select('title,appointment_at,status,vehicles!work_orders_vehicle_id_fkey(registration)').not('status', 'in', '(completed,cancelled)'),
      supabase!.from('inspections').select('started_at,vehicles(registration)').neq('status', 'closed'),
      supabase!.from('maintenance_plans').select('name,next_due_at,vehicles!maintenance_plans_vehicle_id_fkey(registration)').eq('active', true).not('next_due_at', 'is', null),
    ]);
    setError([w, i, m].map(r => r.error?.message).filter(Boolean).join(' · '));
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const row = (date: any, v: any, title: string, status?: string) => ({ date: date ? d(date) : '', plate: v?.registration || '—', title, status });
    setItems([
      ...(w.data || []).map((x: any) => row(x.appointment_at, x.vehicles, x.title, x.status)),
      ...(i.data || []).map((x: any) => row(x.started_at, x.vehicles, '')),
      ...(m.data || []).filter((x: any) => x.next_due_at <= soon).map((x: any) => row(x.next_due_at, x.vehicles, x.name)),
    ].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')));
  })(); }, []);
  return <div className="panel" style={{ marginBottom: 16, padding: 18 }}><h2>{sq ? 'Për t’u bërë' : 'To do'} ({items.length})</h2>
    {error && <p role="alert">{sq ? 'Gabim gjatë ngarkimit' : 'Loading failed'}: {sayError(error, lang)}</p>}
    {items.map((x, n) => <p key={n}><b>{x.date || (sq ? 'Pa datë' : 'No date')}</b> · {x.plate} · {x.title ? say(x.title, lang) : (sq ? 'Inspektim' : 'Inspection')}{x.status && ` (${statusText(x.status, lang)})`}</p>)}</div>;
}

export function VehicleArchive({ vehicleId }: { vehicleId: string }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [rows, setRows] = useState<{ date: string; order?: any; odometer?: number | null }[]>([]);
  useEffect(() => { void (async () => {
    const [i, w] = await Promise.all([
      supabase!.from('inspections').select('closed_at,odometer').eq('vehicle_id', vehicleId).eq('status', 'closed'),
      supabase!.from('work_orders').select('completed_at,order_number,title,resolution,labour_cost,parts_cost').eq('vehicle_id', vehicleId).eq('status', 'completed'),
    ]);
    setRows([
      ...(i.data || []).map((x: any) => ({ date: d(x.closed_at), odometer: x.odometer })),
      ...(w.data || []).map((x: any) => ({ date: d(x.completed_at), order: x })),
    ].sort((a, b) => b.date.localeCompare(a.date)));
  })(); }, [vehicleId]);
  return <div className="panel" style={{ marginTop: 16, padding: 18 }}><h2>{sq ? 'Arkiva e mjetit' : 'Vehicle archive'}</h2>
    {rows.length ? rows.map((r, n) => <p key={n}>{r.date} · {r.order
      ? `${r.order.order_number} · ${say(r.order.title, lang)} · ${r.order.resolution || ''} · €${Number(r.order.labour_cost) + Number(r.order.parts_cost)}`
      : `${sq ? 'Inspektim' : 'Inspection'} · ${km(r.odometer, lang)} km`}</p>) : <p>{sq ? 'Ende pa regjistrime.' : 'No records yet.'}</p>}</div>;
}

export function OrderExtras({ orderId, inspectionId }: { orderId: string; inspectionId?: string | null }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [f, setF] = useState({ labour: '0', parts: '0', ok: false });
  const [docs, setDocs] = useState<{ name: string; url: string }[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase!.from('work_orders').select('*').eq('id', orderId).single();
    if (data) setF({ labour: String(data.labour_cost), parts: String(data.parts_cost), ok: !!data.client_confirmed_at });
    if (!inspectionId) return;
    const a = await supabase!.from('attachments').select('file_name,storage_path').eq('inspection_id', inspectionId);
    setDocs(await Promise.all((a.data || []).map(async (x: any) => ({ name: x.file_name,
      url: (await supabase!.storage.from('inspection-reports').createSignedUrl(x.storage_path, 3600)).data?.signedUrl || '' }))));
  }, [orderId, inspectionId]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    const { error } = await supabase!.from('work_orders').update({ labour_cost: Number(f.labour) || 0,
      parts_cost: Number(f.parts) || 0, client_confirmed_at: f.ok ? new Date().toISOString() : null }).eq('id', orderId);
    setMsg(error ? error.message : (sq ? 'U ruajt.' : 'Saved.'));
  };
  return <div style={{ display: 'grid', gap: 8 }}>
    {docs.map(x => <a key={x.url} href={x.url} target="_blank" rel="noreferrer">{x.name}</a>)}
    <label>{sq ? 'Puna' : 'Labour'} (EUR) <input type="number" min="0" value={f.labour} onChange={e => setF({ ...f, labour: e.target.value })} /></label>
    <label>{sq ? 'Pjesët' : 'Parts'} (EUR) <input type="number" min="0" value={f.parts} onChange={e => setF({ ...f, parts: e.target.value })} /></label>
    <label><input type="checkbox" checked={f.ok} onChange={e => setF({ ...f, ok: e.target.checked })} /> {sq ? 'Klienti i ka konfirmuar shpenzimet' : 'The client has confirmed the costs'}</label>
    <button type="button" className="secondary-btn" onClick={() => void save()}>{sq ? 'Ruaj shpenzimet' : 'Save costs'}</button>
    {msg && <p>{sayError(msg, lang)}</p>}
  </div>;
}
