'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { matchCustomer, customerKey } from '@/lib/customers';
import { allRows, counted } from '@/lib/rows';

type Row = Record<string, string>;
export type V = { id: string; plate: string; make: string; model: string; year: number; engine: string; km: number; status: 'Operational' | 'Maintenance' | 'Attention' | 'Archived'; next: string; customer: string; vin: string; usage_category: 'CITY' | 'HIGHWAY' | 'FULL LOAD'; stage?: string; stage_detail?: string; color?: string; fuel?: string; customerId?: string };
const num = (s: string) => (s === '' || s == null ? null : Number(s));
const str = (x: unknown) => (x == null ? '' : String(x));
const day = (x: unknown) => (x ? String(x).slice(0, 10) : '');
const swap = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a]));
const woStatus = { open: 'open', progress: 'in_progress', done: 'completed' };
const dgStatus = { open: 'open', progress: 'investigating', done: 'resolved' };
const vStatus = { Operational: 'active', Maintenance: 'maintenance', Attention: 'attention', Archived: 'inactive' };

let orgCache = '';
supabase?.auth.onAuthStateChange(() => { orgCache = ''; });
async function org() {
  if (orgCache) return orgCache;
  const { data: u } = await supabase!.auth.getUser();
  const { data } = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
  return (orgCache = data?.organization_id as string);
}

type Map = { table: string; order: string; to: (r: Row, id: (p: string) => string | null) => any; from: (d: any, plate: (i: string) => string) => Row; ins?: () => any };
const maps: Record<string, Map> = {
  maintenance: { table: 'maintenance_events', order: 'created_at',
    to: (r, id) => ({
      vehicle_id: id(r.vehicle),
      title: r.title,
      description: r.description || null,
      performed_at: r.date || undefined,
      odometer: num(r.km),
      next_due: r.next || null,
      labour_cost: Number(r.cost) || 0,
      parts_cost: Number(r.partsCost) || 0
    }),
    from: (d, p) => ({
      id: d.id,
      vehicle: p(d.vehicle_id),
      title: d.title,
      description: str(d.description),
      date: day(d.performed_at),
      km: str(d.odometer),
      next: day(d.next_due),
      cost: str(d.labour_cost),
      partsCost: str(d.parts_cost),
      order: str(d.work_order_id)
    }) },
  workOrders: { table: 'work_orders', order: 'created_at',
    to: (r, id) => ({ vehicle_id: id(r.vehicle), title: r.title, technician_name: r.tech, opened_at: r.date || undefined, status: (woStatus as any)[r.status] || 'open', labour_cost: Number(r.cost) || 0 }),
    ins: () => ({ order_number: 'WO-' + Date.now().toString() }),
    from: (d, p) => ({ id: d.id, vehicle: p(d.vehicle_id), title: d.title, tech: str(d.technician_name), date: day(d.opened_at), status: (swap(woStatus) as any)[d.status] || 'open', cost: str(Number(d.labour_cost) + Number(d.parts_cost)) }) },
  diagnostics: { table: 'diagnostic_records', order: 'observed_at',
    to: (r, id) => ({ vehicle_id: id(r.vehicle), fault_code: r.code, description: r.title, observed_at: r.date || undefined, status: (dgStatus as any)[r.status] || 'open' }),
    from: (d, p) => ({ id: d.id, vehicle: p(d.vehicle_id), code: str(d.fault_code), title: str(d.description), date: day(d.observed_at), status: (swap(dgStatus) as any)[d.status] || 'open' }) },
  customers: { table: 'customers', order: 'created_at',
    to: r => ({ name: r.name, contact_name: r.contact, phone: r.phone, email: r.email, tax_number: r.tax }),
    from: d => ({ id: d.id, name: d.name, contact: str(d.contact_name), phone: str(d.phone), email: str(d.email), tax: str(d.tax_number) }) },
  parts: { table: 'expenses', order: 'created_at',
    to: (r, id) => ({ category: r.title, vehicle_id: id(r.vehicle) || null, supplier: r.supplier, expense_date: r.date || undefined, quantity: Number(r.qty) || 1, amount: Number(r.cost) || 0 }),
    from: (d, p) => ({ id: d.id, title: d.category, vehicle: p(d.vehicle_id), supplier: str(d.supplier), date: day(d.expense_date), qty: str(d.quantity), cost: str(d.amount) }) },
};

