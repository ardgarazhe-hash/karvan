import { supabase } from './supabase';
import { allRows, counted } from './rows';

export type Customer = { id: string; name: string; contact_name: string | null; phone: string | null; email: string | null; tax_number: string | null; address: string | null; notes: string | null };
export type Item = { sq: string; en: string; quantity?: number; total: number; waived?: boolean; vehicleId?: string };
export type SentState = 'waiting' | 'accepted' | 'declined' | 'expired' | 'changing' | 'cancelled';
export type Visit = { id: string; customerId: string; visitAt: string | null; place: string | null; note: string | null; fee: number; technician: string | null; vehicles: { id: string; fee: number }[] };
/** One part of a quote that the client answers: the visit, a repair, extra work, or the prices of a maintenance plan. */
export type Phase = {
  id: string; kind: 'visit' | 'repair' | 'extra' | 'plan'; state: SentState; vehicleId: string; plate: string; car: string; orderId: string | null; number: string; reason: string | null;
  items: Item[]; total: number; currency: string; since: string; sentAt: string; openedAt: string | null; answeredAt: string | null; until: string | null; byPhone: boolean; clientName: string | null; note: string | null;
  versions: { at: string; items: Item[]; total: number }[]; visit?: Visit;
};
/** One quote of a client with all its phases, oldest first. */
export type Sent = { id: string; customerId: string | null; plates: string[]; state: SentState; total: number; currency: string; sentAt: string; phases: Phase[] };

export const customerColumns = 'id,name,contact_name,phone,email,tax_number,address,notes';
const car = (v: any) => `${v?.make || ''} ${v?.model || ''}`.trim();
const past = (x: string) => new Date(x) < new Date();
const same = (a: Item[], b: Item[]) => JSON.stringify(a) === JSON.stringify(b);
const group = <T,>(list: T[], key: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of list) m.set(key(x), [...(m.get(key(x)) || []), x]); return m; };
/** Earlier versions of a phase. A new link without a change is not a version. */
const older = (rows: { created_at: string; items: Item[]; total: number }[], current: Item[]) => rows.filter((x, n) => !same(x.items, n ? rows[n - 1].items : current)).map(x => ({ at: x.created_at, items: x.items, total: Number(x.total) }));

