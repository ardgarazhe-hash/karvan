'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { OrderExtras } from './Extras';
import { Evaluation, QuoteEditor, type Finding } from './OrderEvaluation';
import JobFiles from './JobFiles';
import JobParts from './JobParts';
import JobChecklist, { type CheckItem } from './JobChecklist';
import { X } from 'lucide-react';
import ClosingPanel from './ClosingPanel';
import PartsPause, { type Pause } from './PartsPause';
import ServiceVisit, { type Visit } from './ServiceVisit';
import { spotlight } from '@/lib/focus';
import type { Target } from '@/lib/tasks';
import { StageTrack, stageTone } from './VehicleStage';
import type { Lang } from '@/lib/i18n';
import { dateText, say, sayError, severityText, stageNext, stageText } from '@/lib/language';

// Ready-made checklists for a new order: Albanian name, English name, points.
const presets: [string, string, string[]][] = [
  ['Diagnozë', 'Diagnosis', ['Konfirmo ankesën dhe simptomat', 'Kryej kontrollin vizual', 'Kryej diagnostikimin elektronik', 'Regjistro kodet dhe matjet', 'Dokumento gjetjet dhe rekomandimet']],
  ['Riparim', 'Repair', ['Verifiko diagnozën dhe autorizimin', 'Kontrollo pjesët dhe materialet', 'Kryej ndërhyrjen sipas procedurës', 'Kryej testimin pas ndërhyrjes', 'Dokumento rezultatet dhe materialet']],
  ['Servis i rregullt', 'Regular service', ['Ndërro vajin dhe filtrin e vajit', 'Kontrollo filtrat e ajrit dhe karburantit', 'Kontrollo nivelet e lëngjeve', 'Kontrollo rripat dhe tubat', 'Rivendos treguesin e servisit']],
  ['Frenat', 'Brakes', ['Mat trashësinë e ferodove dhe disqeve', 'Kontrollo tubat dhe vajin e frenave', 'Kontrollo frenin e dorës', 'Testo frenimin në rrugë']],
  ['Gomat', 'Tyres', ['Mat thellësinë e gomave', 'Vendos presionin e duhur', 'Shtrëngo bulonat me çelës dinamometrik', 'Kontrollo balancimin dhe drejtimin']],
  ['Para dorëzimit', 'Before handover', ['Bëj një provë në rrugë', 'Kontrollo për rrjedhje', 'Fshi kodet dhe bëj raport të ri DTC', 'Pastro automjetin']]
];

type Vehicle = {
  id: string | number;
  plate: string;
  make: string;
  model: string;
  km: number;
  customer: string;
};

type Technician = { id: string; full_name: string };
type Order = Pause & Visit & {
  id: string;
  order_number: string;
  title: string;
  complaint: string | null;
  source_inspection_id: string | null;
  resolution: string | null;
  status: string;
  assigned_to: string | null;
  priority: string;
  appointment_at: string | null;
  visit_type: string;
  duration_minutes: number;
  procedure_instructions: string;
  checklist: { id: string; text: string; done: boolean }[];
  odometer_in: number | null;
  odometer_out: number | null;
  labour_cost: number;
  parts_cost: number;
  vehicle_id: string;
  parent_order_id: string | null;
  maintenance_plan_id: string | null;
  ready_at: string | null;
  handed_over_at: string | null;
  cancel_reason: string | null;
  evaluation: Finding[] | null;
  remaining_codes: string[] | null;
  technician_name: string | null;
  technician_notes: string | null;
  technician_submitted_at: string | null;
  vehicles: { registration: string; make: string; model: string; stage: string } | null;
};

type Group = 'you' | 'technician' | 'waiting' | 'done';
type Props = { lang: Lang; vehicles: Vehicle[]; target?: Target | null; onTargetDone?: () => void; onChanged?: () => void; onOpen: (target: Target) => void };

