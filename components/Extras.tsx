'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { numberLocale, say, sayError, useLang } from '@/lib/language';

const d = (x: any) => (x ? String(x).slice(0, 10) : '—');
const km = (x: any, lang: 'sq' | 'en') => (x == null ? '—' : Number(x).toLocaleString(numberLocale(lang)));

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

export function OrderExtras({ orderId }: { orderId: string }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [f, setF] = useState({ labour: '0', parts: '0', ok: false });
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase!.from('work_orders').select('*').eq('id', orderId).single();
    if (data) setF({ labour: String(data.labour_cost), parts: String(data.parts_cost), ok: !!data.client_confirmed_at });
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    const { error } = await supabase!.from('work_orders').update({ labour_cost: Number(f.labour) || 0,
      parts_cost: Number(f.parts) || 0, client_confirmed_at: f.ok ? new Date().toISOString() : null }).eq('id', orderId);
    setMsg(error ? error.message : (sq ? 'U ruajt.' : 'Saved.'));
  };
  return <div style={{ display: 'grid', gap: 8 }}>
    <label>{sq ? 'Puna' : 'Labour'} (EUR) <input type="number" min="0" value={f.labour} onChange={e => setF({ ...f, labour: e.target.value })} /></label>
    <label>{sq ? 'Pjesët' : 'Parts'} (EUR) <input type="number" min="0" value={f.parts} onChange={e => setF({ ...f, parts: e.target.value })} /></label>
    <label><input type="checkbox" checked={f.ok} onChange={e => setF({ ...f, ok: e.target.checked })} /> {sq ? 'Klienti i ka konfirmuar shpenzimet' : 'The client has confirmed the costs'}</label>
    <button type="button" className="secondary-btn" onClick={() => void save()}>{sq ? 'Ruaj shpenzimet' : 'Save costs'}</button>
    {msg && <p>{sayError(msg, lang)}</p>}
  </div>;
}
