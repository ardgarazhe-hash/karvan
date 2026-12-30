'use client';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { conditions, conditionText, dateText, fuelText, fuels, levelText, numberLocale, sayError, usageText, useLang } from '@/lib/language';

type Method = 'day' | 'reading' | 'month';
type Inputs = { method: Method; kmDay: string; days: string; pastKm: string; pastDate: string; month: string };
type Service = { sq: string; en: string; km: number | null; months: number | null; custom: boolean; expected_at: string | null; price: number; per_year: number };
type Result = { level: string; km_month: number; services: Service[] };
type Props = { onBack: () => void; vehicle: { id: string | number; plate: string; make: string; model: string; km: number; usage_category?: string; fuel?: string }; onPlanned: () => void; onOpenPlan: () => void };

const empty: Inputs = { method: 'day', kmDay: '', days: '6', pastKm: '', pastDate: '', month: '' };

/** A page of its own: how much and how hard the vehicle works. The answers give the km per month and the maintenance plan. */
export default function UsagePlan({ vehicle, onBack, onPlanned, onOpenPlan }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const id = String(vehicle.id);
  const [form, setForm] = useState<Inputs>(empty);
  const [usage, setUsage] = useState(vehicle.usage_category || 'CITY');
  const [fuel, setFuel] = useState(vehicle.fuel || '');
  const [hard, setHard] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase!.from('service_programs').select('status,km_per_month,usage_conditions,usage_inputs').eq('vehicle_id', id).maybeSingle();
    if (error) return setMsg(error.message);
    setStatus(data?.status || null); setHard(data?.usage_conditions || []);
    setForm(data?.usage_inputs ? { ...empty, ...data.usage_inputs } : data?.km_per_month ? { ...empty, method: 'month', month: String(data.km_per_month) } : empty);
    setReady(true);
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const n = (value: number, digits = 0) => value.toLocaleString(numberLocale(lang), { maximumFractionDigits: digits });
  const elapsed = form.pastDate ? Math.floor((Date.now() - new Date(`${form.pastDate}T12:00:00`).getTime()) / 864e5) : 0;
  const kmMonth = Math.round(form.method === 'month' ? Number(form.month) : form.method === 'day' ? Number(form.kmDay) * Number(form.days) * 52 / 12
    : form.pastKm.trim() && elapsed >= 14 ? (vehicle.km - Number(form.pastKm)) / elapsed * 30 : 0);
  // The result belongs to the answers it was worked out from.
  const change = (work: () => void) => { setResult(null); setMsg(''); work(); };
  const edit = (patch: Partial<Inputs>) => change(() => setForm({ ...form, ...patch }));
  const number = (key: 'kmDay' | 'days' | 'pastKm' | 'month', label: string, max?: number) =>
    <label>{label}<input type="number" min="0" max={max} inputMode="numeric" value={form[key]} onChange={e => edit({ [key]: e.target.value })} /></label>;

  const run = async (save: boolean) => {
    if (form.method === 'day' && Number(form.days) > 7) return setMsg('A week has at most 7 days.');
    if (form.method === 'reading' && !(elapsed >= 14 && form.pastKm.trim() && Number(form.pastKm) < vehicle.km)) return setMsg('Enter an earlier reading, at least 14 days old and below the current mileage.');
    if (save && status && status !== 'review' && !confirm(sq ? 'Intervalet e planit do të llogariten përsëri. Shërbimet me vlera të vendosura me dorë nuk ndryshojnë. Të vazhdohet?' : 'The intervals of the plan will be worked out again. Services with values set by hand do not change. Continue?')) return;
    setBusy(true); setMsg('');
    const { data, error } = await supabase!.rpc('plan_from_usage', { p_vehicle: id, p_km_month: kmMonth, p_usage: usage, p_conditions: hard, p_fuel: fuel || null, p_inputs: form, p_save: save });
    setBusy(false);
    if (error) return setMsg(error.message);
    if (save) { onPlanned(); onOpenPlan(); } else setResult(data as Result);
  };

  const yearly = result?.services.reduce((sum, s) => sum + Number(s.price) * Number(s.per_year), 0) || 0;
  const methods: [Method, string][] = [['day', sq ? 'Nga dita e punës' : 'From a working day'], ['reading', sq ? 'Nga një kilometrazh i mëparshëm' : 'From an earlier reading'], ['month', sq ? 'E di sa km në muaj' : 'I know the km per month']];
  return <section className="panel plan-page usage-plan">
    <div className="plan-head"><button type="button" className="secondary-btn" onClick={onBack}><ArrowLeft size={18} />{sq ? 'Automjeti' : 'Vehicle'}</button>
      <h2>{vehicle.plate} <small>{vehicle.make} {vehicle.model} · {sq ? 'Përdorimi dhe plani' : 'Usage and plan'}</small></h2>
      {status && <button type="button" className="secondary-btn" onClick={onOpenPlan}>{sq ? 'Hap planin' : 'Open plan'}</button>}</div>
    <p className="muted">{sq ? 'Përgjigjuni si punon automjeti. Aplikacioni llogarit kilometrat dhe sa shpesh ndërrohet çdo pjesë.' : 'Answer how the vehicle works. The app works out the km and how often each part is changed.'}</p>
    {ready && <>
      <div className="segments" role="group" aria-label={sq ? 'Si llogariten kilometrat' : 'How the km are worked out'}>{methods.map(([key, label]) => <button type="button" key={key} aria-pressed={form.method === key} onClick={() => edit({ method: key })}>{label}</button>)}</div>
      <div className="form-grid">
        {form.method === 'day' && <>{number('kmDay', sq ? 'Km në një ditë pune' : 'Km on a working day')}{number('days', sq ? 'Ditë pune në javë' : 'Working days per week', 7)}</>}
        {form.method === 'reading' && <>{number('pastKm', sq ? 'Kilometrazhi i mëparshëm' : 'Earlier mileage')}<label>{sq ? 'Data e tij' : 'Date of that reading'}<input type="date" value={form.pastDate} onChange={e => edit({ pastDate: e.target.value })} /></label></>}
        {form.method === 'month' && number('month', sq ? 'Km në muaj' : 'Km per month')}
        <label>{sq ? 'Përdorimi kryesor' : 'Main use'}<select value={usage} onChange={e => change(() => setUsage(e.target.value))}>{['CITY', 'HIGHWAY', 'FULL LOAD'].map(u => <option key={u} value={u}>{usageText(u, lang)}</option>)}</select></label>
        <label>{sq ? 'Karburanti' : 'Fuel'}<select value={fuel} onChange={e => change(() => setFuel(e.target.value))}><option value="">{sq ? 'Zgjidhni' : 'Select'}</option>{fuels.map(f => <option key={f} value={f}>{fuelText(f, lang)}</option>)}</select></label>
      </div>
      <fieldset className="plan-options usage-conditions"><legend>{sq ? 'Kushte të vështira' : 'Hard conditions'}</legend>{conditions.map(c => <label key={c}><input type="checkbox" checked={hard.includes(c)}
        onChange={e => change(() => setHard(e.target.checked ? [...hard, c] : hard.filter(x => x !== c)))} />{conditionText(c, lang)}</label>)}</fieldset>
      <p className="usage-total" aria-live="polite">{kmMonth > 0 ? <><b>{n(kmMonth)} km</b> {sq ? 'në muaj' : 'per month'} · <b>{n(kmMonth * 12)} km</b> {sq ? 'në vit' : 'per year'}</> : <span className="muted">{sq ? 'Plotësoni kilometrat për të parë llogaritjen.' : 'Fill in the km to see the calculation.'}</span>}</p>
    </>}
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
    {result && <div className="usage-result">
      <p>{sq ? 'Shpeshtësia e ndërrimit' : 'Change frequency'}: <b>{levelText(result.level, lang)}</b></p>
      <ul>{result.services.map(s => <li key={s.sq}><b>{sq ? s.sq : s.en}</b>
        <span>{[s.km && `${n(s.km)} km`, s.months && `${s.months} ${sq ? 'muaj' : 'months'}`].filter(Boolean).join(sq ? ' ose ' : ' or ')}{s.custom && <small>{sq ? 'Vlera juaj' : 'Your value'}</small>}</span>
        <span>{n(Number(s.per_year), 1)}× {sq ? 'në vit' : 'per year'}</span>
        <span>{s.expected_at && <>{sq ? 'Rreth' : 'Around'} {dateText(new Date(`${s.expected_at}T12:00:00`), lang)}</>}</span></li>)}</ul>
      {!result.services.length && <p>{sq ? 'Databaza nuk ka pjesë për këtë automjet.' : 'The database has no parts for this vehicle.'}</p>}
      {yearly > 0 && <p>{sq ? 'Kosto e parashikuar në vit' : 'Expected cost per year'}: <b>{n(yearly, 2)} EUR</b></p>}
      <p className="muted">{sq ? 'Vlera të përgjithshme. Kontrollojini me udhëzimet e prodhuesit.' : 'General values. Check them against the manufacturer’s instructions.'}</p>
    </div>}
    <div className="parts-actions">
      <button type="button" className={result ? 'secondary-btn' : 'primary-btn'} disabled={!ready || busy || !(kmMonth > 0)} onClick={() => void run(false)}>{sq ? 'Llogarit planin' : 'Work out the plan'}</button>
      {result && <button type="button" className="primary-btn" disabled={busy} onClick={() => void run(true)}>{status && status !== 'review' ? (sq ? 'Përditëso planin' : 'Update the plan') : (sq ? 'Krijo planin e mirëmbajtjes' : 'Create the maintenance plan')}</button>}</div>
  </section>;
}
