'use client';
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Something that happened. Without amounts and client names: it is shown on a screen that anyone in the workshop can see. */
export type Update = { key: string; plate: string; what: string; at: string };
const DAYS = 7, SHOWN = 12;

async function loadUpdates(): Promise<Update[] | null> {
  const sb = supabase!, since = new Date(Date.now() - DAYS * 864e5).toISOString();
  const car = 'vehicles!work_orders_vehicle_id_fkey(registration)';
  const [jobs, checks, quotes, extras, visits, plans, reports, parts] = await Promise.all([
    sb.from('work_orders').select(`id,status,technician_submitted_at,completed_at,handed_over_at,${car}`)
      .or(`technician_submitted_at.gte.${since},completed_at.gte.${since},handed_over_at.gte.${since}`).order('updated_at', { ascending: false }).limit(SHOWN),
    sb.from('inspections').select('id,closed_at,vehicles(registration)').eq('status', 'closed').gte('closed_at', since).order('closed_at', { ascending: false }).limit(SHOWN),
    sb.from('quotes').select(`id,status,responded_at,work_orders!quotes_work_order_id_fkey(${car})`).in('status', ['accepted', 'declined']).gte('responded_at', since).order('responded_at', { ascending: false }).limit(SHOWN),
    sb.from('quote_additions').select(`id,status,responded_at,work_orders!quote_additions_work_order_id_fkey(${car})`).in('status', ['accepted', 'declined']).gte('responded_at', since).order('responded_at', { ascending: false }).limit(SHOWN),
    sb.from('visit_quotes').select('id,status,responded_at').in('status', ['accepted', 'declined']).gte('responded_at', since).order('responded_at', { ascending: false }).limit(SHOWN),
    sb.from('service_approvals').select('id,status,responded_at,vehicles(registration)').in('status', ['accepted', 'declined']).gte('responded_at', since).order('responded_at', { ascending: false }).limit(SHOWN),
    sb.from('driver_reports').select('id,can_drive,created_at,vehicles(registration)').gte('created_at', since).order('created_at', { ascending: false }).limit(SHOWN),
    sb.from('stock_movements').select('id,created_at,parts(name)').eq('kind', 'receive').gte('created_at', since).order('created_at', { ascending: false }).limit(SHOWN),
  ]);
  if ([jobs, checks, quotes, extras, visits, plans, reports, parts].some(r => r.error)) return null;
  const list: Update[] = [];
  const add = (id: string, what: string, at: string | null, plate = '') => { if (at && at >= since.slice(0, 10)) list.push({ key: `${id}:${what}`, plate, what, at }); };
  const plate = (x: any) => (x?.vehicles?.registration || '') as string;
  for (const x of (jobs.data || []) as any[]) {
    add(x.id, 'submitted', x.technician_submitted_at, plate(x));
    if (x.status === 'completed') add(x.id, 'closed', x.completed_at, plate(x));
    add(x.id, 'handed_over', x.handed_over_at, plate(x));
  }
  for (const x of (checks.data || []) as any[]) add(x.id, 'inspected', x.closed_at, plate(x));
  for (const x of (quotes.data || []) as any[]) add(x.id, `quote_${x.status}`, x.responded_at, plate(x.work_orders));
  for (const x of (extras.data || []) as any[]) add(x.id, `extra_${x.status}`, x.responded_at, plate(x.work_orders));
  for (const x of (visits.data || []) as any[]) add(x.id, `visit_${x.status}`, x.responded_at);
  for (const x of (plans.data || []) as any[]) add(x.id, `plan_${x.status}`, x.responded_at, plate(x));
  for (const x of (reports.data || []) as any[]) add(x.id, x.can_drive ? 'reported' : 'reported_stop', x.created_at, plate(x));
  for (const x of (parts.data || []) as any[]) add(x.id, 'received', x.created_at, x.parts?.name || '');
  return list.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, SHOWN);
}

/** The latest events of the workshop, read again every minute and when the next steps change ("version"). */
export function useUpdates(version: string) {
  const [updates, setUpdates] = useState<Update[]>([]);
  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    // After a failed request the last list stays; the track itself says when the connection is lost.
    const load = () => void loadUpdates().catch(() => null).then(next => { if (alive && next) setUpdates(next); });
    load();
    const timer = setInterval(load, 60000);
    return () => { alive = false; clearInterval(timer); };
  }, [version]);
  return updates;
}