export default function WorkOrders({ lang, vehicles, target, onTargetDone, onChanged, onOpen }: Props) {
  const sq = lang === 'sq';
  const [orders, setOrders] = useState<Order[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Order | null>(null);
  const [selectedAssignedTo, setSelectedAssignedTo] = useState('');
  const [inspectionFindings, setInspectionFindings] = useState<{ id: string; category: string; label: string; severity: string | null; comment: string | null }[]>([]);
  const [watched, setWatched] = useState<{ id: string; label: string; comment: string | null; measurement: string | null }[]>([]);
  const [tab, setTab] = useState<Group>('you');
  const [query, setQuery] = useState('');
  const [findingsLoading, setFindingsLoading] = useState(false);
  const [findingsError, setFindingsError] = useState('');

  const [vehicleId, setVehicleId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [title, setTitle] = useState('');
  const [complaint, setComplaint] = useState('');
  const [priority, setPriority] = useState('info');
  const [visitType, setVisitType] = useState('repair');
  const [appointment, setAppointment] = useState('');
  const [duration, setDuration] = useState('60');
  const [instructions, setInstructions] = useState('');
  const [checklistText, setChecklistText] = useState('');
  const [plans, setPlans] = useState<{ id: string; name: string }[]>([]);
  const [planId, setPlanId] = useState('');
  const [showForm, setShowForm] = useState(false);
  // The client accepted, but the technician was not available: only the technician is missing.
  const accepted = (o: Order) => o.status === 'open' && quoted(o) && !!o.client_confirmed_at && (!o.planned_service || (!!o.planned_confirmed_at && o.appointment_state === 'confirmed')) && !['client', 'declined', 'quote', 'payment'].includes(o.vehicles?.stage || '');
  const road = (o: Order) => o.status === 'completed' ? (o.handed_over_at || !o.ready_at ? '' : 'ready') : o.status === 'cancelled' ? ''
    : o.technician_submitted_at ? 'final_check'
    : o.status === 'open' && ['client', 'declined', 'payment'].includes(o.vehicles?.stage || '') ? o.vehicles!.stage
    : o.parts_waiting_since || o.parts_missing || o.status === 'waiting_parts' ? 'parts' : accepted(o) ? 'repair' : o.status === 'open' ? (o.planned_service && o.appointment_sent_at && (o.appointment_state === 'proposed' || (!o.client_confirmed_at && o.appointment_state !== 'change')) ? 'client' : 'quote')
    : o.second_visit_at && new Date(o.second_visit_at) > new Date() ? 'visit' : o.visit_type === 'diagnosis' && !quoted(o) ? 'inspection' : 'repair';
  const group = (o: Order): Group => {
    const r = road(o);
    if (r === 'ready' || (o.status === 'cancelled' && o.ready_at && !o.handed_over_at && o.vehicles?.stage === 'ready')) return technicians.some(t => t.id === o.assigned_to) ? 'technician' : 'you';
    if (['completed', 'cancelled'].includes(o.status)) return 'done';
    if (accepted(o) || (o.planned_service && o.status === 'approved' && o.appointment_state === 'change')) return 'you';
    if (o.status === 'draft' || ['quote', 'payment', 'declined', 'final_check'].includes(r) || (r === 'parts' && !o.second_visit_at && !(o.parts_missing && !o.parts_waiting_since))) return 'you';
    return ['client', 'parts', 'visit'].includes(r) ? 'waiting' : 'technician';
  };
  // Orders from an inspection, their follow-ups and planned services need a quote and the client's answer.
  const quoted = (o: Order) => !!(o.source_inspection_id || o.parent_order_id || o.planned_service);

  useEffect(() => {
    setPlanId(''); setPlans([]);
    if (!vehicleId || !supabase) return;
    let current = true;
    void supabase.from('maintenance_plans').select('id,name').eq('vehicle_id', vehicleId).eq('active', true).order('name')
      .then(({ data, error }) => { if (!current) return; if (error) setError(error.message); setPlans(data || []); });
    return () => { current = false; };
  }, [vehicleId]);

  const openOrder = async (order: Order) => {
    setSelected(order);
    setSelectedAssignedTo(order.assigned_to || '');
    setInspectionFindings([]);
    setWatched([]);
    setFindingsError('');
    setFindingsLoading(false);

    if (!order.source_inspection_id || !supabase) return;

    setFindingsLoading(true);
    const { data, error } = await supabase
      .from('inspection_results')
      .select('id,category,label,severity,comment,result,measurement')
      .eq('inspection_id', order.source_inspection_id)
      .in('result', ['defect', 'watch'])
      .order('category', { ascending: true });

    if (error) setFindingsError(error.message);
    else {
      setInspectionFindings((data || []).filter(r => r.result === 'defect'));
      setWatched((data || []).filter(r => r.result === 'watch'));
    }

    setFindingsLoading(false);
  };

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');

    const [workResult, techResult] = await Promise.all([
      allRows(() => supabase!.from('work_orders')
        .select('id,order_number,title,complaint,resolution,status,assigned_to,source_inspection_id,priority,appointment_at,visit_type,duration_minutes,procedure_instructions,checklist,odometer_in,odometer_out,labour_cost,parts_cost,vehicle_id,parent_order_id,maintenance_plan_id,ready_at,handed_over_at,cancel_reason,parts_waiting_since,parts_missing,parts_note,second_visit_at,planned_service,planned_confirmed_at,appointment_state,appointment_sent_at,appointment_wish,appointment_note,client_confirmed_at,evaluation,remaining_codes,technician_name,technician_notes,technician_submitted_at,vehicles!work_orders_vehicle_id_fkey(registration,make,model,stage)', counted)
        .order('created_at', { ascending: false }).order('id')),
      supabase.from('profiles')
        .select('id,full_name')
        .eq('role', 'technician')
        .eq('active', true)
        .order('full_name')
    ]);

    if (workResult.error) setError(workResult.error.message);
    else setOrders((workResult.data || []) as unknown as Order[]);

    if (techResult.error) setError(techResult.error.message);
    else setTechnicians((techResult.data || []) as Technician[]);

    setLoading(false);
    return (workResult.data || []) as unknown as Order[];
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Opened from a notification: show the order at the step that needs work.
  useEffect(() => {
    if (target?.kind !== 'order') return;
    void load().then(list => {
      const order = list?.find(o => o.id === target.id);
      if (order) { void openOrder(order); if (target.focus) spotlight(`.order-window ${target.focus}`); }
      onTargetDone?.();
    });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selected) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(null); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [selected]);

  const refreshSelected = async () => {
    const list = await load();
    onChanged?.();
    setSelected(s => s && (list?.find(o => o.id === s.id) || null));
  };

  const createOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const checklist = checklistText.split('\n')
      .map(text => text.trim())
      .filter(Boolean)
      .map(text => ({ id: crypto.randomUUID(), text, done: false }));

    if (!vehicleId || !assignedTo || !title.trim() || !instructions.trim() || checklist.length === 0) {
      setError(sq
        ? 'Plotëso automjetin, teknikun, titullin, udhëzimet dhe të paktën një pikë kontrolli.'
        : 'Complete vehicle, technician, title, instructions and at least one checklist item.');
      return;
    }

    if (!supabase) return;

    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      setError(sq ? 'Sesioni ka përfunduar. Hyr përsëri.' : 'Session expired. Please sign in again.');
      setSaving(false);
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles').select('organization_id').eq('id', user.id).single();

    if (profileError || !profile?.organization_id) {
      setError(profileError?.message || 'Organization not found.');
      setSaving(false);
      return;
    }

    const vehicle = vehicles.find(v => String(v.id) === vehicleId);

    const { error: insertError } = await supabase.from('work_orders').insert({
      organization_id: profile.organization_id,
      vehicle_id: vehicleId,
      maintenance_plan_id: planId || null,
      order_number: `WO-${Date.now().toString()}`,
      title: title.trim(),
      complaint: complaint.trim() || null,
      priority,
      assigned_to: assignedTo,
      appointment_at: appointment ? new Date(appointment).toISOString() : null,
      visit_type: visitType,
      duration_minutes: Number(duration),
      procedure_instructions: instructions.trim(),
      checklist,
      odometer_in: vehicle?.km ?? null,
      status: 'approved',
      created_by: user.id,
      labour_cost: 0,
      parts_cost: 0,
      currency: 'EUR'
    });

    if (insertError) setError(insertError.message);
    else {
      setMessage(sq ? 'Urdhri i punës u krijua dhe iu caktua teknikut.' : 'Work order created and assigned.');
      setVehicleId('');
      setAssignedTo('');
      setTitle('');
      setComplaint('');
      setPriority('info');
      setVisitType('repair');
      setAppointment('');
      setDuration('60');
      setInstructions('');
      setChecklistText('');
      setShowForm(false);
      await load();
    }

    setSaving(false);
  };

  const approveOpenOrder = async (order: Order) => {
    if (!supabase) return;

    if (!selectedAssignedTo) {
      setError(sq
        ? 'Zgjidh një teknik aktiv para miratimit.'
        : 'Select an active technician before approval.');
      return;
    }

    setSaving(true);
    setError('');
    setMessage('');

    if (accepted(order)) {
      const { error: failed } = await supabase.rpc('approve_accepted_order', { p_order: order.id, p_technician: selectedAssignedTo });
      setSaving(false);
      if (failed) setError(failed.message); else await finish(sq ? 'Puna iu dërgua teknikut.' : 'The job was sent to the technician.');
      return;
    }

    const { data, error: updateError } = await supabase
      .from('work_orders')
      .update({
        assigned_to: selectedAssignedTo,
        // an order from an inspection waits for the client's answer
        ...(quoted(order) ? {} : { status: 'approved' })
      })
      .eq('id', order.id)
      .eq('status', 'open')
      .select('id')
      .maybeSingle();

    if (updateError || !data) {
      setError(updateError?.message || (sq
        ? 'Urdhri nuk u miratua. Rifresko listën dhe provo përsëri.'
        : 'The order was not approved. Refresh the list and try again.'));
    } else {
      setMessage(quoted(order)
        ? (sq ? 'Tekniku u ndryshua.' : 'Technician changed.')
        : (sq ? 'Urdhri u caktua dhe u miratua me sukses.' : 'Work order assigned and approved successfully.'));
      setSelected(quoted(order) ? { ...order, assigned_to: selectedAssignedTo } : null);
      await load();
    }

    setSaving(false);
  };

  const finish = async (text: string) => { setSelected(null); setMessage(text); await load(); onChanged?.(); };

  const returnOrder = async (order: Order) => {
    if (!supabase) return;
    setSaving(true); setError('');
    const { error } = await supabase.from('work_orders').update({ status: 'in_progress', technician_submitted_at: null }).eq('id', order.id);
    setSaving(false);
    if (error) { setSelected(null); setError(error.message); }
    else await finish(sq ? 'Urdhri iu kthye teknikut për korrigjim.' : 'Work order returned to technician.');
  };

  const cancelOrder = async (order: Order) => {
    const reason = window.prompt(sq ? 'Pse po anulohet ky urdhër?' : 'Why is this order being cancelled?');
    if (reason === null || !supabase) return;
    setSaving(true); setError('');
    const { error } = await supabase.rpc('cancel_work_order', { p_order: order.id, p_reason: reason });
    setSaving(false);
    if (error) { setSelected(null); setError(error.message); }
    else await finish(sq ? 'Urdhri u anulua.' : 'Order cancelled.');
  };

  const handOver = async (order: Order) => {
    if (!supabase || !window.confirm(sq ? 'Automjeti iu dorëzua klientit?' : 'Has the vehicle been handed over to the client?')) return;
    setSaving(true); setError('');
    const { error } = await supabase.rpc('hand_over_vehicle', { p_vehicle: order.vehicle_id });
    setSaving(false);
    if (error) { setSelected(null); setError(error.message); }
    else await finish(sq ? 'Automjeti u dorëzua.' : 'Vehicle handed over.');
  };

  const statusLabel = (order: Order) => {
    if (order.planned_service && order.status === 'open' && !order.planned_confirmed_at) return sq ? 'I planifikuar' : 'Planned';
    if ((order.parts_waiting_since || order.parts_missing) && order.status !== 'waiting_parts') return sq ? 'Në pritje të pjesëve' : 'Waiting for parts';
    if (road(order) === 'payment') return stageText('payment', lang);
    if (road(order) === 'visit') return sq ? 'Vizita e dytë' : 'Second visit';
    if (order.ready_at && !order.handed_over_at && order.vehicles?.stage === 'ready') return sq ? 'Gati për dorëzim' : 'Ready for pickup';
    if (order.technician_submitted_at && order.status === 'in_progress') return sq ? 'Kontrolli përfundimtar' : 'Final check';
    if (road(order) === 'inspection' && order.status === 'in_progress') return stageText('inspection', lang);
    const labels: Record<string, string> = {
      draft: sq ? 'Skicë' : 'Draft',
      open: sq ? 'Hapur' : 'Open',
      approved: sq ? 'Miratuar' : 'Approved',
      in_progress: sq ? 'Në proces' : 'In progress',
      waiting_parts: sq ? 'Në pritje të pjesëve' : 'Waiting for parts',
      completed: sq ? 'Përfunduar' : 'Completed',
      cancelled: sq ? 'Anuluar' : 'Cancelled'
    };
    return labels[order.status] || order.status;
  };

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '10px 12px', borderRadius: 8,
    border: '1px solid var(--border, #39433d)',
    background: 'var(--surface, #17221c)', color: 'inherit',
    font: 'inherit', minWidth: 0
  };

  const labelStyle: React.CSSProperties = {
    display: 'grid', gap: 6, fontSize: 13, fontWeight: 600
  };

  const tabs: [Group, string][] = [['you', sq ? 'Radha juaj' : 'Your turn'], ['technician', sq ? 'Te tekniku' : 'With technician'], ['waiting', sq ? 'Në pritje' : 'Waiting'], ['done', sq ? 'Të mbyllura' : 'Closed']];
  // A search looks in every group.
  // The name is stored when the job is approved; before that it comes from the assigned technician.
  const technicianOf = (o: Order) => o.technician_name || technicians.find(t => t.id === o.assigned_to)?.full_name || '';
  const shown = orders.filter(o => query.trim() ? `${o.vehicles?.registration} ${say(o.title, lang)} ${technicianOf(o)} ${o.order_number}`.toLowerCase().includes(query.trim().toLowerCase()) : group(o) === tab);

  return (
    <div className="work-orders-admin inspections">
      <div className="page-heading"><div><h1>{sq ? 'Urdhra pune' : 'Work orders'}</h1><p>{sq ? 'Krijo, cakto dhe shqyrto punët e servisit.' : 'Create, assign and review workshop jobs.'}</p></div>
        <button type="button" className="primary-btn add-order" onClick={() => { setError(''); setShowForm(true); }}>{sq ? '+ Urdhër i ri' : '+ New order'}</button></div>
      {error && !showForm && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
      {message && <p role="status" className="form-success">{say(message, lang)}</p>}
      <div className="order-filters">
        <div className="segments" role="group" aria-label={sq ? 'Filtri' : 'Filter'}>{tabs.map(([g, label]) =>
          <button type="button" key={g} aria-pressed={tab === g} onClick={() => setTab(g)}>{label} <b>{orders.filter(o => group(o) === g).length}</b></button>)}</div>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko targën, punën ose teknikun' : 'Search plate, job or technician'} aria-label={sq ? 'Kërko' : 'Search'} /></div>
      {loading && !orders.length ? <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>
        : !shown.length && <p className="panel empty">{query ? (sq ? 'Nuk u gjet asnjë urdhër.' : 'No orders found.') : tab === 'you' ? (sq ? 'Asgjë nuk pret për ju.' : 'Nothing is waiting for you.') : (sq ? 'Nuk ka urdhra këtu.' : 'No orders here.')}</p>}
      <div className="inspection-grid">{shown.map(order => { const items = (order.checklist || []) as CheckItem[], date = order.second_visit_at || order.appointment_at, stage = road(order); return <article key={order.id} id={`order-${order.id}`} className="panel inspection-card">
        <div className="vehicle-card-top"><span className={`status ${stageTone(stage) || 'waiting'}`}>{group(order) === 'you' && order.status === 'cancelled' ? (sq ? 'Gati për dorëzim' : 'Ready for pickup') : statusLabel(order)}</span><small>{order.order_number}</small></div>
        <h2>{order.vehicles?.registration || '—'}</h2><p>{order.vehicles?.make} {order.vehicles?.model}</p>
        <p><b>{say(order.title, lang)}</b></p>
        <small>{technicianOf(order) || (sq ? 'Pa teknik' : 'No technician')}{date && ` · ${dateText(new Date(date), lang, 'dateTime')}`}</small>
        {stage === 'parts' && <small className="late">{order.parts_note}{order.parts_missing ? `${order.parts_note ? ' · ' : ''}${sq ? 'Pjesët nuk janë në magazinë' : 'The parts are not in storage'}` : !order.second_visit_at && `${order.parts_note ? ' · ' : ''}${sq ? 'Pa datë vizite' : 'No visit date'}`}</small>}
        {group(order) === 'technician' && <span className="job-progress"><progress max={items.length || 1} value={items.filter(i => i.done).length} aria-label={sq ? 'Ecuria' : 'Progress'} /><small>{items.filter(i => i.done).length}/{items.length} {sq ? 'pika' : 'points'}</small></span>}
        <button type="button" className={`${tab === 'you' && !query ? 'primary-btn' : 'secondary-btn'} open-order`} onClick={() => void openOrder(order)}>{group(order) === 'you' ? (sq ? 'Hap hapin e radhës' : 'Open the next step') : (sq ? 'Shiko' : 'View')}</button>
      </article>; })}</div>

      {showForm && <div className="modal-backdrop"><div className="modal order-modal" role="dialog" aria-modal="true">
        <div className="modal-head"><h2>{sq ? 'Urdhër i ri pune' : 'New work order'}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setShowForm(false)}><X /></button></div>
        {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
        <form onSubmit={createOrder} className="order-form">
                    <div className="form-grid">
            <label style={labelStyle}>
              {sq ? 'Automjeti' : 'Vehicle'}
              <select style={inputStyle} value={vehicleId} onChange={e => setVehicleId(e.target.value)} required>
                <option value="">{sq ? 'Zgjidh automjetin' : 'Select vehicle'}</option>
                {vehicles.map(v => (
                  <option key={v.id} value={String(v.id)}>
                    {v.plate} — {v.make} {v.model}
                  </option>
                ))}
              </select>
            </label>

            <label style={labelStyle}>
              {sq ? 'Tekniku përgjegjës' : 'Assigned technician'}
              <select style={inputStyle} value={assignedTo} onChange={e => setAssignedTo(e.target.value)} required>
                <option value="">{sq ? 'Zgjidh teknikun' : 'Select technician'}</option>
                {technicians.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
              </select>
            </label>

            {plans.length > 0 && <label style={labelStyle}>
              {sq ? 'Plani i mirëmbajtjes (opsional)' : 'Maintenance plan (optional)'}
              <select style={inputStyle} value={planId} onChange={e => { const plan = plans.find(p => p.id === e.target.value); setPlanId(e.target.value); if (plan && !title.trim()) setTitle(plan.name); }}>
                <option value="">{sq ? 'Pa plan' : 'No plan'}</option>
                {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>}

            <label style={labelStyle}>
              {sq ? 'Titulli i punës' : 'Job title'}
              <input style={inputStyle} value={title} onChange={e => setTitle(e.target.value)} required />
            </label>

            <label style={labelStyle}>
              {sq ? 'Lloji i vizitës' : 'Visit type'}
              <select style={inputStyle} value={visitType} onChange={e => setVisitType(e.target.value)}>
                <option value="repair">{sq ? 'Riparim / servis' : 'Repair / service'}</option>
                <option value="diagnosis">{sq ? 'Diagnostikim' : 'Diagnosis'}</option>
              </select>
              {visitType === 'diagnosis' && <small className="muted">{sq ? 'Për listën e kontrollit dhe ofertën e klientit, krijoni një inspektim te Inspektimet.' : 'For the checklist and the client’s quote, create an inspection under Inspections.'}</small>}
            </label>

            <label style={labelStyle}>
              {sq ? 'Prioriteti' : 'Priority'}
              <select style={inputStyle} value={priority} onChange={e => setPriority(e.target.value)}>
                <option value="info">{sq ? 'Normal' : 'Normal'}</option>
                <option value="warning">{sq ? 'I lartë' : 'High'}</option>
                <option value="critical">{sq ? 'Kritik' : 'Critical'}</option>
              </select>
            </label>

            <label style={labelStyle}>
              {sq ? 'Data dhe ora e takimit' : 'Appointment date and time'}
              <input style={inputStyle} type="datetime-local" value={appointment} onChange={e => setAppointment(e.target.value)} />
            </label>

            <label style={labelStyle}>
              {sq ? 'Kohëzgjatja (minuta)' : 'Duration (minutes)'}
              <input style={inputStyle} type="number" min="15" max="600" step="15" value={duration} onChange={e => setDuration(e.target.value)} />
            </label>
          </div>

          <label style={labelStyle}>
            {sq ? 'Ankesa / kërkesa e klientit' : 'Customer complaint / request'}
            <textarea style={inputStyle} rows={2} value={complaint} onChange={e => setComplaint(e.target.value)} />
          </label>

          <label style={labelStyle}>
            {sq ? 'Udhëzime për teknikun' : 'Technician instructions'}
            <textarea style={inputStyle} rows={3} value={instructions} onChange={e => setInstructions(e.target.value)} required />
          </label>

          <label style={labelStyle}>
            {sq ? 'Lista e kontrolleve (një pikë për rresht)' : 'Checklist (one item per line)'}
            <span className="presets">{presets.map(([a, b, lines]) => <button type="button" className="secondary-btn" key={a} onClick={e => { e.preventDefault(); const have = checklistText.split('\n').map(x => x.trim()).filter(Boolean); setChecklistText([...have, ...lines.map(l => say(l, lang)).filter(l => !have.includes(l))].join('\n')); }}>+ {sq ? a : b}</button>)}</span>
            <textarea style={inputStyle} rows={4} value={checklistText} onChange={e => setChecklistText(e.target.value)} placeholder={sq ? 'Kontrollo frenat\nKontrollo vajin\nKontrollo gomat' : 'Check brakes\nCheck oil\nCheck tires'} required />
          </label>

          <div>
            <button className="primary-btn" type="submit" disabled={saving}>
              {saving ? (sq ? 'Duke ruajtur…' : 'Saving…') : (sq ? 'Krijo dhe cakto urdhrin' : 'Create and assign work order')}
            </button>
          </div>
        </form>
      </div></div>}

      {selected && (
        <div role="dialog" aria-modal="true" aria-label={selected.order_number} className="order-backdrop" onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}>
          <section className="panel order-window">
            <div className="panel-head order-head">
              <div>
                <h2>{selected.vehicles?.registration || '—'} <small>{selected.vehicles?.make} {selected.vehicles?.model}</small></h2>
                <p>{say(selected.title, lang)} · {selected.order_number} · {technicianOf(selected) || (sq ? 'Pa teknik' : 'No technician')}</p>
              </div>
              <button type="button" className="secondary-btn" onClick={() => setSelected(null)}>
                {sq ? 'Mbyll' : 'Close'}
              </button>
            </div>

            <div className="order-body">
              {quoted(selected) && !selected.planned_service && road(selected) ? <>
                <StageTrack stage={road(selected)} early={selected.status === 'open' && road(selected) !== 'payment'} />
                <p className="next-step"><b>{sq ? 'Hapi i radhës' : 'Next step'}</b> {accepted(selected) ? (sq ? 'Klienti e pranoi ofertën. Caktoni një teknik aktiv që puna të nisë.' : 'The client accepted the quote. Assign an active technician so the job can start.') : stageNext(road(selected), lang)}</p>
              </> : <p><strong>{sq ? 'Statusi:' : 'Status:'}</strong> {statusLabel(selected)}</p>}
              {selected.ready_at && !selected.handed_over_at && selected.vehicles?.stage === 'ready' &&
                <button type="button" className="secondary-btn hand-over" disabled={saving} onClick={() => void handOver(selected)}>{sq ? 'Automjeti u dorëzua' : 'Vehicle handed over'}</button>}
              <ServiceVisit key={`visit-${selected.id}-${selected.appointment_at}-${selected.appointment_state}-${selected.planned_confirmed_at}`} order={selected} onChanged={() => void refreshSelected()} />
              {selected.cancel_reason && <p><strong>{sq ? 'Arsyeja e anulimit:' : 'Cancellation reason:'}</strong> {selected.cancel_reason}</p>}
              {selected.technician_submitted_at && <dl className="order-section order-facts">
                <div><dt>{sq ? 'Zgjidhja' : 'Resolution'}</dt><dd>{selected.resolution || '—'}</dd></div>
                <div><dt>{sq ? 'Shënimet e teknikut' : 'Technician notes'}</dt><dd>{selected.technician_notes || '—'}</dd></div>
                <div><dt>{sq ? 'Kilometrazhi në dalje' : 'Odometer out'}</dt><dd>{selected.odometer_out ?? '—'}</dd></div>
              </dl>}
              {!!selected.remaining_codes?.length && <p><strong>{sq ? 'Kode të mbetura pas riparimit:' : 'Codes remaining after the repair:'}</strong> {selected.remaining_codes.join(', ')}</p>}
              {selected.technician_submitted_at && <>
                <JobFiles key={`files-${selected.id}`} order={selected} inspectionId={selected.source_inspection_id} editable={false} />
              </>}
              {selected.technician_submitted_at && selected.status === 'in_progress' && <ClosingPanel key={`close-${selected.id}`} order={selected} saving={saving}
                onReturn={() => void returnOrder(selected)}
                onClosed={followUp => void finish(followUp
                  ? (sq ? 'Puna u mbyll. Puna vijuese pret ofertën.' : 'Job closed. The follow-up job is waiting for a quote.')
                  : (sq ? 'Puna u mbyll. Automjeti është gati për dorëzim, nëse nuk ka punë tjetër.' : 'Job closed. The vehicle is ready for pickup, if it has no other work.'))} />}
              {(selected.parts_waiting_since || selected.second_visit_at) && <>
                <PartsPause key={`pause-${selected.id}-${selected.parts_waiting_since}-${selected.second_visit_at}-${selected.status}`} order={selected} admin onChanged={() => void refreshSelected()} />
              </>}
              {selected.source_inspection_id && selected.evaluation?.length ? null : selected.source_inspection_id ? (
                <div>
                  <strong>{sq ? 'Gjetjet nga inspektimi:' : 'Inspection findings:'}</strong>
                  {findingsLoading ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p> : null}
                  {findingsError ? <p style={{ color: 'var(--danger)' }}>{sayError(findingsError, lang)}</p> : null}
                  {!findingsLoading && !findingsError && inspectionFindings.length === 0 ? <p>{sq ? 'Nuk u gjetën defekte të lidhura.' : 'No linked defects found.'}</p> : null}
                  <ul>
                    {inspectionFindings.map(finding => (
                      <li key={finding.id}>
                        <strong>{say(finding.category, lang)} — {say(finding.label, lang)}</strong>
                        {finding.severity ? " · " + severityText(finding.severity, lang) : ""}
                        {finding.comment ? <div>{finding.comment}</div> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p><strong>{selected.planned_service ? (sq ? 'Shërbimet:' : 'Services:') : (sq ? 'Ankesa:' : 'Complaint:')}</strong> {selected.planned_service ? say(selected.complaint, lang).split('\n').join(' · ') : say(selected.complaint, lang) || '—'}</p>
              )}
              {quoted(selected) ? <>
                <Evaluation findings={selected.evaluation} />
                {road(selected) === 'payment' && <div className="parts-first"><span>{sq ? 'Klienti e pranoi ofertën. Puna i shkon teknikut sapo të paguhet, ose kur ta lejoni pa pagesë.' : 'The client accepted the quote. The job goes to the technician once it is paid, or when you let it go ahead.'}</span><button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'payments', id: selected.id })}>{sq ? 'Regjistro pagesën' : 'Record payment'}</button></div>}
                <QuoteEditor key={selected.id} order={selected} onChanged={held => { setSelected(null); setMessage(held ? (sq ? 'Oferta u pranua. Puna i shkon teknikut sapo të regjistroni pagesën.' : 'Quote accepted. The job goes to the technician as soon as you record the payment.') : sq ? 'Oferta u pranua. Puna iu dërgua teknikut.' : 'Quote accepted. The job was sent to the technician.'); void load(); }} onAdded={() => void refreshSelected()} onParts={() => onOpen({ kind: 'stock', id: selected.id, focus: 'requests' })} />
              </> : <OrderExtras key={selected.id} orderId={selected.id} />}
              {!selected.technician_submitted_at && <>
                <JobFiles key={`files-${selected.id}`} order={selected} inspectionId={selected.source_inspection_id} editable={false} />
              </>}
              {selected.status === 'open' && !(selected.planned_service && !selected.planned_confirmed_at) && (
                <div className="order-section assign-panel">
                  <strong>{quoted(selected) ? (sq ? 'Tekniku' : 'Technician') : (sq ? 'Caktimi dhe miratimi' : 'Assignment and approval')}</strong>
                  <label style={labelStyle}>
                    {sq ? 'Tekniku përgjegjës' : 'Assigned technician'}
                    <select
                      style={inputStyle}
                      value={selectedAssignedTo}
                      onChange={e => setSelectedAssignedTo(e.target.value)}
                    >
                      <option value="">{sq ? 'Zgjidh teknikun' : 'Select technician'}</option>
                      {technicians.map(t => (
                        <option key={t.id} value={t.id}>{t.full_name}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={saving || !technicians.some(t => t.id === selectedAssignedTo) || (quoted(selected) && !accepted(selected) && selectedAssignedTo === selected.assigned_to)}
                    onClick={() => void approveOpenOrder(selected)}
                  >
                    {saving
                      ? (sq ? 'Duke ruajtur…' : 'Saving…')
                      : accepted(selected) ? (sq ? 'Dërgoja punën teknikut' : 'Send the job to the technician') : quoted(selected) ? (sq ? 'Ndrysho teknikun' : 'Change technician') : (sq ? 'Cakto dhe mirato' : 'Assign and approve')}
                  </button>
                </div>
              )}

              {!selected.parts_waiting_since && !selected.second_visit_at && <>
                <PartsPause key={`pause-${selected.id}-${selected.parts_waiting_since}-${selected.second_visit_at}-${selected.status}`} order={selected} admin onChanged={() => void refreshSelected()} />
              </>}
              {selected.source_inspection_id && <details className="order-section"><summary>{sq ? 'Raporti i plotë (defekte, DTC, pjesë)' : 'Full report (defects, DTC, parts)'}</summary><p style={{ whiteSpace: 'pre-line' }}>{say(selected.complaint, lang)}</p></details>}
              {!!watched.length && <div className="order-section"><strong>{sq ? 'Për t’u ndjekur' : 'To monitor'}</strong><ul className="tick-list">{watched.map(w => <li key={w.id}><b>•</b><span>{say(w.label, lang)}{(w.measurement || w.comment) && <small className="tick-note">{[w.measurement, w.comment].filter(Boolean).join(' · ')}</small>}</span></li>)}</ul></div>}
              {selected.parts_missing && <div className="parts-first"><span>{sq ? 'Puna nuk mund të fillojë: pjesët nuk janë në magazinë. Hapet vetë sapo të mbërrijnë.' : 'The job cannot start: its parts are not in storage. It opens by itself as soon as they arrive.'}</span><button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'stock', id: selected.id, focus: 'need' })}>{sq ? 'Shiko pjesët' : 'See the parts'}</button></div>}
              <JobParts key={`parts-${selected.id}-${selected.status}`} orderId={selected.id} admin editable={!['completed', 'cancelled'].includes(selected.status)} />
              <details className="order-section" open={((selected.checklist || []) as CheckItem[]).some(i => i.state === 'problem' || i.note)}><summary>{sq ? 'Udhëzimet dhe lista e kontrolleve' : 'Instructions and checklist'}</summary>
                <p>{say(selected.procedure_instructions, lang) || '—'}</p>
                <JobChecklist items={(selected.checklist || []) as CheckItem[]} />
              </details>
              {!['completed', 'cancelled'].includes(selected.status) &&
                <button type="button" className="secondary-btn order-cancel" disabled={saving} onClick={() => void cancelOrder(selected)}>{sq ? 'Anulo urdhrin' : 'Cancel order'}</button>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