export function useRecords(vehicles: { id: string | number; plate: string }[]) {
  const [data, setData] = useState<Record<string, Row[]>>({});
  const [error, setError] = useState('');
  const id = (p: string) => (vehicles.find(v => v.plate === p)?.id as string) || null;
  const plate = (i: string) => vehicles.find(v => v.id === i)?.plate || '';
  const load = useCallback(async () => {
    if (!supabase) return setError('Supabase is not configured.');
    const next: Record<string, Row[]> = {};
    for (const [s, m] of Object.entries(maps)) {
      const { data: d, error: e } = await allRows(() => supabase!.from(m.table).select('*', counted).order(m.order, { ascending: false }).order('id'));
      if (e) return setError(e.message);
      next[s] = (d || []).map(x => m.from(x, plate));
    }
    setData(next);
  }, [vehicles]);
  useEffect(() => { load(); }, [load]);
  const save = async (s: string, row: Row) => { try { return await save0(s, row); } catch (e: any) { setError(e?.message || 'Error'); return false; } };
  const save0 = async (s: string, row: Row) => {
    const m = maps[s]; const { id: rid, ...r } = row; const body = m.to(r, id);
    const { error: e } = rid ? await supabase!.from(m.table).update(body).eq('id', rid)
      : await supabase!.from(m.table).insert({ ...body, ...(m.ins?.() || {}), organization_id: await org() });
    setError(e?.message || ''); if (!e) await load(); return !e;
  };
  const remove = async (s: string, rid: string) => {
    const { error: e } = await supabase!.from(maps[s].table).delete().eq('id', rid);
    setError(e?.message || ''); if (!e) await load();
  };
  return { data, save, remove, error };
}

/** The customer with this name, created if there is none yet. */
async function customerId(name: string): Promise<{ id: string | null; error?: string }> {
  if (!name.trim()) return { id: null };
  const { data, error } = await allRows(() => supabase!.from('customers').select('id,name', counted).order('id'));
  if (error) return { id: null, error: error.message };
  const found = matchCustomer(name, data as { id: string; name: string }[]);
  if (found.error) return { id: null, error: found.error };
  if (found.id) return { id: found.id };
  const made = await supabase!.from('customers').insert({ organization_id: await org(), name: name.trim().replace(/\s+/g, ' ') }).select('id').single();
  return made.error ? { id: null, error: made.error.message } : { id: made.data.id };
}

