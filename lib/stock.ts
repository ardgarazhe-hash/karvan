/** How soon a part is needed. */
export const priorities = ['urgent', 'normal', 'later'] as const;
export type Priority = typeof priorities[number];
export type Part = { id: string; name: string; brand: string | null; supplier: string | null; unit: string; location: string | null; notes: string | null; quantity: number; min_quantity: number;
  purchase_price: number; sale_price: number; codes: string[]; reserved: number; incoming: number; short: number };
export type JobPart = { id: string; work_order_id: string; order_number: string; plate: string; vehicle: string; part_id: string | null; part_name: string | null; location: string | null;
  description: string; description_en: string | null; quantity: number; state: 'used' | 'unlinked' | 'in_stock' | 'incoming' | 'to_order' | 'asked' | 'client' | 'declined'; expected_at: string | null; counted: boolean; paused: boolean; priority: Priority };
/** A part asked for by an inspection, or during the repair, that the admin has not confirmed yet. */
export type PartRequest = { id: string; work_order_id: string; source_item_id: string | null; created_at: string; part_id: string | null; description: string; description_en: string | null; quantity: number; priority: Priority; work_order_items: { unit_price: number } | null;
  technician: string;
  work_orders: { status: string; client_confirmed_at: string | null; source_inspection_id: string | null; parent_order_id: string | null; planned_service: boolean; order_number: string; assigned_to: string | null; created_at: string; evaluation: { source: string }[] | null; vehicles: { registration: string; make: string; model: string } | null } };

/** The same rule as part_key() in the database: spaces, dots and dashes don't matter. */
export const partKey = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0(\d{12})$/, '$1');

/** A date stored without a time, in the user's own time zone. */
export const localDay = (value: string) => new Date(`${value}T12:00:00`);
export const isLate = (value: string | null) => !!value && localDay(value).setHours(23, 59, 59) < Date.now();

const states: Record<JobPart['state'] | 'new', [sq: string, en: string, tone: string]> = {
  in_stock: ['Në magazinë', 'In stock', 'ready'], incoming: ['Në ardhje', 'Incoming', 'waiting'], to_order: ['Duhet porositur', 'To be ordered', 'attention'],
  new: ['Kërkesë e re', 'New request', 'maintenance'],
  unlinked: ['Pa numër pjese', 'No part number', 'maintenance'], used: ['U përdor', 'Used', 'ready'],
  asked: ['Pret administratorin', 'Waiting for the admin', 'maintenance'], client: ['Pret klientin', 'Waiting for the client', 'maintenance'], declined: ['Klienti nuk e pranoi', 'The client declined', 'attention'],
};
export const partState = (state: JobPart['state'] | 'new', sq: boolean) => ({ label: states[state][sq ? 0 : 1], tone: states[state][2] });
