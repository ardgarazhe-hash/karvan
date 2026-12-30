'use client';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { supabase } from './supabase';
import { allRows, counted } from './rows';
import type { Alert } from './db';
import type { JobPart } from './stock';
import type { Charge } from './payments';

/** Where a notification leads: the record, and the part of it to work on. */
export const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export type Target = { kind: 'order' | 'inspection' | 'assign' | 'vehicle' | 'plans' | 'stock' | 'quotes' | 'payments' | 'settings'; id: string; focus?: string };
/** One next step. "mine" means the signed-in person has to act; the others are for information. */
export type Task = { key: string; vehicleId: string; plate: string; step: string; detail?: string; mine: boolean; ring: boolean; target: Target };

/** Plans, planned services and visits have a window of their own in the notifications. */
export const isPlanned = (t: Task) => /^(plan|service_|visit_(send|client|change|confirmed|missed|waiting|quote)|payment_waiting)/.test(t.step);

// Planned services are also prepared every morning by the database; this covers projects without that timer.
let lastRun = 0;
let missed = 0;
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; };

async function loadTasks(admin: boolean): Promise<Task[] | null> {
  const sb = supabase!;
  if (Date.now() - lastRun > 36e5) { lastRun = Date.now(); await sb.rpc('run_service_plans'); }
  const [w, i, q, v, e, z] = await Promise.all([
    sb.from('work_orders').select('id,vehicle_id,status,assigned_to,appointment_at,technician_submitted_at,ready_at,handed_over_at,source_inspection_id,parent_order_id,parts_waiting_since,parts_missing,second_visit_at,extended_at,planned_service,visit_type,planned_confirmed_at,appointment_state,appointment_sent_at,appointment_wish,client_confirmed_at,labour_cost,parts_cost,vehicles!work_orders_vehicle_id_fkey(registration,stage)')
      .or('status.not.in.(completed,cancelled),and(ready_at.not.is.null,handed_over_at.is.null)').order('created_at', { ascending: false }),
    sb.from('inspections').select('id,vehicle_id,performed_by,visit_waiting,payment_waiting,visit_at,vehicles(registration)').neq('status', 'closed'),
    admin ? allRows(() => sb.from('quotes').select('id,work_order_id,status,total,expires_at', counted).neq('status', 'replaced').order('created_at', { ascending: false }).order('id')) : null,
    admin ? sb.from('vehicles').select('id,registration,stage,stage_detail').in('stage', ['codes', 'unrepaired']).not('status', 'in', '(inactive,sold)') : null,
    admin ? allRows(() => sb.from('quote_additions').select('id,work_order_id,status,total,expires_at,created_at,responded_at', counted).neq('status', 'withdrawn').order('number', { ascending: false }).order('id')) : null,
    admin ? sb.from('visit_quotes').select('id,status,expires_at,created_at,customers(name)').in('status', ['sent', 'declined']) : null,
  ]);
  if (w.error || i.error || q?.error || v?.error || e?.error || z?.error) return null;
  const tasks: Task[] = [];
  if (admin) { // faults of the app itself, also extra information
    const faults = await sb.from('app_errors').select('id,first_at').is('solved_at', null).order('first_at', { ascending: false }).limit(1);
    for (const x of faults.data || []) tasks.push({ key: `${x.id}:app_error`, vehicleId: '', plate: 'KARVAN', step: 'app_error', detail: x.first_at, mine: true, ring: true, target: { kind: 'settings', id: '', focus: '.app-errors' } });
  }
  const active = admin ? await sb.from('profiles').select('id').eq('role', 'technician').eq('active', true) : null;
  const working = (id: string | null) => !!id && (!active?.data || active.data.some(x => x.id === id)); // can still act on the job
  const today = endOfToday();

  // Stock is extra information: the job steps still show if it cannot be read.
  const [needed, late, asked, unpaid] = admin ? await Promise.all([sb.rpc('job_parts_status'), sb.from('part_orders').select('id,supplier,expected_at').eq('status', 'ordered').lt('expected_at', localDate()),
    allRows(() => sb.from('job_parts').select('id,work_order_id,confirmed_at,priority,work_orders!inner(status)', counted).or('confirmed_at.is.null,and(approved_at.is.null,client_state.is.null)').not('work_orders.status', 'in', '(completed,cancelled)').order('id')), sb.rpc('payments_overview')]) : [null, null, null, null];
  const blocking = ((unpaid?.data || []) as Charge[]).filter(c => c.blocking); // accepted work that waits for its payment
  const requests = new Set((asked?.data || []).filter((x: any) => !x.confirmed_at).map((x: any) => x.work_order_id as string)); // parts that wait for price and availability
  const urgent = new Set((asked?.data || []).filter((x: any) => !x.confirmed_at && x.priority === 'urgent').map((x: any) => x.work_order_id as string));
  const offers = new Set((asked?.data || []).filter((x: any) => x.confirmed_at).map((x: any) => x.work_order_id as string)); // confirmed during the repair, the client was not asked yet
  const needs = ((needed?.data || []) as JobPart[]).filter(n => n.counted && n.state !== 'used');
  for (const o of (late?.data || []) as any[])
    tasks.push({ key: `${o.id}:delivery_late:${o.expected_at}`, vehicleId: '', plate: o.supplier, step: 'delivery_late', detail: `${o.expected_at}T12:00:00`, mine: true, ring: true, target: { kind: 'stock', id: o.id, focus: 'incoming' } });
  for (const id of new Set(needs.filter(n => ['unlinked', 'to_order'].includes(n.state) && !(asked?.data || []).some((x: any) => x.id === n.id)).map(n => n.work_order_id))) {
    const first = needs.find(n => n.work_order_id === id)!;
    tasks.push({ key: `${id}:order_parts`, vehicleId: '', plate: first.plate, step: 'order_parts', mine: true, ring: true, target: { kind: 'stock', id, focus: 'need' } });
  }

  // Maintenance plans: review, then the client's approval. Extra information too.
  const [programs, approvals] = admin ? await Promise.all([allRows(() => sb.from('service_programs').select('vehicle_id,status,last_error,vehicles(registration,status)', counted).neq('status', 'paused').order('vehicle_id')),
    allRows(() => sb.from('service_approvals').select('id,vehicle_id,status,valid_until', counted).neq('status', 'replaced').order('created_at', { ascending: false }).order('id'))]) : [null, null];
  // One failed request must not look like "not approved", or like a step that is over: keep the last list and ask again.
  if ([needed, late, asked, unpaid, programs, approvals].some(r => r?.error)) { if (missed++ < 3) return null; } else missed = 0;
  const known = !approvals?.error;
  const approval = (vehicle: string) => (approvals?.data || []).find((x: any) => x.vehicle_id === vehicle) as any;
  for (const p of (programs?.data || []) as any[]) {
    if (!known || !p.vehicles || ['inactive', 'sold'].includes(p.vehicles.status)) continue;
    const a = approval(p.vehicle_id), good = a?.status === 'accepted' && a.valid_until >= localDate();
    const step = p.status === 'review' ? 'plan_review' : p.last_error ? 'plan_error' : good ? '' : a?.status === 'sent' ? 'plan_client' : a?.status === 'declined' ? 'plan_declined' : 'plan_send';
    if (step) tasks.push({ key: `${p.vehicle_id}:${step}`, vehicleId: p.vehicle_id, plate: p.vehicles.registration, step, mine: !['plan_client', 'plan_declined'].includes(step), ring: step !== 'plan_client', target: { kind: 'plans', id: p.vehicle_id } });
  }

  // Phase 1 of a quote: the visit. The key holds the version, so a new answer rings again.
  for (const x of (z?.data || []) as any[]) {
    const step = x.status === 'declined' ? 'visit_quote_declined' : new Date(x.expires_at) < new Date() ? 'visit_quote_expired' : 'visit_quote_client', mine = step !== 'visit_quote_client';
    tasks.push({ key: `${x.id}:${step}:${x.created_at}`, vehicleId: '', plate: x.customers?.name || '—', step, detail: mine ? undefined : x.expires_at, mine, ring: mine, target: { kind: 'quotes', id: x.id } });
  }

  for (const c of blocking) {
    const o = ((w.data || []) as any[]).find(x => x.id === c.order_id);
    tasks.push({ key: `${c.id}:payment`, vehicleId: o?.vehicle_id || '', plate: c.kind === 'visit' ? c.customer || '—' : c.plates[0] || '—', step: 'payment', mine: true, ring: true, target: { kind: 'payments', id: c.id } });
  }

  for (const o of (w.data || []) as any[]) {
    const add = (step: string, mine: boolean, focus: string, detail?: string, ring = mine, kind: Target['kind'] = 'order') =>
      tasks.push({ key: `${o.id}:${step}`, vehicleId: o.vehicle_id, plate: o.vehicles?.registration || '—', step, detail, mine, ring, target: { kind, id: o.id, focus } });
    const visit = o.second_visit_at && new Date(o.second_visit_at);

    if (['completed', 'cancelled'].includes(o.status)) {
      // The technician confirms the hand-over; the admin only when nobody else can.
      if (o.vehicles?.stage === 'ready' && !tasks.some(t => ['ready', 'ready_wait'].includes(t.step) && t.vehicleId === o.vehicle_id)) { const own = !admin || !working(o.assigned_to); add(own ? 'ready' : 'ready_wait', own, '.hand-over'); }
      continue;
    }
    if (o.status === 'draft') { if (admin) add('assign', true, '', o.appointment_at, true, 'assign'); continue; }
    if (o.status !== 'open' && requests.has(o.id)) add(urgent.has(o.id) ? 'confirm_urgent' : 'confirm_parts', true, 'requests', undefined, true, 'stock');
    if (o.status !== 'open' && offers.has(o.id)) add('extra_send', true, '.quote-additions');
    const extras = ((e?.data || []) as any[]).filter(x => x.work_order_id === o.id), extra = extras[0];
    if (extra?.status === 'sent') {
      const over = new Date(extra.expires_at) < new Date();
      add(over ? 'extra_expired' : 'extra_client', over, '.quote-additions', extra.expires_at);
      if (o.technician_submitted_at) continue; // the job cannot be closed before the answer
    } else if (extra?.status === 'declined' && !o.technician_submitted_at) add('extra_declined', false, '.quote-additions', extra.responded_at, true);
    if (o.technician_submitted_at) { add('final_check', admin, admin ? '.closing-panel' : ''); continue; }

    // A planned service becomes a job only after the admin and then the client have confirmed it.
    if (o.planned_service && o.status === 'open' && !o.planned_confirmed_at) { if (admin) add('plan_confirm', true, '.visit-panel', o.appointment_at || undefined); continue; }
    if (o.planned_service && o.status === 'approved' && o.appointment_state !== 'confirmed' && !admin) continue;
    // The client's appointment for a planned service. The date is part of the key: a new time is a new notification.
    if (o.planned_service && ['open', 'approved'].includes(o.status) && o.appointment_at && !o.parts_waiting_since && !visit) {
      const at = new Date(o.appointment_at), start = new Date(); start.setHours(0, 0, 0, 0);
      const book = (step: string, mine: boolean, ring: boolean, detail = o.appointment_at) => tasks.push({ key: `${o.id}:${step}:${detail}`, vehicleId: o.vehicle_id, plate: o.vehicles?.registration || '—', step, detail: detail || undefined, mine, ring, target: { kind: 'order', id: o.id, focus: admin ? '.visit-panel' : '.technician-detail' } });
      if (at < start) { if (admin) { book('visit_missed', true, true); continue; } }
      else if (o.appointment_state === 'confirmed') book('visit_confirmed', false, true);
      else if (!admin) book('planned', false, true);
      else if (o.appointment_state === 'change') book('visit_change', true, true, o.appointment_wish || '');
      else if (o.appointment_sent_at) book('visit_client', false, false);
      else book('visit_send', true, true);
      if (o.status === 'open') {
        if (o.client_confirmed_at) { if (o.appointment_state === 'confirmed') add('approve', true, '.assign-panel'); continue; }
        if (!known || approval(o.vehicle_id)?.status === 'sent' || (!o.appointment_sent_at && o.appointment_state === 'proposed')) continue; // the same message asks for the approval
      } else if (at > today) continue;
    }

    if (o.parts_missing && !o.parts_waiting_since) { // opens by itself when the parts are in storage; ordering them is a step of its own
      add('parts', false, admin ? '.job-parts' : '.technician-detail');
      continue;
    }
    if (o.parts_waiting_since) {
      const own = needs.filter(n => n.work_order_id === o.id);
      const here = own.length > 0 && own.every(n => n.state === 'in_stock');
      if (!visit && here) add('parts_ready', true, '.parts-panel');
      else if (!visit) add('visit_date', admin, '.parts-panel');
      else if (visit <= today) add('visit_today', true, '.parts-panel', o.second_visit_at);
      else if (here) add('parts_here', true, '.parts-panel', o.second_visit_at);
      else add('parts', false, '.parts-panel', o.second_visit_at);
    } else if (visit && visit > today) add('visit_later', false, '.parts-panel', o.second_visit_at);

    if (o.status === 'open') {
      if (!admin || blocking.some(c => c.order_id === o.id && c.kind === 'repair')) continue;
      if (!o.source_inspection_id && !o.parent_order_id && !o.planned_service) { add('approve', true, '.assign-panel'); continue; }
      const quote = (q?.data || []).find((x: any) => x.work_order_id === o.id) as any;
      if (quote?.status === 'sent') {
        if (new Date(quote.expires_at) < new Date()) add('expired', true, '.quote-editor'); else add('client', false, '.quote-editor', quote.expires_at);
      } else if (requests.has(o.id)) add(urgent.has(o.id) ? 'confirm_urgent' : 'confirm_parts', true, 'requests', undefined, true, 'stock');
      else if (o.client_confirmed_at && (!quote || (quote.status === 'accepted' && Number(quote.total) + extras.filter(x => x.status === 'accepted').reduce((n, x) => n + Number(x.total), 0) + 0.005 >= Number(o.labour_cost) + Number(o.parts_cost)))) {
        add('accepted', true, '.assign-panel'); // accepted, but the technician was not available
      } else add(quote?.status === 'declined' ? 'declined' : 'quote', true, '.quote-editor');
    } else if (!o.parts_waiting_since && !(visit && visit > today)) {
      if (o.status === 'approved' && o.appointment_at && new Date(o.appointment_at) > today) add('planned', false, '', o.appointment_at, !admin);
      else if (!admin && o.extended_at) tasks.push({ key: `${o.id}:extra_accepted:${o.extended_at}`, vehicleId: o.vehicle_id, plate: o.vehicles?.registration || '—', step: 'extra_accepted', mine: true, ring: true, target: { kind: 'order', id: o.id, focus: '.technician-detail' } });
      else add(o.status === 'approved' ? 'approved' : o.planned_service ? 'servicing' : o.visit_type === 'diagnosis' && !o.source_inspection_id && !o.parent_order_id ? 'checking' : 'repair', !admin, admin ? '' : '.technician-detail', undefined, !admin || o.status === 'approved');
    }
  }
  for (const x of (i.data || []) as any[]) {
    if (x.visit_waiting) { // the visit itself is the admin's notification
      if (!admin && x.performed_by) tasks.push({ key: `${x.id}:visit_waiting`, vehicleId: x.vehicle_id, plate: x.vehicles?.registration || '—', step: 'visit_waiting', detail: x.visit_at || undefined, mine: false, ring: false, target: { kind: 'inspection', id: x.id } });
      continue;
    }
    if (x.payment_waiting && (x.performed_by || !admin)) { // the payment is the admin's notification
      if (!admin && x.performed_by) tasks.push({ key: `${x.id}:payment_waiting`, vehicleId: x.vehicle_id, plate: x.vehicles?.registration || '—', step: 'payment_waiting', detail: x.visit_at || undefined, mine: false, ring: false, target: { kind: 'inspection', id: x.id } });
      continue;
    }
    if (!admin && !x.performed_by) continue;
    const step = x.performed_by ? 'inspection' : 'inspector';
    tasks.push({ key: `${x.id}:${step}`, vehicleId: x.vehicle_id, plate: x.vehicles?.registration || '—', step, mine: admin ? !x.performed_by : true, ring: admin ? !x.performed_by : true,
      target: { kind: 'inspection', id: x.id } });
  }
  // Also extra information. A technician sees reports of the vehicles assigned to them.
  const said = await sb.from('driver_reports').select('id,vehicle_id,inspection_id,can_drive,created_at,vehicles(registration)').is('handled_at', null).order('created_at', { ascending: false });
  for (const x of (said.data || []) as any[]) {
    if (!admin && !x.inspection_id) continue;
    tasks.push({ key: `${x.id}:driver_report:${x.inspection_id ? 'inspection' : ''}`, vehicleId: x.vehicle_id, plate: x.vehicles?.registration || '—', step: x.can_drive ? 'driver_report' : 'driver_stop', detail: x.created_at, mine: !admin || !x.inspection_id, ring: true,
      target: x.inspection_id ? { kind: 'inspection', id: x.inspection_id } : { kind: 'vehicle', id: x.vehicle_id, focus: '.driver-reports' } });
  }
  for (const x of (v?.data || []) as any[])
    tasks.push({ key: `${x.id}:${x.stage}`, vehicleId: x.id, plate: x.registration, step: x.stage, detail: x.stage === 'codes' ? x.stage_detail : undefined, mine: true, ring: true, target: { kind: 'vehicle', id: x.id, focus: '.stage-panel' } });
  return tasks;
}

