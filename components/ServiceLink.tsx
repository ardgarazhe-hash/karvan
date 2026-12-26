'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang } from '@/lib/language';

/** Creates the client's private link to the maintenance plan and its appointments, with a message ready to send. */
export default function ServiceLink({ vehicleId, visit, primary = true, onSent }: { vehicleId: string; visit?: string | null; primary?: boolean; onSent?: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [ready, setReady] = useState<{ link: string; text: string; phone: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const create = async () => {
    setBusy(true); setMsg('');
    const car = await supabase!.from('vehicles').select('registration,customers(name,phone,email)').eq('id', vehicleId).single();
    const r = car.error ? car : await supabase!.rpc('create_service_link', { p_vehicle: vehicleId });
    setBusy(false);
    if (r.error) return setMsg(r.error.message);
    const client = (car.data as any)?.customers as { name: string; phone: string | null; email: string | null } | null;
    const link = `${location.origin}/plan/${r.data}`, plate = (car.data as any)?.registration || '';
    const when = visit ? dateText(new Date(visit), lang, 'dateTime') : '';
    const text = [sq ? `Përshëndetje${client?.name ? ` ${client.name}` : ''},` : `Hello${client?.name ? ` ${client.name}` : ''},`,
      when ? (sq ? `Servisi i radhës për automjetin ${plate} propozohet më ${when}.` : `The next service for vehicle ${plate} is proposed for ${when}.`)
        : (sq ? `Plani i mirëmbajtjes për automjetin ${plate} është gati.` : `The maintenance plan for vehicle ${plate} is ready.`),
      sq ? 'Shihni shërbimet, çmimet dhe takimin, dhe konfirmoni këtu:' : 'See the services, prices and appointment, and confirm here:', link].join('\n');
    // Local numbers such as 069... get the Albanian code.
    const phone = (client?.phone || '').replace(/[^\d+]/g, '').replace(/^\+|^00/, '').replace(/^0/, '355');
    setReady({ link, text, phone, email: client?.email || '' });
    onSent?.();
  };
  const copy = () => void navigator.clipboard.writeText(ready!.text).then(() => setMsg(sq ? 'Mesazhi u kopjua.' : 'Message copied.'), () => setMsg(sq ? 'Zgjidhni mesazhin dhe kopjojeni.' : 'Select the message and copy it.'));

  return <div className="service-link">
    {!ready ? <button type="button" className={primary ? 'primary-btn' : 'secondary-btn'} disabled={busy} onClick={() => void create()}>{busy ? (sq ? 'Duke u përgatitur…' : 'Preparing…') : (sq ? 'Përgatit mesazhin për klientin' : 'Prepare the message for the client')}</button> : <>
      <textarea readOnly rows={5} aria-label={sq ? 'Mesazhi për klientin' : 'Message for the client'} value={ready.text} onFocus={e => e.target.select()} />
      <div className="parts-actions">
        <button type="button" className="primary-btn" onClick={copy}>{sq ? 'Kopjo mesazhin' : 'Copy message'}</button>
        {ready.phone.length > 7 && <a className="secondary-btn" target="_blank" rel="noreferrer" href={`https://wa.me/${ready.phone}?text=${encodeURIComponent(ready.text)}`}>WhatsApp</a>}
        {ready.email && <a className="secondary-btn" href={`mailto:${encodeURIComponent(ready.email)}?subject=${encodeURIComponent(sq ? 'Mirëmbajtja e automjetit' : 'Vehicle maintenance')}&body=${encodeURIComponent(ready.text)}`}>{sq ? 'Email' : 'Email'}</a>}
      </div>
      <small>{sq ? 'Lidhja shfaqet vetëm tani. Mund të krijoni një të re në çdo kohë.' : 'The link is only shown now. You can create a new one at any time.'}</small></>}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
  </div>;
}
