'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import LanguageSelect from '@/components/LanguageSelect';
import Logo from '@/components/Logo';
import { supabase } from '@/lib/supabase';
import { sayError, useLang } from '@/lib/language';

type Vehicle = { company: string; plate: string; vehicle: string };
const empty = { name: '', phone: '', description: '', odometer: '', drive: '' };

/** Opened by the QR code on the vehicle: staff go to the vehicle, anyone else can report a problem without an account. */
export default function VehicleCode() {
  const { id } = useParams<{ id: string }>();
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [vehicle, setVehicle] = useState<Vehicle | null | undefined>(undefined);
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    void (async () => {
      const { data: { session } } = await supabase!.auth.getSession();
      if (session) return window.location.replace('/?vehicle=' + encodeURIComponent(id));
      if (!/^[0-9a-f-]{36}$/i.test(id)) return setVehicle(null);
      const r = await supabase!.rpc('get_report_vehicle', { p_vehicle: id });
      if (r.error) setError(r.error.message);
      setVehicle((r.data as Vehicle) || null);
    })();
  }, [id]);

  const send = async () => {
    if (!form.description.trim()) return setError('Describe the problem.');
    if (!form.drive) return setError('Say whether the vehicle is safe to drive.');
    if (!form.name.trim()) return setError('Enter your name.');
    setBusy(true); setError('');
    const r = await supabase!.rpc('submit_driver_report', { p_vehicle: id, p_name: form.name, p_phone: form.phone, p_description: form.description, p_can_drive: form.drive === 'yes', p_odometer: form.odometer ? Math.round(Number(form.odometer)) : null });
    setBusy(false);
    if (r.error) return setError(r.error.message);
    setSent(true); window.scrollTo(0, 0);
  };
  const type = (key: keyof typeof empty) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  return <main className="client-quote driver-form"><div className="panel">
    <div className="client-quote-head"><span className="login-brand"><Logo size={36} /><b className="wordmark">{vehicle?.company || 'KARVAN'}</b></span><LanguageSelect /></div>
    {vehicle === undefined ? <p>{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>
      : !vehicle ? <p role="alert">{error ? sayError(error, lang) : sq ? 'Ky kod nuk i përket asnjë automjeti në përdorim.' : 'This code does not belong to a vehicle in use.'}</p> : <>
      <h1>{sent ? (sq ? 'Raporti u dërgua' : 'Report sent') : (sq ? 'Raporto një problem' : 'Report a problem')}</h1>
      <p className="driver-car"><b>{vehicle.plate}</b> {vehicle.vehicle}</p>
      {sent ? <><p className="notice" role="status">{sq ? 'Faleminderit! Servisi e mori raportin tuaj.' : 'Thank you! The workshop has received your report.'}{form.drive === 'no' && (sq ? ' Mos e përdorni automjetin derisa t’ju kontaktojnë.' : ' Do not use the vehicle until they contact you.')}</p>
        <button type="button" className="secondary-btn" onClick={() => { setForm({ ...empty, name: form.name, phone: form.phone }); setSent(false); }}>{sq ? 'Raporto një problem tjetër' : 'Report another problem'}</button></>
      : <form noValidate onSubmit={e => { e.preventDefault(); void send(); }}>
        <label>{sq ? 'Cili është problemi?' : 'What is the problem?'}<textarea rows={4} maxLength={2000} value={form.description} onChange={type('description')} placeholder={sq ? 'P.sh. zhurmë kur frenoj, u ndez llamba e motorit' : 'E.g. noise when braking, the engine light came on'} /></label>
        <fieldset><legend>{sq ? 'A është automjeti i sigurt për udhëtim?' : 'Is the vehicle safe to drive?'}</legend><div className="drive-choice">{[['yes', sq ? 'Po' : 'Yes'], ['no', sq ? 'Jo' : 'No']].map(([v, t]) => <button type="button" key={v} className={v} aria-pressed={form.drive === v} onClick={() => setForm({ ...form, drive: v })}>{t}</button>)}</div></fieldset>
        <label>{sq ? 'Kilometrazhi (opsional)' : 'Mileage (optional)'}<input type="number" min="0" inputMode="numeric" value={form.odometer} onChange={type('odometer')} /></label>
        <label>{sq ? 'Emri juaj' : 'Your name'}<input maxLength={120} autoComplete="name" value={form.name} onChange={type('name')} /></label>
        <label>{sq ? 'Telefoni (opsional)' : 'Phone (optional)'}<input type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={type('phone')} /></label>
        {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
        <button type="submit" className="primary-btn" disabled={busy}>{busy ? (sq ? 'Duke dërguar...' : 'Sending...') : (sq ? 'Dërgo raportin' : 'Send report')}</button></form>}
    </>}
    {vehicle !== undefined && <p className="staff-link"><a href={`/login?next=${encodeURIComponent(`/vehicle/${id}`)}`}>{sq ? 'Punoni në servis? Hyni në llogari' : 'Work at the workshop? Sign in'}</a></p>}
  </div></main>;
}