export function useVehicles() {
  const [vehicles, setVehicles] = useState<V[]>([]);
  const [customers, setCustomers] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    if (!supabase) {
      setLoaded(true);
      return;
    }
    try {
      const [{ data, error }, { data: cs, error: customerError }, plans, events] = await Promise.all([
        allRows(() => supabase!.from('vehicles').select('*', counted).order('created_at', { ascending: false }).order('id')),
        allRows(() => supabase!.from('customers').select('id,name', counted).order('name').order('id')),
        allRows(() => supabase!.from('maintenance_plans').select('id,vehicle_id,expected_at,next_due_at', counted).eq('active', true).order('id')),
        allRows(() => supabase!.from('maintenance_events').select('id,vehicle_id,next_due', counted).not('next_due', 'is', null).order('performed_at', { ascending: false }).order('id')),
      ]);
      // Without the names, saving an edit would remove the customer from the vehicle.
      if (error || customerError) throw error || customerError;
      if (plans.error || events.error) console.error('Next services could not be loaded:', plans.error || events.error);
      // The earliest date of the maintenance plan, or the one written with the last service.
      const due: Record<string, string> = {};
      const earliest = (vehicle: string, date: string | null) => { if (date && (!due[vehicle] || date < due[vehicle])) due[vehicle] = date; };
      const lastEvent = new Set<string>();
      for (const e of events.data || []) if (!lastEvent.has(e.vehicle_id)) { lastEvent.add(e.vehicle_id); earliest(e.vehicle_id, day(e.next_due)); }
      for (const p of plans.data || []) earliest(p.vehicle_id, day(p.expected_at || p.next_due_at));
      setCustomers([...new Set((cs || []).map((c: any) => c.name as string))]);
      const names: Record<string, string> = Object.fromEntries((cs || []).map((c: any) => [c.id, c.name]));
      const back: Record<string, V['status']> = { active: 'Operational', maintenance: 'Maintenance', inactive: 'Archived', sold: 'Archived' };
      setVehicles((data || []).map((d: any) => ({ id: d.id, plate: d.registration, make: d.make, model: d.model, year: d.model_year || 0, engine: d.engine || '', km: Number(d.current_odometer), status: (back[d.status] || 'Attention') as V['status'], next: due[d.id] || '', customer: names[d.customer_id] || 'Unassigned', customerId: d.customer_id || undefined, vin: d.vin || '', usage_category: d.usage_category || 'CITY', stage: d.stage || undefined, color: d.color || undefined, fuel: d.fuel_type || undefined, stage_detail: d.stage_detail || undefined })));
    } catch (error) {
      console.error('Vehicle loading failed:', error); // the last list stays, so a short loss of connection does not empty the fleet
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const add = async (v: Omit<V, 'id'>, technicianId: string) => {
    if (!supabase) return 'Supabase is not configured.';
    const o = await org();
    const owner = await customerId(v.customer);
    if (owner.error) return owner.error;
    const { error } = await supabase.from('vehicles').insert({ organization_id: o, customer_id: owner.id, registration: v.plate, make: v.make, model: v.model, model_year: v.year, engine: v.engine, current_odometer: v.km, status: vStatus[v.status], vin: v.vin || null, usage_category: v.usage_category || 'CITY', intake_technician_id: technicianId, ...(v.color ? { color: v.color } : {}), ...(v.fuel ? { fuel_type: v.fuel } : {}) });
    if (error) return error.code === '23505' ? 'This plate or VIN already exists.' : error.message;
    await load(); return '';
  };
  // Without a status, the vehicle keeps the one it has.
  const update = async (id: string, v: Omit<V, 'id' | 'status'> & { status?: V['status'] }) => {
    if (!supabase) return 'Supabase is not configured.';
    try {
      // An unchanged name keeps the customer, also when another one is called the same.
      const now = vehicles.find(x => x.id === id)?.customer;
      const same = !!v.customer.trim() && !!now && customerKey(now) === customerKey(v.customer);
      const owner = same ? null : await customerId(v.customer);
      if (owner?.error) return owner.error;

      const { error } = await supabase.from('vehicles').update({
        ...(owner ? { customer_id: owner.id } : {}),
        registration: v.plate.trim(),
        make: v.make.trim(),
        model: v.model.trim(),
        model_year: v.year,
        engine: v.engine,
        current_odometer: v.km,
        ...(v.status ? { status: vStatus[v.status] } : {}),
        vin: v.vin.trim() || null,
        usage_category: v.usage_category || 'CITY',
        ...(v.color ? { color: v.color } : {}),
        ...(v.fuel ? { fuel_type: v.fuel } : {})
      }).eq('id', id);

      if (error) return error.code === '23505' ? 'This plate or VIN already exists.' : error.message;
      await load();
      return '';
    } catch (e: any) {
      return e?.message || 'Error updating vehicle.';
    }
  };

  const archive = async (id: string) => {
    if (!supabase) return 'Supabase is not configured.';
    const { error } = await supabase.from('vehicles')
      .update({ status: 'inactive' }).eq('id', id);
    if (error) return error.message;
    await load();
    return '';
  };

  return { vehicles, customers, loaded, add, update, archive, reload: load };
}

export type Alert = {
  key: string;
  vehicleId?: string;
  plate: string;
  kind: 'overdue' | 'soon' | 'fault' | 'order' | 'km_overdue' | 'km_soon';
  days: number;
  kmRemaining?: number;
  text: string;
  section: string;
};

export function useAlerts(vehicles: { id: string | number; plate: string; km?: number }[], section: string) {
  const [al, setAl] = useState({ items: [] as Alert[], overdue: 0, soon: 0, faultVehicles: 0 });

  useEffect(() => {
    const sb = supabase;
    if (!sb || section !== 'dashboard' || !vehicles.length) return;

    (async () => {
      const [m, d, w, plans, made] = await Promise.all([
        allRows(() => sb.from('maintenance_events').select('id,vehicle_id,title,next_due', counted).not('next_due', 'is', null).order('performed_at', { ascending: false }).order('id')),
        allRows(() => sb.from('diagnostic_records').select('id,vehicle_id,fault_code,description', counted).neq('status', 'resolved').order('id')),
        allRows(() => sb.from('work_orders').select('id,vehicle_id,title', counted).in('status', ['draft', 'open', 'approved', 'in_progress', 'waiting_parts']).order('id')),
        allRows(() => sb.from('maintenance_plans').select('id,vehicle_id,name,name_en,next_due_km,next_due_at,active', counted).eq('active', true).order('id')),
        // a service that has its work order already is followed there
        allRows(() => sb.from('work_order_plans').select('plan_id,work_orders!inner(status)', counted).not('work_orders.status', 'in', '(completed,cancelled)').order('work_order_id').order('plan_id'))
      ]);

      if ([m, d, w, plans, made].some(r => r.error)) return; // keep the last numbers instead of showing zero

      const plate = (i: string) => vehicles.find(v => v.id === i)?.plate || '';
      const t0 = new Date();
      t0.setHours(0, 0, 0, 0);

      const seen = new Set<string>();
      const svc: Alert[] = [];

      for (const e of m.data || []) {
        if (seen.has(e.vehicle_id)) continue;
        seen.add(e.vehicle_id);
        const days = Math.round((new Date(e.next_due + 'T00:00:00').getTime() - t0.getTime()) / 864e5);
        if (days <= 30) svc.push({
          key: 'm' + e.vehicle_id,
          vehicleId: e.vehicle_id,
          plate: plate(e.vehicle_id),
          kind: days < 0 ? 'overdue' : 'soon',
          days,
          text: e.title,
          section: 'maintenance'
        });
      }

      const planAlerts: Alert[] = (plans.data || []).flatMap(p => {
        const v = vehicles.find(x => x.id === p.vehicle_id);
        if (!v || (made.data || []).some((x: any) => x.plan_id === p.id)) return [];

        const alerts: Alert[] = [];

        if (p.next_due_km != null) {
          const remaining = Number(p.next_due_km) - Number(v.km || 0);
          if (remaining <= 500) {
            alerts.push({
              key: 'km' + p.id,
              vehicleId: p.vehicle_id,
              plate: v.plate,
              kind: remaining < 0 ? 'km_overdue' : 'km_soon',
              days: 0,
              kmRemaining: remaining,
              text: p.name,
              section: 'maintenance'
            });
          }
        }

        if (p.next_due_at) {
          const dueDate = new Date(p.next_due_at + 'T00:00:00');
          const days = Math.round((dueDate.getTime() - t0.getTime()) / 864e5);

          if (days <= 30) {
            alerts.push({
              key: 'date' + p.id,
              vehicleId: p.vehicle_id,
              plate: v.plate,
              kind: days < 0 ? 'overdue' : 'soon',
              days,
              text: p.name,
              section: 'maintenance'
            });
          }
        }

        return alerts;
      });

      svc.sort((a, b) => a.days - b.days);

      const faults: Alert[] = (d.data || []).map((x: any, i: number) => ({
        key: 'f' + i, plate: plate(x.vehicle_id), kind: 'fault',
        days: 0, text: [x.fault_code, x.description].filter(Boolean).join(' '),
        section: 'diagnostics'
      }));

      const orders: Alert[] = (w.data || []).map((x: any, i: number) => ({
        key: 'o' + i, plate: plate(x.vehicle_id), kind: 'order',
        days: 0, text: x.title, section: 'workOrders'
      }));

      const allServices = [...svc, ...planAlerts];

      setAl({
        items: [...allServices, ...faults, ...orders],
        overdue: allServices.filter(a => a.kind === 'overdue' || a.kind === 'km_overdue').length,
        soon: allServices.filter(a => a.kind === 'soon' || a.kind === 'km_soon').length,
        faultVehicles: new Set((d.data || []).map((x: any) => x.vehicle_id)).size
      });
    })();
  }, [vehicles, section]);

  return al;
}
