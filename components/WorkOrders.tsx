'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { OrderExtras } from './Extras';
import type { Lang } from '@/lib/i18n';
import { say, sayError, severityText } from '@/lib/language';

type Vehicle = {
  id: string | number;
  plate: string;
  make: string;
  model: string;
  km: number;
  customer: string;
};

type Technician = { id: string; full_name: string };
type Order = {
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
  technician_name: string | null;
  technician_notes: string | null;
  technician_submitted_at: string | null;
  vehicles: { registration: string; make: string; model: string } | null;
};

export default function WorkOrders({ lang, vehicles }: { lang: Lang; vehicles: Vehicle[] }) {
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
  const [findingsLoading, setFindingsLoading] = useState(false);
  const [findingsError, setFindingsError] = useState('');

  const [vehicleId, setVehicleId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [title, setTitle] = useState('');
  const [complaint, setComplaint] = useState('');
  const [priority, setPriority] = useState('info');
  const [visitType, setVisitType] = useState('diagnosis');
  const [appointment, setAppointment] = useState('');
  const [duration, setDuration] = useState('60');
  const [instructions, setInstructions] = useState('');
  const [checklistText, setChecklistText] = useState('');

  const openOrder = async (order: Order) => {
    setSelected(order);
    setSelectedAssignedTo(order.assigned_to || '');
    setInspectionFindings([]);
    setFindingsError('');
    setFindingsLoading(false);

    if (!order.source_inspection_id || !supabase) return;

    setFindingsLoading(true);
    const { data, error } = await supabase
      .from('inspection_results')
      .select('id,category,label,severity,comment')
      .eq('inspection_id', order.source_inspection_id)
      .eq('result', 'defect')
      .order('category', { ascending: true });

    if (error) setFindingsError(error.message);
    else setInspectionFindings((data || []) as { id: string; category: string; label: string; severity: string | null; comment: string | null }[]);

    setFindingsLoading(false);
  };

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');

    const [workResult, techResult] = await Promise.all([
      supabase.from('work_orders')
        .select('id,order_number,title,complaint,resolution,status,assigned_to,source_inspection_id,priority,appointment_at,visit_type,duration_minutes,procedure_instructions,checklist,odometer_in,odometer_out,labour_cost,parts_cost,technician_name,technician_notes,technician_submitted_at,vehicles!work_orders_vehicle_id_fkey(registration,make,model)')
        .order('created_at', { ascending: false }),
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
  }, []);

  useEffect(() => { void load(); }, [load]);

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
      setVisitType('diagnosis');
      setAppointment('');
      setDuration('60');
      setInstructions('');
      setChecklistText('');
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

    const { data, error: updateError } = await supabase
      .from('work_orders')
      .update({
        assigned_to: selectedAssignedTo,
        status: 'approved'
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
      setMessage(sq
        ? 'Urdhri u caktua dhe u miratua me sukses.'
        : 'Work order assigned and approved successfully.');
      setSelected(null);
      await load();
    }

    setSaving(false);
  };

  const reviewOrder = async (order: Order, complete: boolean) => {
    if (!supabase) return;
    setSaving(true);
    setError('');
    setMessage('');

    const update = complete
      ? { status: 'completed', completed_at: new Date().toISOString() }
      : { status: 'in_progress', technician_submitted_at: null };

    const { error: updateError } = await supabase
      .from('work_orders').update(update).eq('id', order.id);

    if (updateError) setError(updateError.message);
    else {
      setMessage(complete
        ? (sq ? 'Urdhri u mbyll.' : 'Work order completed.')
        : (sq ? 'Urdhri iu kthye teknikut për korrigjim.' : 'Work order returned to technician.'));
      setSelected(null);
      await load();
    }
    setSaving(false);
  };

  const statusLabel = (order: Order) => {
    if (order.technician_submitted_at) return sq ? 'Në shqyrtim' : 'Under review';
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

  return (
    <div className="work-orders-admin" style={{ display: 'grid', gap: 20 }}>
      <section className="panel" style={{ padding: 20 }}>
        <div className="panel-head">
          <div>
            <div className="eyebrow">KARVAN / {sq ? 'PUNISHTJA' : 'WORKSHOP'}</div>
            <h2>{sq ? 'Urdhra të punës' : 'Work orders'}</h2>
            <p>{sq ? 'Krijo, cakto dhe shqyrto punët e servisit.' : 'Create, assign and review workshop jobs.'}</p>
          </div>
          <button type="button" className="secondary-btn" onClick={() => void load()}>
            {sq ? 'Rifresko' : 'Refresh'}
          </button>
        </div>

        {error && <p className="form-error">{sayError(error, lang)}</p>}
        {message && <p className="form-success">{say(message, lang)}</p>}

        <form onSubmit={createOrder} style={{ display: 'grid', gap: 14, marginTop: 18 }}>
          <h3>{sq ? 'Urdhër i ri pune' : 'New work order'}</h3>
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

            <label style={labelStyle}>
              {sq ? 'Titulli i punës' : 'Job title'}
              <input style={inputStyle} value={title} onChange={e => setTitle(e.target.value)} required />
            </label>

            <label style={labelStyle}>
              {sq ? 'Lloji i vizitës' : 'Visit type'}
              <select style={inputStyle} value={visitType} onChange={e => setVisitType(e.target.value)}>
                <option value="diagnosis">{sq ? 'Diagnostikim' : 'Diagnosis'}</option>
                <option value="repair">{sq ? 'Riparim / servis' : 'Repair / service'}</option>
              </select>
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
            <textarea style={inputStyle} rows={4} value={checklistText} onChange={e => setChecklistText(e.target.value)} placeholder={sq ? 'Kontrollo frenat\nKontrollo vajin\nKontrollo gomat' : 'Check brakes\nCheck oil\nCheck tires'} required />
          </label>

          <div>
            <button className="primary-btn" type="submit" disabled={saving}>
              {saving ? (sq ? 'Duke ruajtur…' : 'Saving…') : (sq ? 'Krijo dhe cakto urdhrin' : 'Create and assign work order')}
            </button>
          </div>
        </form>
      </section>

      <section className="panel table-panel" style={{ padding: 20 }}>
        <div className="panel-head">
          <div>
            <h2>{sq ? 'Lista e urdhrave' : 'Work order list'}</h2>
            <p>{sq ? 'Urdhrat dhe gjendja e tyre aktuale.' : 'Orders and their current status.'}</p>
          </div>
        </div>

        {loading ? <p>{sq ? 'Duke ngarkuar…' : 'Loading…'}</p> :
          orders.length === 0 ? <p className="empty-note">{sq ? 'Nuk ka ende urdhra pune.' : 'No work orders yet.'}</p> :
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{sq ? 'Urdhri' : 'Order'}</th>
                  <th>{sq ? 'Automjeti' : 'Vehicle'}</th>
                  <th>{sq ? 'Puna' : 'Job'}</th>
                  <th>{sq ? 'Tekniku' : 'Technician'}</th>
                  <th>{sq ? 'Statusi' : 'Status'}</th>
                  <th>{sq ? 'Veprimi' : 'Action'}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(order => (
                  <tr key={order.id}>
                    <td>{order.order_number}</td>
                    <td>{order.vehicles?.registration || '—'}</td>
                    <td>{say(order.title, lang)}</td>
                    <td>{order.technician_name || '—'}</td>
                    <td>{statusLabel(order)}</td>
                    <td>
                      <button type="button" className="text-btn" onClick={() => { void openOrder(order); }}>
                        {sq ? 'Shiko' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        }
      </section>

      {selected && (
        <div role="dialog" aria-modal="true" style={{
          position: 'fixed', inset: 0, zIndex: 1000, background: '#0009',
          display: 'grid', placeItems: 'center', padding: 18
        }}>
          <section className="panel" style={{
            width: 'min(700px, 100%)', maxHeight: '90vh', overflowY: 'auto', padding: 22
          }}>
            <div className="panel-head">
              <div>
                <div className="eyebrow">{selected.order_number}</div>
                <h2>{say(selected.title, lang)}</h2>
                <p>{selected.vehicles?.registration || '—'} · {selected.technician_name || '—'}</p>
              </div>
              <button type="button" className="secondary-btn" onClick={() => setSelected(null)}>
                {sq ? 'Mbyll' : 'Close'}
              </button>
            </div>

            <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
              <p><strong>{sq ? 'Statusi:' : 'Status:'}</strong> {statusLabel(selected)}</p>
              {selected.source_inspection_id ? (
                <div>
                  <strong>{sq ? 'Gjetjet nga inspektimi:' : 'Inspection findings:'}</strong>
                  {findingsLoading ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p> : null}
                  {findingsError ? <p style={{ color: '#d66' }}>{sayError(findingsError, lang)}</p> : null}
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
                <p><strong>{sq ? 'Ankesa:' : 'Complaint:'}</strong> {say(selected.complaint, lang) || '—'}</p>
              )}
              {selected.source_inspection_id && <div style={{ whiteSpace: 'pre-line' }}><strong>{sq ? 'Raporti i plotë (defekte, DTC, pjesë):' : 'Full report (defects, DTC, parts):'}</strong><br />{say(selected.complaint, lang)}</div>}
              <OrderExtras key={selected.id} orderId={selected.id} inspectionId={selected.source_inspection_id} />
              <p><strong>{sq ? 'Udhëzimet:' : 'Instructions:'}</strong> {say(selected.procedure_instructions, lang) || '—'}</p>

              <p><strong>{sq ? 'Zgjidhja:' : 'Resolution:'}</strong> {selected.resolution || '—'}</p>
              <p><strong>{sq ? 'Shënimet e teknikut:' : 'Technician notes:'}</strong> {selected.technician_notes || '—'}</p>
              <p><strong>{sq ? 'Kilometrazhi në dalje:' : 'Odometer out:'}</strong> {selected.odometer_out ?? '—'}</p>
              <div>
                <strong>{sq ? 'Lista e kontrolleve:' : 'Checklist:'}</strong>
                <ul>
                  {(selected.checklist || []).map(item => (
                    <li key={item.id}>{item.done ? '✓' : '○'} {say(item.text, lang)}</li>
                  ))}
                </ul>
              </div>
              {selected.status === 'open' && (
                <div style={{ display: 'grid', gap: 10, padding: 14, border: '1px solid var(--border, #39433d)', borderRadius: 10 }}>
                  <strong>{sq ? 'Caktimi dhe miratimi' : 'Assignment and approval'}</strong>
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
                    disabled={saving || !selectedAssignedTo}
                    onClick={() => void approveOpenOrder(selected)}
                  >
                    {saving
                      ? (sq ? 'Duke ruajtur…' : 'Saving…')
                      : (sq ? 'Cakto dhe mirato' : 'Assign and approve')}
                  </button>
                </div>
              )}

              {selected.technician_submitted_at && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="primary-btn" disabled={saving} onClick={() => void reviewOrder(selected, true)}>
                    {sq ? 'Mirato dhe mbyll' : 'Approve and complete'}
                  </button>
                  <button type="button" className="secondary-btn" disabled={saving} onClick={() => void reviewOrder(selected, false)}>
                    {sq ? 'Ktheje për korrigjim' : 'Return for correction'}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

