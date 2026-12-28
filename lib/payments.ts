/** An amount a client owes: one accepted phase of a quote, or a planned service. */
export type ChargeKind = 'visit' | 'repair' | 'extra' | 'service';
export type Charge = {
  id: string; kind: ChargeKind; visit_id: string | null; order_id: string | null; customer_id: string | null; customer: string | null; number: string; since: string; plates: string[];
  due: number; paid: number; released: boolean; blocking: boolean; payments: { id: string; amount: number; paid_on: string; method: string; note: string | null }[];
};
export const chargeTitle = (kind: ChargeKind, sq: boolean) => ({ visit: ['Vizita dhe diagnostikimi', 'Visit and diagnosis'], repair: ['Riparimi', 'Repair'], extra: ['Punë shtesë', 'Extra work'], service: ['Servis i planifikuar', 'Planned service'] })[kind][sq ? 0 : 1];
export const methodText = (method: string, sq: boolean) => method === 'bank' ? (sq ? 'Transfertë bankare' : 'Bank transfer') : (sq ? 'Para në dorë' : 'Cash');
export const chargeState = (c: { due: number; paid: number }) => Number(c.paid) > Number(c.due) ? 'back' : Number(c.paid) >= Number(c.due) ? 'paid' : Number(c.paid) > 0 ? 'part' : 'due';
export const payTone = { paid: 'ready', part: 'waiting', due: 'attention', back: 'maintenance' };
