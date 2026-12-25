'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const d = (x: any) => (x ? String(x).slice(0, 10) : '—');

export function TodoList() {
  const [items, setItems] = useState<{ date: string; text: string }[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { void (async () => {
    const [w, i, m] = await Promise.all([
      supabase!.from('work_orders').select('title,appointment_at,status,vehicles!work_orders_vehicle_id_fkey(registration)').not('status', 'in', '(completed,cancelled)'),
      supabase!.from('inspections').select('started_at,vehicles(registration)').neq('status', 'closed'),
      supabase!.from('maintenance_plans').select('name,next_due_at,vehicles!maintenance_plans_vehicle_id_fkey(registration)').eq('active', true).not('next_due_at', 'is', null),
    ]);
    setError([w, i, m].map(r => r.error?.message).filter(Boolean).join(' · '));
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const row = (date: any, v: any, text: string) => ({ date: date ? d(date) : '', text: `${v?.registration || '—'} · ${text}` });
    setItems([
      ...(w.data || []).map((x: any) => row(x.appointment_at, x.vehicles, `${x.title} (${x.status})`)),
      ...(i.data || []).map((x: any) => row(x.started_at, x.vehicles, 'Inspektim')),
      ...(m.data || []).filter((x: any) => x.next_due_at <= soon).map((x: any) => row(x.next_due_at, x.vehicles, x.name)),
    ].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')));
  })(); }, []);
  return <div className="panel" style={{ marginBottom: 16, padding: 18 }}><h2>Për t’u bërë ({items.length})</h2>
    {error && <p role="alert">Gabim gjatë ngarkimit: {error}</p>}
    {items.map((x, n) => <p key={n}><b>{x.date || 'Pa datë'}</b> · {x.text}</p>)}</div>;
}

export function VehicleArchive({ vehicleId }: { vehicleId: string }) {
  const [rows, setRows] = useState<string[]>([]);
  useEffect(() => { void (async () => {
    const [i, w] = await Promise.all([
      supabase!.from('inspections').select('closed_at,odometer').eq('vehicle_id', vehicleId).eq('status', 'closed'),
      supabase!.from('work_orders').select('completed_at,order_number,title,resolution,labour_cost,parts_cost').eq('vehicle_id', vehicleId).eq('status', 'completed'),
    ]);
    setRows([
      ...(i.data || []).map((x: any) => `${d(x.closed_at)} · Inspektim · ${x.odometer ?? '—'} km`),
      ...(w.data || []).map((x: any) => `${d(x.completed_at)} · ${x.order_number} · ${x.title} · ${x.resolution || ''} · €${Number(x.labour_cost) + Number(x.parts_cost)}`),
    ].sort().reverse());
  })(); }, [vehicleId]);
  return <div className="panel" style={{ marginTop: 16, padding: 18 }}><h2>Arkiva e mjetit</h2>
    {rows.length ? rows.map((r, n) => <p key={n}>{r}</p>) : <p>Ende pa regjistrime.</p>}</div>;
}

export function OrderExtras({ orderId, inspectionId }: { orderId: string; inspectionId?: string | null }) {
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
    setMsg(error ? error.message : 'U ruajt.');
  };
  return <div style={{ display: 'grid', gap: 8 }}>
    {docs.map(x => <a key={x.url} href={x.url} target="_blank" rel="noreferrer">{x.name}</a>)}
    <label>Puna (EUR) <input type="number" min="0" value={f.labour} onChange={e => setF({ ...f, labour: e.target.value })} /></label>
    <label>Pjesët (EUR) <input type="number" min="0" value={f.parts} onChange={e => setF({ ...f, parts: e.target.value })} /></label>
    <label><input type="checkbox" checked={f.ok} onChange={e => setF({ ...f, ok: e.target.checked })} /> Klienti i ka konfirmuar shpenzimet</label>
    <button type="button" className="secondary-btn" onClick={() => void save()}>Ruaj shpenzimet</button>
    {msg && <p>{msg}</p>}
  </div>;
}
