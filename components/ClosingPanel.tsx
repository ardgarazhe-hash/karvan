'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { numberLocale, sayError, useLang } from '@/lib/language';

type Order = { id: string; vehicle_id: string; source_inspection_id: string | null; maintenance_plan_id: string | null; remaining_codes: string[] | null; odometer_out: number | null };

/** Final check: shows what closing the job will change before the admin confirms. */
export default function ClosingPanel({ order, saving, onReturn, onClosed }: { order: Order; saving: boolean; onReturn: () => void; onClosed: (followUp: boolean) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [before, setBefore] = useState<{ km: number; codes: string[]; plan: string } | null>(null);
  const [choice, setChoice] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const left = order.remaining_codes || [];
  const n = (x: number) => Number(x).toLocaleString(numberLocale(lang));

  useEffect(() => { void (async () => {
    const [v, d, p, many] = await Promise.all([
      supabase!.from('vehicles').select('current_odometer').eq('id', order.vehicle_id).single(),
      supabase!.from('diagnostic_records').select('fault_code').or(`work_order_id.eq.${order.id}${order.source_inspection_id ? `,inspection_id.eq.${order.source_inspection_id}` : ''}`),
      order.maintenance_plan_id ? supabase!.from('maintenance_plans').select('name,name_en').eq('id', order.maintenance_plan_id).maybeSingle() : null,
      supabase!.from('work_order_plans').select('maintenance_plans(name,name_en)').eq('work_order_id', order.id),
    ]);
    const error = v.error || d.error || p?.error || many.error;
    // a planned service can cover several plans
    const plans = many.data?.length ? many.data.map(x => x.maintenance_plans as any) : [p?.data as any];
    if (error) return setMsg(error.message);
    setBefore({ km: Number(v.data!.current_odometer), codes: [...new Set((d.data || []).map(x => x.fault_code as string).filter(Boolean))], plan: plans.filter(Boolean).map(x => sq ? x.name : x.name_en || x.name).join(', ') });
  })(); }, [order.id, order.vehicle_id, order.source_inspection_id, order.maintenance_plan_id]);

  const close = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('close_work_order', { p_order: order.id, p_codes: choice || null });
    setBusy(false);
    if (error) setMsg(error.message); else onClosed(choice === 'follow_up');
  };
  const fixed = (before?.codes || []).filter(c => !left.includes(c.toUpperCase()));
  const km = order.odometer_out;

  return <div className="quote-editor closing-panel">
    <strong>{sq ? 'Kontrolli përfundimtar' : 'Final check'}</strong>
    <p>{sq ? 'Kontrolloni punën, fotot dhe raportin më sipër. Pas mbylljes:' : 'Check the work, photos and report above. After closing:'}</p>
    {before && <ul>
      <li>{sq ? 'Kilometrazhi' : 'Mileage'}: <b>{km != null && km > before.km ? `${n(before.km)} → ${n(km)} km` : `${n(before.km)} km (${sq ? 'pa ndryshim' : 'no change'})`}</b>
        {km != null && km < before.km && <span role="alert"> · {sq ? `Kujdes: tekniku shkroi ${n(km)} km, më pak se kartela. Kontrollojeni.` : `Warning: the technician entered ${n(km)} km, less than the vehicle's record. Please check.`}</span>}</li>
      {fixed.length > 0 && <li>{sq ? 'Kode të rregulluara' : 'Codes fixed'}: <b>{fixed.join(', ')}</b></li>}
      {left.length > 0 && <li>{sq ? 'Kode të mbetura' : 'Codes remaining'}: <b>{left.join(', ')}</b></li>}
      {before.plan && <li>{sq ? 'Servisi i radhës shtyhet sipas planit' : 'Next service moves forward for the plan'}: <b>{before.plan}</b></li>}
      <li>{sq ? 'Puna ruhet te historiku i serviseve' : 'The job is saved in the service history'}</li>
      <li>{sq ? 'Automjeti bëhet' : 'The vehicle becomes'}: <b>{choice === 'follow_up' ? (sq ? 'Në pritje të ofertës' : 'Waiting for quote') : (sq ? 'Gati për dorëzim' : 'Ready for pickup')}</b> {sq ? '(nëse nuk ka punë tjetër të hapur)' : '(if it has no other open work)'}</li>
    </ul>}
    {left.length > 0 && <fieldset className="closing-choice"><legend>{sq ? 'Çfarë bëjmë me kodet e mbetura?' : 'What about the remaining codes?'}</legend>
      <label><input type="radio" name="codes" checked={choice === 'follow_up'} onChange={() => setChoice('follow_up')} />{sq ? 'Krijo një punë vijuese, si fazë e re e së njëjtës ofertë' : 'Create a follow-up job, as a new phase of the same quote'}</label>
      <label><input type="radio" name="codes" checked={choice === 'monitor'} onChange={() => setChoice('monitor')} />{sq ? 'Prano dhe monitoro: automjeti mund të përdoret' : 'Accept and monitor: the vehicle can be used'}</label>
    </fieldset>}
    {msg && <p role="alert">{sayError(msg, lang)}</p>}
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      <button type="button" className="primary-btn" disabled={saving || busy || !before || (left.length > 0 && !choice)} onClick={() => void close()}>{sq ? 'Mirato dhe mbyll' : 'Approve and complete'}</button>
      <button type="button" className="secondary-btn" disabled={saving || busy} onClick={onReturn}>{sq ? 'Ktheje për korrigjim' : 'Return for correction'}</button>
    </div>
  </div>;
}
