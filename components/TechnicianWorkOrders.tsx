'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { CheckCircle2, ClipboardCheck, Clock, Send, Wrench } from 'lucide-react';
import type { Lang } from '@/lib/i18n';
import { dateText, say, sayError } from '@/lib/language';

type ChecklistItem = { id: string; text: string; done: boolean };
type Order = {
  id: string;
  order_number: string;
  title: string;
  complaint: string | null;

  resolution: string | null;
  status: string;
  appointment_at: string | null;
  visit_type: string | null;
  procedure_instructions: string | null;
  checklist: ChecklistItem[] | null;
  technician_notes: string | null;
  technician_submitted_at: string | null;
  odometer_out: number | null;
  vehicle_id: string;
  vehicles: { registration: string; make: string; model: string } | null;
};

export default function TechnicianWorkOrders({ lang }: { lang: Lang }) {
  const sq = lang === 'sq';
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);

  const [resolution, setResolution] = useState('');
  const [notes, setNotes] = useState('');
  const [odometer, setOdometer] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    if (!supabase) { setError('Lidhja me databazën nuk është konfiguruar.'); setLoading(false); return; }
    const { data, error: e } = await supabase
      .from('work_orders')
      .select('id,order_number,title,complaint,resolution,status,appointment_at,visit_type,procedure_instructions,checklist,technician_notes,technician_submitted_at,odometer_out,vehicle_id,vehicles!work_orders_vehicle_id_fkey(registration,make,model)')
      .order('appointment_at', { ascending: true, nullsFirst: false });

    console.log(
      '[KARVAN technician work orders]',
      'error=' + (e?.message || 'none'),
      'count=' + (data?.length ?? 0),
      'orders=' + (data || []).map(order => order.order_number + ' [' + order.status + ']').join(' ; ')
    );

    if (e) {
      setError(e.message);
      setOrders([]);
    } else {
      setOrders((data || []) as unknown as Order[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openOrder = (order: Order) => {
    setSelected(order);

    setResolution(order.resolution || '');
    setNotes(order.technician_notes || '');
    setOdometer(order.odometer_out == null ? '' : String(order.odometer_out));
    setNotice('');
    setError('');
  };

  const updateOrder = async (submit = false) => {
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    setNotice('');

    const checklist = selected.checklist || [];
    if (submit && (!checklist.length || checklist.some(item => !item.done))) {
      setError(sq ? 'Plotëso të gjitha detyrat e listës së kontrollit.' : 'Complete every checklist item first.');
      setSaving(false);
      return;
    }

    const payload: Record<string, unknown> = {

      resolution,
      technician_notes: notes,
      odometer_out: odometer.trim() ? Number(odometer) : null,
      status: selected.status === 'approved' ? 'in_progress' : selected.status,
    };

    if (submit) payload.technician_submitted_at = new Date().toISOString();

    if (!supabase) { setError("Lidhja me databazën nuk është konfiguruar."); return; }

    const { error: e } = await supabase
      .from('work_orders')
      .update(payload)
      .eq('id', selected.id);

    if (e) {
      setError(e.message);
      setSaving(false);
      return;
    }

    setNotice(submit
      ? (sq ? 'Puna u dërgua për shqyrtim.' : 'Work submitted for review.')
      : (sq ? 'Ndryshimet u ruajtën.' : 'Changes saved.'));
    setSaving(false);
    await load();
    if (submit) setSelected(null);
    else {
      const refreshed = orders.find(o => o.id === selected.id);
      if (refreshed) setSelected({ ...refreshed, resolution, technician_notes: notes, odometer_out: odometer ? Number(odometer) : null });
    }
  };

  const toggleItem = async (itemId: string) => {
    if (!selected || selected.technician_submitted_at) return;
    const checklist = (selected.checklist || []).map(item =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    if (!supabase) { setError("Lidhja me databazën nuk është konfiguruar."); return; }
    const { error: e } = await supabase
      .from('work_orders')
      .update({
        checklist,
        status: selected.status === 'approved' ? 'in_progress' : selected.status,
      })
      .eq('id', selected.id);

    if (e) {
      setError(e.message);
      return;
    }
    setSelected({ ...selected, checklist, status: selected.status === 'approved' ? 'in_progress' : selected.status });
    setOrders(current => current.map(o => o.id === selected.id ? { ...o, checklist } : o));
  };

  const dateLabel = (value: string | null) => value
    ? dateText(new Date(value), lang, 'dateTime')
    : (sq ? 'Pa orar' : 'Not scheduled');

  if (loading) return <div className="panel"><p>{sq ? 'Duke ngarkuar porositë...' : 'Loading work orders...'}</p></div>;

  return (
    <div className="technician-workspace">
      <div className="panel table-panel">
        <div className="panel-head">
          <div>
            <h2>{sq ? 'Punët e mia' : 'My assigned work'}</h2>
            <p>{sq ? 'Porositë e caktuara për ju' : 'Work orders assigned to you'}</p>
          </div>
          <button className="secondary-btn" onClick={() => void load()}>{sq ? 'Rifresko' : 'Refresh'}</button>
        </div>
        {error && <p className="form-error">{sayError(error, lang)}</p>}
        {notice && <p className="form-success">{say(notice, lang)}</p>}
        {orders.length === 0 ? (
          <p className="empty-note">{sq ? 'Nuk keni ende punë të caktuara.' : 'No work has been assigned to you yet.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>{sq ? 'Automjeti' : 'Vehicle'}</th>
                <th>{sq ? 'Puna' : 'Job'}</th>
                <th>{sq ? 'Takimi' : 'Appointment'}</th>
                <th>{sq ? 'Statusi' : 'Status'}</th>
                <th />
              </tr></thead>
              <tbody>
                {orders.map(order => (
                  <tr key={order.id}>
                    <td><b>{order.vehicles?.registration || '—'}</b><small>{order.vehicles ? `${order.vehicles.make} ${order.vehicles.model}` : ''}</small></td>
                    <td>{say(order.title, lang)}</td>
                    <td>{dateLabel(order.appointment_at)}</td>
                    <td>{order.technician_submitted_at
                      ? (sq ? 'Në shqyrtim' : 'Under review')
                      : order.status === 'waiting_parts'
                        ? (sq ? 'Në pritje të pjesëve' : 'Waiting parts')
                        : order.status === 'in_progress'
                          ? (sq ? 'Në proces' : 'In progress')
                          : (sq ? 'E miratuar' : 'Approved')}</td>
                    <td><button className="text-btn" onClick={() => openOrder(order)}>{sq ? 'Hap punën' : 'Open job'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="panel table-panel technician-detail">
          <div className="panel-head">
            <div>
              <div className="eyebrow">{selected.order_number}</div>
              <h2>{say(selected.title, lang)}</h2>
              <p>{selected.vehicles?.registration} · {dateLabel(selected.appointment_at)}</p>
            </div>
            <button className="secondary-btn" onClick={() => setSelected(null)}>{sq ? 'Mbyll' : 'Close'}</button>
          </div>

          {selected.complaint && <div className="technician-instructions"><b>{sq ? 'Ankesa e klientit' : 'Customer complaint'}</b><p style={{ whiteSpace: 'pre-line' }}>{say(selected.complaint, lang)}</p></div>}
          <div className="technician-instructions">
            <b><Wrench size={16}/> {sq ? 'Udhëzimet e punës' : 'Work instructions'}</b>
            <p>{say(selected.procedure_instructions, lang) || (sq ? 'Nuk ka udhëzime të regjistruara.' : 'No instructions provided.')}</p>
          </div>

          <h3><ClipboardCheck size={17}/> {sq ? 'Lista e kontrollit' : 'Work checklist'}</h3>
          <div className="technician-checklist">
            {(selected.checklist || []).map(item => (
              <label key={item.id} className="technician-check-item">
                <input
                  type="checkbox"
                  checked={!!item.done}
                  disabled={!!selected.technician_submitted_at}
                  onChange={() => void toggleItem(item.id)}
                />
                <span>{say(item.text, lang)}</span>
                {item.done && <CheckCircle2 size={16}/>}
              </label>
            ))}
          </div>

          {selected.technician_submitted_at ? (
            <p className="form-success"><CheckCircle2 size={17}/> {sq ? 'Kjo punë është dërguar për shqyrtim dhe nuk mund të ndryshohet.' : 'This work has been submitted for review and can no longer be edited.'}</p>
          ) : (
            <>
              <div className="form-grid technician-fields">
                
                <label>{sq ? 'Zgjidhja / puna e kryer' : 'Resolution / work performed'}<textarea value={resolution} onChange={e => setResolution(e.target.value)} /></label>
                <label>{sq ? 'Shënime për administratorin' : 'Notes for manager'}<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
                <label>{sq ? 'Kilometrazhi në dalje' : 'Odometer out'}<input type="number" min="0" value={odometer} onChange={e => setOdometer(e.target.value)} /></label>
              </div>
              {error && <p className="form-error">{sayError(error, lang)}</p>}
              <div className="modal-actions">
                <button className="secondary-btn" disabled={saving} onClick={() => void updateOrder(false)}>{sq ? 'Ruaj progresin' : 'Save progress'}</button>
                <button className="primary-btn" disabled={saving || !(selected.checklist || []).length || (selected.checklist || []).some(i => !i.done)} onClick={() => void updateOrder(true)}>
                  <Send size={16}/> {saving ? (sq ? 'Duke ruajtur...' : 'Saving...') : (sq ? 'Dërgo për shqyrtim' : 'Submit for review')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}












