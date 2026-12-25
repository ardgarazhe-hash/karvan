'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Row = Record<string, string>;
export type V = { id: string; plate: string; make: string; model: string; year: number; engine: string; km: number; status: 'Operational' | 'Maintenance' | 'Attention' | 'Archived'; next: string; customer: string; vin: string; usage_category: 'CITY' | 'HIGHWAY' | 'FULL LOAD' };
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
      partsCost: str(d.parts_cost)
    }) },
  workOrders: { table: 'work_orders', order: 'created_at',
    to: (r, id) => ({ vehicle_id: id(r.vehicle), title: r.title, technician_name: r.tech, opened_at: r.date || undefined, status: (woStatus as any)[r.status] || 'open', labour_cost: Number(r.cost) || 0 }),
    ins: () => ({ order_number: 'WO-' + Date.now().toString() }),
    from: (d, p) => ({ id: d.id, vehicle: p(d.vehicle_id), title: d.title, tech: str(d.technician_name), date: day(d.opened_at), status: (swap(woStatus) as any)[d.status] || 'open', cost: str(d.labour_cost) }) },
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
      const { data: d, error: e } = await supabase.from(m.table).select('*').order(m.order, { ascending: false });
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

export function useVehicles() {
  const [vehicles, setVehicles] = useState<V[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    if (!supabase) {
      setLoaded(true);
      return;
    }
    try {
      const [{ data, error }, { data: cs }] = await Promise.all([
        supabase.from('vehicles').select('*').order('created_at', { ascending: false }),
        supabase.from('customers').select('id,name'),
      ]);
      if (error) throw error;
      const names: Record<string, string> = Object.fromEntries((cs || []).map((c: any) => [c.id, c.name]));
      const back: Record<string, V['status']> = { active: 'Operational', maintenance: 'Maintenance', inactive: 'Archived', sold: 'Archived' };
      setVehicles((data || []).map((d: any) => ({ id: d.id, plate: d.registration, make: d.make, model: d.model, year: d.model_year || 0, engine: d.engine || '', km: Number(d.current_odometer), status: (back[d.status] || 'Attention') as V['status'], next: d.notes || 'Not scheduled', customer: names[d.customer_id] || 'Unassigned', vin: d.vin || '', usage_category: d.usage_category || 'CITY' })));
    } catch (error) {
      console.error('Vehicle loading failed:', error);
      setVehicles([]);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const add = async (v: Omit<V, 'id'>) => {
    if (!supabase) return 'Supabase is not configured.';
    const o = await org(); let cid: string | null = null;
    if (v.customer) {
      const { data: c } = await supabase.from('customers').select('id').eq('name', v.customer).maybeSingle();
      cid = c?.id ?? (await supabase.from('customers').insert({ organization_id: o, name: v.customer }).select('id').single()).data?.id ?? null;
    }
    const { error } = await supabase.from('vehicles').insert({ organization_id: o, customer_id: cid, registration: v.plate, make: v.make, model: v.model, model_year: v.year, engine: v.engine, current_odometer: v.km, status: vStatus[v.status], vin: v.vin || null, usage_category: v.usage_category || 'CITY' });
    if (error) return error.code === '23505' ? 'This plate or VIN already exists.' : error.message;
    await load(); return '';
  };
  const update = async (id: string, v: Omit<V, 'id'>) => {
    if (!supabase) return 'Supabase is not configured.';
    try {
      const o = await org();
      let cid: string | null = null;

      if (v.customer.trim()) {
        const { data: c, error: ce } = await supabase
          .from('customers').select('id').eq('name', v.customer.trim()).maybeSingle();
        if (ce) return ce.message;
        cid = c?.id ?? null;

        if (!cid) {
          const { data: created, error: createError } = await supabase
            .from('customers')
            .insert({ organization_id: o, name: v.customer.trim() })
            .select('id').single();
          if (createError) return createError.message;
          cid = created.id;
        }
      }

      const { error } = await supabase.from('vehicles').update({
        customer_id: cid,
        registration: v.plate.trim(),
        make: v.make.trim(),
        model: v.model.trim(),
        model_year: v.year,
        engine: v.engine,
        current_odometer: v.km,
        status: vStatus[v.status],
        vin: v.vin.trim() || null,
        usage_category: v.usage_category || 'CITY'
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

  return { vehicles, loaded, add, update, archive };
}

export type Alert = {
  key: string;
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
      const [m, d, w, plans] = await Promise.all([
        sb.from('maintenance_events').select('vehicle_id,title,next_due').not('next_due', 'is', null).order('performed_at', { ascending: false }),
        sb.from('diagnostic_records').select('vehicle_id,fault_code,description').neq('status', 'resolved'),
        sb.from('work_orders').select('vehicle_id,title').in('status', ['draft', 'open', 'approved', 'in_progress', 'waiting_parts']),
        sb.from('maintenance_plans').select('id,vehicle_id,name,next_due_km,next_due_at,active').eq('active', true)
      ]);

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
          plate: plate(e.vehicle_id),
          kind: days < 0 ? 'overdue' : 'soon',
          days,
          text: e.title,
          section: 'maintenance'
        });
      }

      const planAlerts: Alert[] = (plans.data || []).flatMap(p => {
        const v = vehicles.find(x => x.id === p.vehicle_id);
        if (!v) return [];

        const alerts: Alert[] = [];

        if (p.next_due_km != null) {
          const remaining = Number(p.next_due_km) - Number(v.km || 0);
          if (remaining <= 500) {
            alerts.push({
              key: 'km' + p.id,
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



export type Driver = {
  id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  license_number: string;
  license_category: string;
  license_expiry: string;
  hired_on: string;
  current_vehicle_id: string;
  status: 'active' | 'inactive' | 'archived';
  notes: string;
};

export function useDrivers() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!supabase) {
      setError('Supabase is not configured.');
      return;
    }

    const { data, error: e } = await supabase
      .from('drivers')
      .select('*')
      .order('created_at', { ascending: false });

    if (e) {
      setError(e.message);
      return;
    }

    setDrivers((data || []).map((d: any) => ({
      id: d.id,
      first_name: d.first_name || '',
      last_name: d.last_name || '',
      phone: d.phone || '',
      email: d.email || '',
      license_number: d.license_number || '',
      license_category: d.license_category || '',
      license_expiry: d.license_expiry || '',
      hired_on: d.hired_on || '',
      current_vehicle_id: d.current_vehicle_id || '',
      status: d.status || 'active',
      notes: d.notes || ''
    })));

    setError('');
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const add = async (driver: Omit<Driver, 'id'>) => {
    if (!supabase) return 'Supabase is not configured.';

    try {
      const organization_id = await org();
      const { error: e } = await supabase.from('drivers').insert({
        ...driver,
        organization_id,
        current_vehicle_id: driver.current_vehicle_id || null,
        license_number: driver.license_number.trim() || null,
        license_expiry: driver.license_expiry || null,
        hired_on: driver.hired_on || null
      });

      if (e) {
        const message = e.code === '23505'
          ? 'This license number already exists.'
          : e.message;
        setError(message);
        return message;
      }

      await load();
      return '';
    } catch (e: any) {
      const message = e?.message || 'Error saving driver.';
      setError(message);
      return message;
    }
  };

  const update = async (id: string, driver: Omit<Driver, 'id'>) => {
    if (!supabase) return 'Supabase is not configured.';

    const { error: e } = await supabase.from('drivers').update({
      ...driver,
      current_vehicle_id: driver.current_vehicle_id || null,
      license_number: driver.license_number.trim() || null,
      license_expiry: driver.license_expiry || null,
      hired_on: driver.hired_on || null,
      updated_at: new Date().toISOString()
    }).eq('id', id);

    if (e) {
      const message = e.code === '23505'
        ? 'This license number already exists.'
        : e.message;
      setError(message);
      return message;
    }

    await load();
    return '';
  };

  const archive = async (id: string) => {
    if (!supabase) return 'Supabase is not configured.';

    const { error: e } = await supabase
      .from('drivers')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .eq('id', id);

    if (e) return e.message;
    await load();
    return '';
  };

  const restore = async (id: string) => {
    if (!supabase) return 'Supabase is not configured.';

    const { error: e } = await supabase
      .from('drivers')
      .update({ status: 'active', updated_at: new Date().toISOString() })
      .eq('id', id);

    if (e) return e.message;
    await load();
    return '';
  };

  return { drivers, add, update, archive, restore, error, reload: load };
}






