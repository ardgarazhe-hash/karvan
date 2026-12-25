'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { numberLocale, sayError } from '@/lib/language';

type Vehicle = { id: string | number; plate: string };
type HistoryDue = { id: string; vehicle_id: string; title: string; description: string | null; performed_at: string | null; odometer: number | null; next_due: string };
type Plan = {
  id: string;
  vehicle_id: string;
  name: string;
  description: string;
  interval_km: number | null;
  interval_days: number | null;
  last_done_km: number | null;
  last_done_at: string;
  next_due_km: number | null;
  next_due_at: string;
  active: boolean;
};

export default function MaintenancePlans({ vehicles, lang }: { vehicles: Vehicle[]; lang: 'sq' | 'en' }) {
  const sq = lang === 'sq';
  const [plans, setPlans] = useState<Plan[]>([]);
  const [historyDue, setHistoryDue] = useState<HistoryDue[]>([]);
  const [draft, setDraft] = useState<Partial<Plan> | null>(null);
  const [months, setMonths] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!supabase) return;
    const [p, h] = await Promise.all([
      supabase.from('maintenance_plans').select('*').order('created_at', { ascending: false }),
      supabase.from('maintenance_events')
        .select('id,vehicle_id,title,description,performed_at,odometer,next_due')
        .not('next_due', 'is', null)
    ]);
    if (p.error) setError(p.error.message);
    else setPlans((p.data || []) as Plan[]);
    if (h.error) setError(h.error.message);
    else setHistoryDue((h.data || []) as HistoryDue[]);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const openNew = () => {
    setMonths('');
    setDraft({ vehicle_id: '', name: '', description: '', interval_km: null,
      interval_days: null, last_done_km: null, last_done_at: '',
      active: true });
  };

  const edit = (p: Plan) => {
    setMonths(p.interval_days ? String(Math.round(p.interval_days / 30)) : '');
    setDraft({ ...p });
  };

  const save = async () => {
    if (!supabase || !draft) return;
    if (!draft.vehicle_id || !draft.name?.trim()) {
      setError(sq ? 'Zgjidhni automjetin dhe emrin e planit.' : 'Select a vehicle and enter a plan name.');
      return;
    }

    const km = Number(draft.interval_km) || null;
    const days = Number(months) > 0 ? Number(months) * 30 : null;
    if (!km && !days) {
      setError(sq ? 'Vendosni intervalin në km ose muaj.' : 'Enter an interval in km or months.');
      return;
    }

    const lastKm = Number(draft.last_done_km) || null;
    const lastDate = draft.last_done_at || null;
    let nextDate: string | null = null;

    if (lastDate && days) {
      const d = new Date(lastDate + 'T12:00:00');
      d.setDate(d.getDate() + days);
      nextDate = d.toISOString().slice(0, 10);
    }

    const body = {
      vehicle_id: draft.vehicle_id,
      name: draft.name.trim(),
      description: draft.description || null,
      interval_km: km,
      interval_days: days,
      last_done_km: lastKm,
      last_done_at: lastDate,
      next_due_km: lastKm && km ? lastKm + km : null,
      next_due_at: nextDate,
      active: draft.active !== false
    };

    const result = draft.id
      ? await supabase.from('maintenance_plans').update(body).eq('id', draft.id)
      : await supabase.from('maintenance_plans').insert({
          ...body,
          organization_id: await (async () => {
            const { data: u } = await supabase!.auth.getUser();
            const { data: p, error: e } = await supabase!.from('profiles')
              .select('organization_id').eq('id', u.user!.id).single();
            if (e) throw e;
            return p.organization_id;
          })()
        });

    if (result.error) {
      setError(result.error.message);
      return;
    }
    setError('');
    setDraft(null);
    await load();
  };

  const remove = async (id: string) => {
    if (!supabase || !confirm(sq ? 'Ta fshijmë këtë plan?' : 'Delete this plan?')) return;
    const { error: e } = await supabase.from('maintenance_plans').delete().eq('id', id);
    if (e) setError(e.message);
    else await load();
  };

  const historyPlans = historyDue
    .filter(h => !plans.some(p =>
      String(p.vehicle_id) === String(h.vehicle_id) &&
      p.name.trim().toLowerCase() === (h.title || '').trim().toLowerCase() &&
      p.last_done_at === (h.performed_at || '') &&
      p.next_due_at === h.next_due
    ))
    .map(h => ({
      id: 'history-' + h.id,
      vehicle_id: String(h.vehicle_id),
      name: h.title || (sq ? 'Servis nga historiku' : 'Historical service'),
      description: h.description || '',
      interval_km: null,
      interval_days: h.performed_at
        ? Math.max(1, Math.round((new Date(h.next_due + 'T00:00:00').getTime() - new Date(h.performed_at + 'T00:00:00').getTime()) / 86400000))
        : null,
      last_done_km: h.odometer,
      last_done_at: h.performed_at || '',
      next_due_km: null,
      next_due_at: h.next_due,
      active: true,
      source: 'history'
    }));

  const vehicleName = (id: string) => vehicles.find(v => String(v.id) === id)?.plate || '-';
  const planStatus = (p: Plan) => {
    if (!p.active) return { label: sq ? 'Joaktiv' : 'Inactive', color: '#89918d' };

    if (p.next_due_at) {
      const today = new Date();
      today.setHours(0,0,0,0);
      const due = new Date(p.next_due_at + 'T00:00:00');
      const days = Math.round((due.getTime() - today.getTime()) / 86400000);

      if (days < 0) return { label: sq ? `Vonuar ${Math.abs(days)} ditë` : `Overdue ${Math.abs(days)} days`, color: '#ff5555' };
      if (days <= 30) return { label: sq ? `Edhe ${days} ditë` : `${days} days left`, color: '#e9a23b' };
    }

    return { label: sq ? 'Në afat' : 'On schedule', color: '#79ad91' };
  };

  return <div className="panel table-panel">
    <div className="list-toolbar">
      <h2>{sq ? 'Planet preventive të servisit' : 'Preventive maintenance plans'}</h2>
      <button className="primary-btn" onClick={openNew}>{sq ? 'Shto plan' : 'Add plan'}</button>
    </div>
    {error && <p style={{ color: '#e05252', padding: 12 }}>{sayError(error, lang)}</p>}
    {loading ? <p style={{ padding: 16 }}>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p> :
      <div className="table-wrap"><table>
        <thead><tr>
          <th>{sq ? 'Automjeti' : 'Vehicle'}</th>
          <th>{sq ? 'Plani' : 'Plan'}</th>
          <th>{sq ? 'Intervali' : 'Interval'}</th>
          <th>{sq ? 'Servisi i fundit' : 'Last service'}</th>
          <th>{sq ? 'Servisi i ardhshëm' : 'Next service'}</th>
          <th>{sq ? 'Statusi' : 'Status'}</th><th />
        </tr></thead>
        <tbody>{(plans.length + historyPlans.length) ? [...plans, ...historyPlans].map(p => <tr key={p.id}>
          <td>{vehicleName(p.vehicle_id)}</td>
          <td><b>{p.name}</b><br/><small>{p.description}</small>{'source' in p && <><br/><small style={{color:'#d6a45d'}}>{sq ? 'Nga historiku' : 'From history'}</small></>}</td>
          <td>{[p.interval_km ? `${p.interval_km.toLocaleString(numberLocale(lang))} km` : '', p.interval_days ? `${Math.round(p.interval_days / 30)} ${sq ? 'muaj' : 'months'}` : ''].filter(Boolean).join(' / ')}</td>
          <td>{p.last_done_km ? `${p.last_done_km.toLocaleString(numberLocale(lang))} km` : '-'}<br/>{p.last_done_at || ''}</td>
          <td>{p.next_due_km ? `${p.next_due_km.toLocaleString(numberLocale(lang))} km` : '-'}<br/>{p.next_due_at || ''}</td>
          <td><b style={{ color: planStatus(p).color }}>{planStatus(p).label}</b></td>
          <td>{'source' in p ? <small>-</small> : <><button className="text-btn" onClick={() => edit(p)}>{sq ? 'Ndrysho' : 'Edit'}</button>
            <button className="text-btn" onClick={() => remove(p.id)}>{sq ? 'Fshi' : 'Delete'}</button></>}</td>
        </tr>) : <tr><td className="empty" colSpan={7}>{sq ? 'Nuk ka plane preventive.' : 'No maintenance plans yet.'}</td></tr>}</tbody>
      </table></div>}
    {draft && <div className="modal-backdrop"><div className="modal">
      <h2>{sq ? 'Plani i servisit' : 'Maintenance plan'}</h2>
      <div className="form-grid">
        <label>{sq ? 'Automjeti' : 'Vehicle'}
          <select value={String(draft.vehicle_id || '')} onChange={e => setDraft({ ...draft, vehicle_id: e.target.value })}>
            <option value="">-</option>
            {vehicles.map(v => <option key={v.id} value={String(v.id)}>{v.plate}</option>)}
          </select>
        </label>
        <label>{sq ? 'Emri i planit' : 'Plan name'}
          <input value={draft.name || ''} onChange={e => setDraft({ ...draft, name: e.target.value })}/>
        </label>
        <label>{sq ? 'Përshkrimi' : 'Description'}
          <input value={draft.description || ''} onChange={e => setDraft({ ...draft, description: e.target.value })}/>
        </label>
        <label>{sq ? 'Intervali (km)' : 'Interval (km)'}
          <input type="number" min="0" value={draft.interval_km ?? ''} onChange={e => setDraft({ ...draft, interval_km: Number(e.target.value) || null })}/>
        </label>
        <label>{sq ? 'Intervali (muaj)' : 'Interval (months)'}
          <input type="number" min="0" value={months} onChange={e => setMonths(e.target.value)}/>
        </label>
        <label>{sq ? 'Km në servisin e fundit' : 'Last service mileage'}
          <input type="number" min="0" value={draft.last_done_km ?? ''} onChange={e => setDraft({ ...draft, last_done_km: Number(e.target.value) || null })}/>
        </label>
        <label>{sq ? 'Data e servisit të fundit' : 'Last service date'}
          <input type="date" value={draft.last_done_at || ''} onChange={e => setDraft({ ...draft, last_done_at: e.target.value })}/>
        </label>
        <label>{sq ? 'Aktiv' : 'Active'}
          <select value={draft.active === false ? 'false' : 'true'} onChange={e => setDraft({ ...draft, active: e.target.value === 'true' })}>
            <option value="true">{sq ? 'Po' : 'Yes'}</option>
            <option value="false">{sq ? 'Jo' : 'No'}</option>
          </select>
        </label>
      </div>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button>
        <button className="primary-btn" onClick={save}>{sq ? 'Ruaj planin' : 'Save plan'}</button>
      </div>
    </div></div>}
  </div>;
}




