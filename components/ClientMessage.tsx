'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { waNumber } from '@/lib/clients';
import { useLang } from '@/lib/language';

export type Message = { text: string; subject: string; phone: string; email: string };
/** Name, phone and email of the client of a vehicle, or of a customer. */
export async function clientOf(by: { vehicle?: string; customer?: string }) {
  const r = by.customer ? await supabase!.from('customers').select('name,phone,email').eq('id', by.customer).single() : await supabase!.from('vehicles').select('registration,customers!vehicles_customer_id_fkey(name,phone,email)').eq('id', by.vehicle!).single();
  const c = (by.customer ? r.data : (r.data as any)?.customers) as { name: string; phone: string | null; email: string | null } | null;
  return { error: r.error, plate: ((r.data as any)?.registration || '') as string, name: c?.name || '', phone: waNumber(c?.phone), email: c?.email || '' };
}
export const hello = (name: string, sq: boolean) => `${sq ? 'Përshëndetje' : 'Hello'}${name ? ` ${name}` : ''},`;

/** A message with the client's private link, ready to copy or send. */
export default function ClientMessage({ message }: { message: Message }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [msg, setMsg] = useState('');
  const copy = () => void navigator.clipboard.writeText(message.text).then(() => setMsg(sq ? 'Mesazhi u kopjua.' : 'Message copied.'), () => setMsg(sq ? 'Zgjidhni mesazhin dhe kopjojeni.' : 'Select the message and copy it.'));
  return <>
    <textarea readOnly rows={5} aria-label={sq ? 'Mesazhi për klientin' : 'Message for the client'} value={message.text} onFocus={e => e.target.select()} />
    <div className="parts-actions">
      <button type="button" className="primary-btn" onClick={copy}>{sq ? 'Kopjo mesazhin' : 'Copy message'}</button>
      {message.phone.length > 7 && <a className="secondary-btn" target="_blank" rel="noreferrer" href={`https://wa.me/${message.phone}?text=${encodeURIComponent(message.text)}`}>WhatsApp</a>}
      {message.email && <a className="secondary-btn" href={`mailto:${encodeURIComponent(message.email)}?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.text)}`}>Email</a>}
    </div>
    <small>{sq ? 'Lidhja shfaqet vetëm tani. Mund të krijoni një të re në çdo kohë.' : 'The link is only shown now. You can create a new one at any time.'}</small>
    {msg && <p role="status">{msg}</p>}
  </>;
}