/** The next steps of every job, checked again every 20 seconds and when the window is opened. */
export function useTasks(role: string | null, section: string, services: Alert[]) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [checkedAt, setCheckedAt] = useState(0); // the last time the database answered
  const active = !!role && role !== 'viewer';
  const asked = useRef(0), shown = useRef(0);
  const refresh = useCallback(async () => {
    if (!active || !supabase) return;
    const turn = ++asked.current;
    const next = await loadTasks(role !== 'technician').catch(() => null);
    // Two checks can overlap: an older answer that arrives last never replaces a newer one.
    if (next && turn > shown.current) { shown.current = turn; setTasks(next); setCheckedAt(Date.now()); }
  }, [active, role]);
  useEffect(() => { void refresh(); }, [refresh, section]);
  useEffect(() => {
    const visible = () => { if (!document.hidden) void refresh(); };
    // Hidden tabs keep checking too, so the sound still works when another window is in front.
    const timer = setInterval(() => void refresh(), 20000);
    document.addEventListener('visibilitychange', visible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [refresh]);

  const all = useMemo(() => tasks && [...tasks, ...(role === 'technician' ? [] : services.filter(a => ['overdue', 'soon', 'km_overdue', 'km_soon'].includes(a.kind)).map((a): Task => {
    const late = a.kind.includes('overdue');
    return { key: `service:${a.key}:${late}`, vehicleId: '', plate: a.plate, step: late ? 'service_overdue' : 'service_soon', detail: a.text, mine: late, ring: late, target: { kind: 'plans', id: a.vehicleId || '' } };
  }))], [tasks, services, role]);
  return { tasks: all, refresh, checkedAt };
}
