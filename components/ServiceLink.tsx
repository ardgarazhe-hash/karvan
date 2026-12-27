'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, useLang } from '@/lib/language';
import ClientMessage, { clientOf, hello, type Message } from './ClientMessage';

/** Creates the client's private link to the maintenance plan and its appointments, with a message ready to send. */
export default function ServiceLink({ vehicleId, visit, primary = true, onSent }: { vehicleId: string; visit?: string | null; primary?: boolean; onSent?: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [ready, setReady] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const create = async () => {
    setBusy(true); setMsg('');
    const who = await clientOf({ vehicle: vehicleId });
    const r = who.error ? { data: null, error: who.error } : await supabase!.rpc('create_service_link', { p_vehicle: vehicleId });
    setBusy(false);
    if (r.error) return setMsg(r.error.message);
    const plate = who.plate;
    const when = visit ? dateText(new Date(visit), lang, 'dateTime') : '';
    const text = [hello(who.name, sq),
      when ? (sq ? `Servisi i radhës për automjetin ${plate} propozohet më ${when}.` : `The next service for vehicle ${plate} is proposed for ${when}.`)
        : (sq ? `Plani i mirëmbajtjes për automjetin ${plate} është gati.` : `The maintenance plan for vehicle ${plate} is ready.`),
      sq ? 'Shihni shërbimet, çmimet dhe takimin, dhe konfirmoni këtu:' : 'See the services, prices and appointment, and confirm here:', `${location.origin}/plan/${r.data}`].join('\n');
    setReady({ ...who, text, subject: sq ? 'Mirëmbajtja e automjetit' : 'Vehicle maintenance' });
    onSent?.();
  };

  return <div className="service-link">
    {!ready ? <button type="button" className={primary ? 'primary-btn' : 'secondary-btn'} disabled={busy} onClick={() => void create()}>{busy ? (sq ? 'Duke u përgatitur…' : 'Preparing…') : (sq ? 'Përgatit mesazhin për klientin' : 'Prepare the message for the client')}</button> : <ClientMessage message={ready} />}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
  </div>;
}