/** Everything sent to clients, or to one client, newest first. */
export async function loadSent(customerId?: string): Promise<{ data: Sent[]; error: { message: string } | null }> {
  const own = (q: any, column = 'customer_id') => customerId ? q.eq(column, customerId) : q;
  const [q, e, v, a] = await Promise.all([
    allRows(() => own(supabase!.from('quotes').select('id,work_order_id,customer_id,status,items,total,currency,client_name,client_note,created_at,expires_at,responded_at,opened_at,work_orders!quotes_work_order_id_fkey(order_number,status,vehicle_id,visit_quote_id,quote_root,vehicles!work_orders_vehicle_id_fkey(registration,make,model))', counted)).order('created_at', { ascending: false }).order('id')),
    allRows(() => own(supabase!.from('quote_additions').select('id,work_order_id,status,reason,items,total,client_name,client_note,recorded_by,first_at,created_at,expires_at,opened_at,responded_at,quotes!inner(customer_id)', counted), 'quotes.customer_id').neq('status', 'withdrawn').order('number').order('id')),
    allRows(() => own(supabase!.from('visit_quotes').select('id,customer_id,number,status,visit_at,place,note,technician_id,visit_fee,client_name,client_note,recorded_by,first_at,created_at,expires_at,opened_at,responded_at,visit_quote_vehicles(vehicle_id,fee,waived_at,vehicles(registration,make,model))', counted)).order('first_at', { ascending: false }).order('id')),
    allRows(() => own(supabase!.from('service_approvals').select('id,vehicle_id,customer_id,status,items,client_name,client_note,created_at,responded_at,opened_at,valid_until,recorded_by,vehicles(registration,make,model)', counted)).order('created_at', { ascending: false }).order('id')),
  ]);
  const error = q.error || e.error || v.error || a.error;
  if (error) return { data: [], error };
  const quotes = new Map<string, { customerId: string | null; phases: Phase[] }>();
  const add = (key: string, customer: string | null, phase: Phase) => { const x = quotes.get(key); if (x) x.phases.push(phase); else quotes.set(key, { customerId: customer, phases: [phase] }); };
  const answer = (x: any) => ({ openedAt: x.opened_at, answeredAt: x.responded_at, clientName: x.client_name, note: x.client_note, sentAt: x.created_at });

  for (const x of v.data!) {
    const vans = [...(x.visit_quote_vehicles || [])].sort((m: any, n: any) => (m.vehicles?.registration || '').localeCompare(n.vehicles?.registration || ''));
    const items: Item[] = [...(Number(x.visit_fee) ? [{ sq: 'Vizita', en: 'Visit', total: Number(x.visit_fee) }] : []),
      ...vans.map((c: any) => ({ sq: `Diagnostikimi ${c.vehicles?.registration || ''}`, en: `Diagnosis ${c.vehicles?.registration || ''}`, total: c.waived_at ? 0 : Number(c.fee), waived: !!c.waived_at, vehicleId: c.vehicle_id }))];
    add(x.id, x.customer_id, { ...answer(x), id: x.id, kind: 'visit', state: x.status === 'sent' ? past(x.expires_at) ? 'expired' : 'waiting' : x.status === 'withdrawn' ? 'cancelled' : x.status, vehicleId: '', plate: vans.map((c: any) => c.vehicles?.registration).join(', '), car: '',
      orderId: null, number: x.number, reason: null, items, total: items.reduce((n, i) => n + i.total, 0), currency: 'EUR', since: x.first_at, until: x.expires_at, byPhone: !!x.recorded_by, versions: [],
      visit: { id: x.id, customerId: x.customer_id, visitAt: x.visit_at, place: x.place, note: x.note, fee: Number(x.visit_fee), technician: x.technician_id, vehicles: vans.map((c: any) => ({ id: c.vehicle_id, fee: Number(c.fee) })) } });
  }
  const extras = group(e.data!, x => x.work_order_id);
  for (const [orderId, rows] of group(q.data!, x => x.work_order_id)) {
    // One job has one repair phase. Rows that were changed later are its earlier versions.
    const x = rows.find(r => r.status !== 'replaced') || rows[0], w = x.work_orders, key = w?.visit_quote_id || w?.quote_root || orderId;
    const base = { vehicleId: w?.vehicle_id || '', plate: w?.vehicles?.registration || '—', car: car(w?.vehicles), orderId, number: w?.order_number || '', currency: x.currency };
    add(key, x.customer_id, { ...answer(x), ...base, id: x.id, kind: 'repair', state: x.status === 'replaced' ? (w?.status === 'open' ? 'changing' : 'cancelled') : x.status === 'sent' ? past(x.expires_at) ? 'expired' : 'waiting' : x.status, reason: null,
      items: x.items || [], total: Number(x.total), since: rows[rows.length - 1].created_at, until: x.expires_at, byPhone: x.status === 'accepted' && !x.client_name, versions: older(rows.filter(r => r !== x), x.items || []) });
    for (const m of extras.get(orderId) || []) add(key, x.customer_id, { ...answer(m), ...base, id: m.id, kind: 'extra', state: m.status === 'sent' ? past(m.expires_at) ? 'expired' : 'waiting' : m.status, reason: m.reason,
      items: m.items || [], total: Number(m.total), since: m.first_at, until: m.expires_at, byPhone: !!m.recorded_by, versions: [] });
  }
  for (const [key, all] of group(a.data!, x => `plan-${x.vehicle_id}-${x.customer_id}`)) {
    const rows = all.map(x => { const items: Item[] = (x.items || []).map((i: any) => ({ sq: i.sq, en: i.en, total: Number(i.price) || 0 })); return { ...x, items, total: items.reduce((n, i) => n + i.total, 0) }; });
    const x = rows.find(r => r.status !== 'replaced') || rows[0];
    add(key, x.customer_id, { ...answer(x), id: x.id, kind: 'plan', state: x.status === 'sent' ? 'waiting' : x.status === 'replaced' ? 'cancelled' : x.status, vehicleId: x.vehicle_id, plate: x.vehicles?.registration || '—', car: car(x.vehicles), orderId: null, number: '', reason: null,
      items: x.items, total: x.total, currency: 'EUR', since: rows[rows.length - 1].created_at, until: x.valid_until ? `${x.valid_until}T12:00:00` : null, byPhone: !!x.recorded_by, versions: older(rows.filter(r => r !== x), x.items) });
  }
  const data = [...quotes].map(([id, { customerId: customer, phases }]): Sent => {
    phases.sort((m, n) => m.since.localeCompare(n.since));
    const open = (['waiting', 'expired', 'changing'] as const).find(s => phases.some(p => p.state === s));
    return { id, customerId: customer, plates: [...new Set(phases.flatMap(p => p.plate.split(', ')))].filter(Boolean), state: open || phases[phases.length - 1].state, currency: phases[0].currency,
      total: phases.filter(p => !['declined', 'cancelled'].includes(p.state)).reduce((n, p) => n + p.total, 0), sentAt: phases.map(p => p.sentAt).sort().pop()!, phases };
  });
  return { data: data.sort((x, y) => y.sentAt.localeCompare(x.sentAt)), error: null };
}

/** The number for a WhatsApp link. Local numbers such as 069... get the Albanian code. */
export const waNumber = (phone: string | null | undefined) => (phone || '').replace(/[^\d+]/g, '').replace(/^\+|^00/, '').replace(/^0/, '355');
