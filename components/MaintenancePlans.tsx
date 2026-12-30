'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { dateText, fuelText, fuels, levelText, numberLocale, say, sayError, useLang, visitText } from '@/lib/language';
import type { Target } from '@/lib/tasks';
import ServiceLink from './ServiceLink';
import ServiceTimeline, { type Timeline } from './ServiceTimeline';

type Vehicle = { id: string | number; plate: string; make?: string; model?: string; km?: number; fuel?: string; status?: string };
type Plan = { id: string; vehicle_id: string; code: string | null; name: string; name_en: string | null; interval_km: number | null; interval_days: number | null; last_done_km: number | null; last_done_at: string | null;
  parts_price: number; labour_price: number; active: boolean; expected_at: string | null; next_due_km: number | null; frequency: string | null };
/** A part from the database, with the frequency for every kind of use. */
type Option = { code: string; name: string; name_en: string | null; parts_price: number; labour_price: number; active: boolean } & Record<`${Level}_km` | `${Level}_months`, number | null>;
type Level = 'normal' | 'hard' | 'severe';
type Program = { vehicle_id: string; status: 'review' | 'active' | 'paused'; technician_id: string | null; km_per_month: number | null; started_at: string; last_error: string | null; group_days: number };
type Approval = { id: string; vehicle_id: string; status: string; client_name: string | null; client_note: string | null; responded_at: string | null; valid_until: string | null; recorded_by: string | null };
type Visit = { id: string; vehicle_id: string; appointment_at: string; appointment_state: string | null; planned_confirmed_at: string | null };
type Template = { id: string; code: string; name: string; name_en: string | null; make: string | null; model: string | null; fuels: string[] | null; interval_km: number | null; interval_months: number | null; hard_km: number | null; hard_months: number | null; severe_km: number | null; severe_months: number | null; parts_price: number; labour_price: number; active: boolean };
/** One editable service, of a vehicle or of the standard list. Numbers stay text while typing. */
type Row = { id: string; name: string; name_en: string; km: string; months: string; lastKm: string; lastAt: string; parts: string; labour: string; active: boolean; expected?: string | null; make: string; model: string; fuels: string[] | null; code?: string; frequency: string; hardKm: string; hardMonths: string; severeKm: string; severeMonths: string };

const text = (x: number | string | null | undefined) => x == null ? '' : String(x);
const blank: Row = { id: '', name: '', name_en: '', km: '', months: '', lastKm: '', lastAt: '', parts: '0', labour: '0', active: true, make: '', model: '', fuels: null, frequency: 'custom', hardKm: '', hardMonths: '', severeKm: '', severeMonths: '' };
const levels: Level[] = ['normal', 'hard', 'severe'];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const day = (x: string) => new Date(`${x.slice(0, 10)}T12:00:00`);

function Rows({ rows, standard, options = [], onChange }: { rows: Row[]; standard: boolean; options?: Option[]; onChange: (rows: Row[]) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [shown, setShown] = useState(-1); // one service is open at a time
  const edit = (n: number, patch: Partial<Row>) => onChange(rows.map((r, i) => i === n ? { ...r, ...patch } : r));
  // Typed values are the admin's own; they stay when the use of the vehicle changes.
  const number = (n: number, key: 'km' | 'months' | 'lastKm' | 'parts' | 'labour' | 'hardKm' | 'hardMonths' | 'severeKm' | 'severeMonths', label: string, auto = '') =>
    <label>{label}<input type="number" min="0" step={key === 'parts' || key === 'labour' ? '0.01' : '1'} inputMode="numeric" placeholder={auto} disabled={!standard && !rows[n].active} value={rows[n][key]} onChange={e => edit(n, { [key]: e.target.value, ...(!standard && (key === 'km' || key === 'months') ? { frequency: 'custom' } : {}) })} /></label>;
  const every = (km: number | null, months: number | null) => [km && `${km.toLocaleString(numberLocale(lang))} km`, months && `${months} ${sq ? 'muaj' : 'months'}`].filter(Boolean).join(' / ');
  const frequency = (r: Row, n: number) => {
    const o = options.find(x => x.code === r.code);
    // Two kinds of use can have the same interval, for example a battery: shown once.
    const shown = o ? levels.filter((l, i) => l === r.frequency || !levels.some((x, j) => (x === r.frequency || j < i) && x !== l && o[`${x}_km`] === o[`${l}_km`] && o[`${x}_months`] === o[`${l}_months`])) : [];
    return o && <label className="plan-frequency">{sq ? 'Sa shpesh ndërrohet' : 'How often it is changed'}<select disabled={!r.active} value={r.frequency}
      onChange={e => { const l = e.target.value as Level | 'custom'; edit(n, l === 'custom' ? { frequency: l } : { frequency: l, km: text(o[`${l}_km`]), months: text(o[`${l}_months`]) }); }}>
      {shown.map(l => <option key={l} value={l}>{levelText(l, lang)}: {every(o[`${l}_km`], o[`${l}_months`])}</option>)}<option value="custom">{levelText('custom', lang)}</option></select></label>;
  };
  const auto = (r: Row, part: number) => !(Number(r.km) > 0) ? '' : String(r.make.trim() ? Number(r.km) : Math.max(1000, Math.round(Number(r.km) * part / 1000) * 1000));
  const unused = options.filter(o => !rows.some(r => r.code === o.code));
  return <div className="plan-rows">
    {rows.map((r, n) => { const km = Number(r.km), months = Number(r.months), price = (Number(r.parts) || 0) + (Number(r.labour) || 0), car = [r.make, r.model].filter(x => x.trim()).join(' '); return <div className={`plan-row ${r.active ? '' : 'off'} ${shown === n ? 'open' : ''}`} key={r.id || `new-${n}`}>
      <div className="plan-name">
        <label className="plan-on"><input type="checkbox" checked={r.active} onChange={e => edit(n, { active: e.target.checked })} aria-label={`${standard ? (sq ? 'Në çdo plan të ri' : 'In every new plan') : (sq ? 'Përfshije' : 'Include')}: ${sq ? r.name : r.name_en || r.name}`} title={standard ? (sq ? 'Në çdo plan të ri' : 'In every new plan') : undefined} /></label>
        <button type="button" className="plan-line" aria-expanded={shown === n} onClick={() => setShown(shown === n ? -1 : n)}>
          <b>{(sq ? r.name : r.name_en || r.name) || (sq ? 'Shërbim i ri' : 'New service')}{standard && car && <small>{car}</small>}</b>
          <span className={km > 0 || months > 0 ? '' : 'plan-error'}>{every(km, months) || (sq ? 'Mungon intervali' : 'No interval')}</span>
          <span>{!standard && r.active && r.expected ? dateText(day(r.expected), lang) : ''}</span>
          <span>{price ? `${price.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR` : (sq ? 'Pa çmim' : 'No price')}</span>
          <em>{shown === n ? (sq ? 'Mbyll' : 'Close') : (sq ? 'Ndrysho' : 'Edit')}</em></button>
      </div>
      {shown === n && <div className="plan-edit">
      <label className="plan-title">{sq ? 'Emri i shërbimit' : 'Service name'}<input value={sq ? r.name : r.name_en || r.name}
        onChange={e => edit(n, sq ? { name: e.target.value } : r.name_en ? { name_en: e.target.value } : { name: e.target.value })} /></label>
      {!standard && frequency(r, n)}
      {standard && <div className="plan-levels">{levels.map(l => <fieldset key={l}><legend>{levelText(l, lang)}</legend>
        {l === 'normal' ? <>{number(n, 'km', 'Km')}{number(n, 'months', sq ? 'Muaj' : 'Months')}</> : l === 'hard' ? <>{number(n, 'hardKm', 'Km', auto(r, 0.8))}{number(n, 'hardMonths', sq ? 'Muaj' : 'Months', r.months)}</>
          : <>{number(n, 'severeKm', 'Km', auto(r, 0.7))}{number(n, 'severeMonths', sq ? 'Muaj' : 'Months', r.months)}</>}</fieldset>)}</div>}
      <div className="plan-fields">
        {!standard && <>{number(n, 'km', sq ? 'Çdo (km)' : 'Every (km)')}{number(n, 'months', sq ? 'Çdo (muaj)' : 'Every (months)')}
          {number(n, 'lastKm', sq ? 'Bërë në (km)' : 'Last done at (km)')}
          <label>{sq ? 'Bërë më' : 'Last done on'}<input type="date" max={today()} disabled={!r.active} value={r.lastAt} onChange={e => edit(n, { lastAt: e.target.value })} /></label></>}
        {standard && <><label>{sq ? 'Marka' : 'Make'}<input placeholder={sq ? 'Të gjitha' : 'All'} value={r.make} onChange={e => edit(n, { make: e.target.value })} /></label>
          <label>{sq ? 'Modeli' : 'Model'}<input placeholder={sq ? 'Të gjitha' : 'All'} value={r.model} onChange={e => edit(n, { model: e.target.value })} /></label></>}
        {number(n, 'parts', sq ? 'Pjesët (EUR)' : 'Parts (EUR)')}{number(n, 'labour', sq ? 'Puna (EUR)' : 'Labour (EUR)')}
      </div>
      {!standard && r.active && r.expected && <small className="plan-next">{sq ? 'Radha tjetër rreth' : 'Next around'} {dateText(day(r.expected), lang)}</small>}
      {standard && <div className="plan-fuels">{fuels.map(f => <label key={f}><input type="checkbox" checked={!r.fuels || r.fuels.includes(f)}
        onChange={e => { const next = e.target.checked ? [...(r.fuels || []), f] : (r.fuels || [...fuels]).filter(x => x !== f); if (next.length) edit(n, { fuels: next.length === fuels.length ? null : next }); }} />{fuelText(f, lang)}</label>)}</div>}
      <button type="button" className="text-btn plan-remove" onClick={() => { setShown(-1); onChange(rows.filter((_, i) => i !== n)); }}><X size={16} />{sq ? 'Hiq shërbimin' : 'Remove service'}</button></div>}
    </div>; })}
    {!standard && unused.length > 0 && <div className="plan-ask"><label>{sq ? 'Shto një pjesë nga databaza' : 'Add a part from the database'}<select value="" onChange={e => { const o = options.find(x => x.code === e.target.value); if (!o) return;
      const l = (rows.find(r => r.frequency !== 'custom')?.frequency || 'normal') as Level; // as the rest of the plan
      onChange([...rows, { ...blank, code: o.code, name: o.name, name_en: o.name_en || '', frequency: l, km: text(o[`${l}_km`]), months: text(o[`${l}_months`]), parts: text(o.parts_price), labour: text(o.labour_price) }]); }}>
      <option value="">{sq ? 'Zgjidhni pjesën' : 'Select a part'}</option>{unused.map(o => <option key={o.code} value={o.code}>{sq ? o.name : o.name_en || o.name} · {every(o.normal_km, o.normal_months)}</option>)}</select></label></div>}
    <button type="button" className="secondary-btn plan-add" onClick={() => { setShown(rows.length); onChange([...rows, { ...blank }]); }}><Plus size={18} />{standard ? (sq ? 'Shto pjesë ose shërbim' : 'Add a part or service') : (sq ? 'Shto shërbim tjetër' : 'Add another service')}</button>
  </div>;
}

/** Maintenance plans: proposed after the first inspection, reviewed by the admin, approved once by the client. */
export default function MaintenancePlans({ toolbar, vehicles, lang, target, onTargetDone, onChanged, onOpen }: { toolbar?: ReactNode; vehicles: Vehicle[]; lang: 'sq' | 'en'; target?: Target | null; onTargetDone?: () => void; onChanged?: () => void; onOpen?: (target: Target) => void }) {
  const sq = lang === 'sq';
  const [data, setData] = useState<{ programs: Program[]; plans: Plan[]; approvals: Approval[]; visits: Visit[]; technicians: { id: string; full_name: string }[]; history: { id: string; vehicle_id: string; title: string; next_due: string }[] } | null>(null);
  const [openId, setOpenId] = useState('');
  const [fromCar, setFromCar] = useState(false); // opened from the vehicle card: closing it goes back there
  const [rows, setRows] = useState<Row[]>([]);
  const [setup, setSetup] = useState({ technician: '', km: '', auto: true, remember: false });
  const [dirty, setDirty] = useState(false);
  const [standard, setStandard] = useState<Row[] | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [choice, setChoice] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [p, m, a, w, t, h] = await Promise.all([
      allRows(() => supabase!.from('service_programs').select('*', counted).order('vehicle_id')), allRows(() => supabase!.from('maintenance_plans').select('*', counted).order('name').order('id')),
      allRows(() => supabase!.from('service_approvals').select('id,vehicle_id,status,client_name,client_note,responded_at,valid_until,recorded_by', counted).neq('status', 'replaced').order('created_at', { ascending: false }).order('id')),
      supabase!.from('work_orders').select('id,vehicle_id,appointment_at,appointment_state,planned_confirmed_at').eq('planned_service', true).in('status', ['open', 'approved', 'in_progress', 'waiting_parts']),
      supabase!.from('profiles').select('id,full_name').eq('role', 'technician').eq('active', true).order('full_name'),
      allRows(() => supabase!.from('maintenance_events').select('id,vehicle_id,title,next_due', counted).not('next_due', 'is', null).order('next_due').order('id'))
    ]);
    const error = p.error || m.error || a.error || w.error || t.error || h.error;
    if (error) { setMsg(error.message); return null; }
    const next = { programs: (p.data || []) as Program[], plans: (m.data || []) as Plan[], approvals: (a.data || []) as Approval[], visits: (w.data || []) as Visit[], technicians: t.data || [], history: (h.data || []) as any[] };
    setData(next); return next;
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    setOptions([]);
    if (!openId) return;
    let alive = true;
    void supabase!.rpc('vehicle_service_options', { p_vehicle: openId }).then(r => { if (!alive) return; if (r.error) setMsg(r.error.message); else setOptions(r.data as Option[]); });
    return () => { alive = false; };
  }, [openId, data]);

  // The visits of the vehicle that is open, or of all vehicles.
  useEffect(() => {
    if (!data) return;
    let alive = true;
    setTimeline(null);
    void supabase!.rpc('service_timeline', { p_vehicle: openId || null }).then(r => { if (!alive) return; if (r.error) setMsg(r.error.message); else setTimeline(r.data as Timeline); });
    return () => { alive = false; };
  }, [openId, data]);

  const show = useCallback((id: string, from: NonNullable<typeof data>) => {
    const p = from.programs.find(x => x.vehicle_id === id);
    setOpenId(id); setStandard(null); setDirty(false);
    // In a proposal every service is ticked; afterwards the ticks show what is in the plan.
    setRows(from.plans.filter(x => x.vehicle_id === id).map(x => ({ ...blank, id: x.id, code: x.code || undefined, frequency: x.frequency || 'custom', name: x.name, name_en: x.name_en || '', km: text(x.interval_km), months: x.interval_days ? String(Math.round(x.interval_days / 30)) : '',
      lastKm: text(x.last_done_km), lastAt: x.last_done_at?.slice(0, 10) || '', parts: text(x.parts_price), labour: text(x.labour_price), active: x.active || p?.status === 'review', expected: x.expected_at })));
    setSetup({ technician: p?.technician_id || '', km: text(p?.km_per_month), auto: p?.status !== 'paused', remember: false });
  }, []);
  // From a notification or the vehicle card: straight to that vehicle.
  useEffect(() => {
    if (target?.kind !== 'plans') return;
    void load().then(next => { if (next && vehicles.some(v => String(v.id) === target.id)) { show(target.id, next); setFromCar(target.focus === 'vehicle'); window.scrollTo(0, 0); } onTargetDone?.(); });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // The plan is a page of its own: saving it, or going back, closes it.
  const leave = (done = '') => {
    setDirty(false); window.scrollTo(0, 0);
    if (fromCar && onOpen) onOpen({ kind: 'vehicle', id: openId, focus: '.plan-summary' }); else { setOpenId(''); setMsg(done); }
  };
  const back = () => { if (!dirty || confirm(sq ? 'Ndryshimet nuk janë ruajtur. Të dilni pa i ruajtur?' : 'The changes are not saved. Leave without saving?')) leave(); };
  const act = async (work: () => PromiseLike<{ error: { message: string } | null }>, done: string) => {
    setBusy(true); setMsg('');
    const { error } = await work();
    setBusy(false);
    if (error) { setMsg(error.message); return false; }
    const next = await load();
    if (next && openId) show(openId, next);
    setMsg(done); onChanged?.(); return true;
  };
  const start = async (id: string, fuel?: string) => {
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc('start_service_program', { p_vehicle: id, p_fuel: fuel || null });
    setBusy(false);
    if (error) return setMsg(error.message);
    const next = await load(); if (next) { if (id !== openId) setFromCar(false); show(id, next); } onChanged?.();
  };
  const save = async () => {
    if (rows.some(r => r.active && !(Number(r.parts) + Number(r.labour) > 0)) && !confirm(sq ? 'Disa shërbime nuk kanë çmim. Klienti do t’i shohë si falas. Të vazhdohet?' : 'Some services have no price. The client will see them as free. Continue?')) return;
    const plate = vehicles.find(v => String(v.id) === openId)?.plate || '', approved = data?.approvals.find(a => a.vehicle_id === openId)?.status === 'accepted';
    const done = await act(() => supabase!.rpc('save_service_program', { p_vehicle: openId, p_technician: setup.technician || null, p_km_month: Number(setup.km) || null, p_auto: setup.auto, p_remember: setup.remember,
      p_items: rows.map(r => ({ id: r.id || null, code: r.code || null, frequency: r.frequency, name: r.name, name_en: r.name_en, interval_km: Number(r.km) || null, interval_months: Number(r.months) || null, last_done_km: r.lastKm.trim() ? Number(r.lastKm) : null, last_done_at: r.lastAt || null, parts_price: Number(r.parts) || 0, labour_price: Number(r.labour) || 0, active: r.active })) }),
      sq ? 'Plani u ruajt.' : 'Plan saved.');
    if (done) leave(`${plate}: ${sq ? 'plani u ruajt.' : 'the plan was saved.'}${approved ? '' : sq ? ' Hapeni përsëri për t’ia dërguar klientit.' : ' Open it again to send it to the client.'}`);
  };
  const openStandard = async () => {
    setMsg(''); setRemoved([]);
    const { data: list, error } = await supabase!.from('service_templates').select('*').order('name').order('make', { nullsFirst: true });
    if (error) return setMsg(error.message);
    setOpenId(''); setStandard((list as Template[]).map(t => ({ ...blank, id: t.id, code: t.code, name: t.name, name_en: t.name_en || '', km: text(t.interval_km), months: text(t.interval_months), hardKm: text(t.hard_km), hardMonths: text(t.hard_months), severeKm: text(t.severe_km), severeMonths: text(t.severe_months), parts: text(t.parts_price), labour: text(t.labour_price), active: t.active, make: t.make || '', model: t.model || '', fuels: t.fuels })));
  };
  const saveStandard = async () => {
    const list = standard!.filter(r => r.name.trim());
    if (list.some(r => !(Number(r.km) > 0) && !(Number(r.months) > 0))) return setMsg('Enter an interval in km or months for every service.');
    if (list.some(r => r.model.trim() && !r.make.trim())) return setMsg(sq ? 'Shkruani edhe markën e modelit.' : 'Enter the make of the model too.');
    setBusy(true); setMsg('');
    try {
      const { data: u } = await supabase!.auth.getUser();
      const { data: me, error } = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
      if (error) throw error;
      if (removed.length) { const r = await supabase!.from('service_templates').delete().in('id', removed); if (r.error) throw r.error; }
      for (const r of list) {
        const body = { name: r.name.trim(), name_en: r.name_en.trim() || null, make: r.make.trim() || null, model: r.model.trim() || null, fuels: r.fuels, interval_km: Number(r.km) || null, interval_months: Number(r.months) || null, hard_km: Number(r.hardKm) || null, hard_months: Number(r.hardMonths) || null, severe_km: Number(r.severeKm) || null, severe_months: Number(r.severeMonths) || null,
          parts_price: Number(r.parts) || 0, labour_price: Number(r.labour) || 0, active: r.active };
        const x = r.id ? await supabase!.from('service_templates').update(body).eq('id', r.id) : await supabase!.from('service_templates').insert({ ...body, organization_id: me.organization_id });
        if (x.error) throw x.error;
      }
      setStandard(null); setMsg(sq ? 'Databaza u ruajt.' : 'Database saved.'); window.scrollTo(0, 0);
    } catch (e: any) { setMsg(e?.message || 'Error'); }
    setBusy(false);
  };

  if (!data) return <p style={{ padding: 16 }}>{msg ? sayError(msg, lang) : sq ? 'Duke ngarkuar...' : 'Loading...'}</p>;
  const car = (id: string) => vehicles.find(v => String(v.id) === id);
  const money = (n: number) => `${n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const approvalOf = (id: string) => data.approvals.find(a => a.vehicle_id === id);
  const agreed = (id: string) => { const a = approvalOf(id); return a?.status === 'accepted' && (a.valid_until || '') >= today(); };
  const state = (p: Program): [string, string] => p.status === 'review' ? ['wait', sq ? 'Për t’u shqyrtuar' : 'To review'] : p.last_error ? ['bad', sq ? 'Kërkon vëmendje' : 'Needs attention'] : p.status === 'paused' ? ['off', sq ? 'I ndaluar' : 'Paused']
    : agreed(p.vehicle_id) ? ['good', sq ? 'I miratuar nga klienti' : 'Approved by the client'] : approvalOf(p.vehicle_id)?.status === 'sent' ? ['wait', sq ? 'Në pritje të klientit' : 'Waiting for the client']
    : approvalOf(p.vehicle_id)?.status === 'declined' ? ['bad', sq ? 'Klienti nuk e miratoi' : 'Not approved by the client'] : ['wait', sq ? 'Për t’iu dërguar klientit' : 'To send to the client'];
  const openOrder = onOpen && ((id: string) => onOpen({ kind: 'order', id, focus: '.visit-panel' }));
  const visits = new Set(timeline?.visits.map(v => `${v.day}|${v.customer || v.plate}`)).size;
  const summary = timeline && timeline.separate > visits && <p className="visit-saving"><b>{visits} {visits === 1 ? (sq ? 'vizitë' : 'visit') : (sq ? 'vizita' : 'visits')}</b> {sq ? `në 12 muaj, në vend të ${timeline.separate}.` : `in 12 months, instead of ${timeline.separate}.`}</p>;
  const notice = msg && <p className="notice" role="status">{sayError(msg, lang)}</p>;

  if (standard) return <div className="panel plan-page">
    <div className="plan-head"><button type="button" className="secondary-btn" onClick={() => { setStandard(null); setMsg(''); }}><ArrowLeft size={18} />{sq ? 'Planet' : 'Plans'}</button><h2>{sq ? 'Databaza e pjesëve dhe intervaleve' : 'Parts and intervals database'}</h2></div>
    <p className="muted">{sq ? 'Sa shpesh ndërrohet çdo pjesë, sipas përdorimit. Pjesët e shënuara hyjnë në çdo plan të ri; të tjerat i shtoni te plani i një automjeti. Një rresht me markë dhe model zëvendëson rreshtin e përgjithshëm. Fushat bosh llogariten vetë.' : 'How often each part is changed, by kind of use. Ticked parts go into every new plan; the others can be added to the plan of one vehicle. A row with a make and model replaces the general one. Empty fields are worked out automatically.'}</p>
    <p className="muted">{sq ? 'Vlerat fillestare janë të përgjithshme. Kontrollojini me udhëzimet e prodhuesit.' : 'The starting values are general. Check them against the manufacturer’s instructions.'}</p>
    {notice}<Rows rows={standard} standard onChange={next => { setRemoved(a => [...a, ...standard.filter(r => r.id && !next.some(x => x.id === r.id)).map(r => r.id)]); setStandard(next); }} />
    <div className="parts-actions"><button type="button" className="primary-btn" disabled={busy} onClick={() => void saveStandard()}>{sq ? 'Ruaj databazën' : 'Save database'}</button></div>
  </div>;

  if (openId) {
    const v = car(openId), p = data.programs.find(x => x.vehicle_id === openId), a = approvalOf(openId), visit = data.visits.find(x => x.vehicle_id === openId);
    const total = rows.filter(r => r.active).reduce((n, r) => n + (Number(r.parts) || 0) + (Number(r.labour) || 0), 0);
    return <div className="panel plan-page">
      <div className="plan-head"><button type="button" className="secondary-btn" onClick={back}><ArrowLeft size={18} />{fromCar ? (sq ? 'Automjeti' : 'Vehicle') : (sq ? 'Planet' : 'Plans')}</button>
        <h2>{v?.plate || '—'} <small>{v?.make} {v?.model}</small></h2>{p && <span className={`plan-state ${state(p)[0]}`}>{state(p)[1]}</span>}</div>
      {notice}
      {!p ? <><p>{sq ? 'Ky automjet nuk ka ende plan. Ai krijohet vetë pas inspektimit të parë, ose mund ta krijoni tani.' : 'This vehicle has no plan yet. It is made automatically after the first inspection, or you can create it now.'}</p>
        <button type="button" className="primary-btn" disabled={busy} onClick={() => void start(openId)}>{sq ? 'Krijo planin' : 'Create plan'}</button></> : <>
        {p.last_error && <p role="alert" className="plan-error">{sq ? 'Servisi i fundit nuk u krijua dot' : 'The last service could not be created'}: {sayError(p.last_error, lang)}</p>}
        {p.status === 'review' && <div className="next-step"><b>{sq ? 'Plan i propozuar' : 'Proposed plan'}</b> {sq ? `Bazuar në modelin, karburantin dhe përdorimin. Kontrolloni intervalet dhe çmimet, dhe shkruani kur u bë çdo shërbim. Pa këtë, llogaritja fillon më ${dateText(new Date(p.started_at), lang)}.`
          : `Based on the model, fuel and use. Check the intervals and prices, and enter when each service was last done. Without that, counting starts on ${dateText(new Date(p.started_at), lang)}.`}</div>}
        {p.status === 'review' && !v?.fuel && <div className="plan-ask"><b>{sq ? 'Cili është karburanti?' : 'Which fuel does it use?'}</b>{fuels.map(f => <button type="button" className="secondary-btn" key={f} disabled={busy} onClick={() => void start(openId, f)}>{fuelText(f, lang)}</button>)}</div>}
        <div className="form-grid">
          <label>{sq ? 'Tekniku' : 'Technician'}<select value={setup.technician} onChange={e => { setDirty(true); setSetup({ ...setup, technician: e.target.value }); }}><option value="">{sq ? 'Caktohet më vonë' : 'Assign later'}</option>{data.technicians.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></label>
          <label>{sq ? 'Km në muaj' : 'Km per month'}<input type="number" min="1" inputMode="numeric" value={setup.km} placeholder={sq ? 'Llogaritet vetë' : 'Worked out automatically'} onChange={e => { setDirty(true); setSetup({ ...setup, km: e.target.value }); }} /></label>
        </div>
        <Rows rows={rows} standard={false} options={options} onChange={next => { setDirty(true); setRows(next); }} />
        <p className="client-quote-total">{sq ? 'Të gjitha shërbimet, nga një herë' : 'All services, once each'}: <b>{money(total)}</b></p>
        <div className="plan-options">
          <label><input type="checkbox" checked={setup.auto} onChange={e => { setDirty(true); setSetup({ ...setup, auto: e.target.checked }); }} />{sq ? 'Krijo urdhrin e punës dhe takimin vetë, 10 ditë përpara' : 'Create the work order and appointment automatically, 10 days ahead'}</label>
          <label><input type="checkbox" checked={setup.remember} onChange={e => { setDirty(true); setSetup({ ...setup, remember: e.target.checked }); }} />{sq ? `Përdor këto vlera për çdo ${v?.make || ''} ${v?.model || ''} të ri` : `Use these values for every new ${v?.make || ''} ${v?.model || ''}`}</label></div>
        <div className="parts-actions"><button type="button" className="primary-btn" disabled={busy || (!dirty && p.status !== 'review')} onClick={() => void save()}>{p.status === 'review' ? (sq ? 'Ruaj dhe aktivizo planin' : 'Save and activate the plan') : (sq ? 'Ruaj planin' : 'Save plan')}</button></div>
        {p.status !== 'paused' && <section className="order-section plan-timeline"><strong>{sq ? 'Kalendari i vizitave' : 'Visit timeline'}</strong>
          <p className="muted">{sq ? 'Shërbimet bashkohen në sa më pak vizita. Një shërbim mund të bëhet më herët, por jo më vonë se afati.' : 'Services are grouped into as few visits as possible. A service may be done earlier, but not after it is due.'}</p>
          <label>{sq ? 'Sa më herët mund të bëhet një shërbim' : 'How much earlier a service may be done'}<select value={p.group_days} disabled={busy || dirty} onChange={e => void act(() => supabase!.rpc('set_service_grouping', { p_vehicle: openId, p_days: Number(e.target.value) }), sq ? 'Kalendari u përditësua.' : 'Timeline updated.')}>
            <option value={30}>{sq ? 'Deri në 1 muaj' : 'Up to 1 month'}</option><option value={60}>{sq ? 'Deri në 2 muaj' : 'Up to 2 months'}</option><option value={90}>{sq ? 'Deri në 3 muaj (më pak vizita)' : 'Up to 3 months (fewest visits)'}</option></select></label>
          {dirty && <p className="muted">{sq ? 'Ruani planin për të parë kalendarin e ri.' : 'Save the plan to see the new timeline.'}</p>}
          {summary}{timeline ? <ServiceTimeline visits={timeline.visits.map(v => ({ ...v, customer: null }))} onOpenOrder={openOrder} /> : <p className="muted">{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>}</section>}
        {p.status !== 'review' && <section className="order-section plan-approval"><strong>{sq ? 'Miratimi i klientit' : 'Client approval'}</strong>
          <p>{agreed(openId) ? <>{sq ? 'Shpenzimet janë të miratuara deri më' : 'Costs are approved until'} <b>{dateText(day(a!.valid_until!), lang)}</b>{a!.recorded_by ? (sq ? ' (me telefon)' : ' (by phone)') : a!.client_name && ` · ${a!.client_name}`}. {sq ? 'Servisi i radhës shkon te tekniku pasi ta konfirmoni ju dhe klienti. Një çmim më i lartë kërkon miratim të ri.' : 'The next service goes to the technician once you and the client have confirmed it. A higher price needs a new approval.'}</>
            : a?.status === 'sent' ? (sq ? 'Lidhja u përgatit. Klienti ende nuk është përgjigjur.' : 'The link was prepared. The client has not answered yet.')
            : a?.status === 'declined' ? (sq ? 'Klienti nuk e miratoi planin. Çdo servis do të kërkojë miratim më vete.' : 'The client did not approve the plan. Each service will need its own approval.')
            : (sq ? 'Klienti i miraton shpenzimet një herë, për 12 muaj.' : 'The client approves the costs once, for 12 months.')}{a?.client_note && <><br />“{a.client_note}”</>}</p>
          {dirty ? <p className="muted">{sq ? 'Ruani planin para se ta dërgoni.' : 'Save the plan before sending it.'}</p> : <>
            <ServiceLink key={openId} vehicleId={openId} visit={visit?.planned_confirmed_at && visit.appointment_state === 'proposed' ? visit.appointment_at : null} primary={!agreed(openId)} onSent={() => { void load(); onChanged?.(); }} />
            {!agreed(openId) && <button type="button" className="secondary-btn" disabled={busy} onClick={() => { if (confirm(sq ? 'Klienti i ka miratuar shpenzimet e planit me telefon ose mesazh?' : 'Has the client approved the plan’s costs by phone or message?')) void act(() => supabase!.rpc('approve_service_plan', { p_vehicle: openId }), sq ? 'Miratimi u regjistrua.' : 'Approval recorded.'); }}>{sq ? 'Miratuar me telefon' : 'Approved by phone'}</button>}</>}
        </section>}
        {visit && <section className="order-section"><strong>{sq ? 'Takimi i radhës' : 'Next appointment'}</strong><p>{dateText(new Date(visit.appointment_at), lang, 'dateTime')} · {visitText(visit.planned_confirmed_at ? visit.appointment_state : 'unconfirmed', lang)}</p>
          {onOpen && <button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'order', id: visit.id, focus: '.visit-panel' })}>{sq ? 'Hap urdhrin' : 'Open order'}</button>}</section>}
      </>}
    </div>;
  }

  const rank = { review: 0, active: 1, paused: 2 };
  const next = (id: string) => data.plans.filter(x => x.vehicle_id === id && x.active && x.expected_at).sort((a, b) => a.expected_at!.localeCompare(b.expected_at!))[0];
  const list = data.programs.filter(p => car(p.vehicle_id) && car(p.vehicle_id)!.status !== 'Archived')
    .sort((a, b) => rank[a.status] - rank[b.status] || (next(a.vehicle_id)?.expected_at || '9').localeCompare(next(b.vehicle_id)?.expected_at || '9'));
  const without = vehicles.filter(v => v.status !== 'Archived' && !data.programs.some(p => p.vehicle_id === String(v.id)));
  // Due dates written by hand in the history, or plans of vehicles that have no automatic plan yet.
  const loose = [...data.plans.filter(x => x.active && x.expected_at && !data.programs.some(p => p.vehicle_id === x.vehicle_id)).map(x => ({ id: x.id, vehicle: x.vehicle_id, name: x.name, date: x.expected_at! })),
    ...data.history.map(h => ({ id: h.id, vehicle: h.vehicle_id, name: h.title, date: h.next_due }))].filter(x => car(x.vehicle));
  return <>{toolbar}<div className="panel plan-page">
    <div className="plan-head"><h2>{sq ? 'Planet e mirëmbajtjes' : 'Maintenance plans'}</h2><button type="button" className="secondary-btn" onClick={() => void openStandard()}>{sq ? 'Databaza e pjesëve' : 'Parts database'}</button></div>
    <p className="muted">{sq ? 'Pas inspektimit të parë krijohet një propozim. Ju caktoni intervalet, klienti miraton shpenzimet, dhe urdhri i punës me takimin krijohet 10 ditë përpara afatit.' : 'A proposal is made after the first inspection. You set the intervals, the client approves the costs, and the work order with its appointment is created 10 days before the due date.'}</p>
    {notice}
    {list.length > 0 ? <div className="plan-list">{list.map(p => { const v = car(p.vehicle_id)!, n = next(p.vehicle_id), late = n && n.expected_at! < today(); return <button type="button" className="plan-card" key={p.vehicle_id} onClick={() => { setMsg(''); setFromCar(false); show(p.vehicle_id, data); window.scrollTo(0, 0); }}>
      <span><b>{v.plate}</b><small>{v.make} {v.model}</small></span>
      <span>{p.status !== 'review' && n ? <><small>{sq ? 'Servisi i radhës' : 'Next service'}</small><b className={late ? 'late' : ''}>{dateText(day(n.expected_at!), lang)}</b><small>{sq ? n.name : n.name_en || n.name}</small></> : <small>{data.plans.filter(x => x.vehicle_id === p.vehicle_id).length} {sq ? 'shërbime' : 'services'}</small>}</span>
      <em className={`plan-state ${state(p)[0]}`}>{state(p)[1]}</em></button>; })}</div>
      : <p className="empty-note">{sq ? 'Ende nuk ka plane.' : 'No plans yet.'}</p>}
    {without.length > 0 && <div className="plan-ask"><label>{sq ? 'Automjet pa plan' : 'Vehicle without a plan'}<select value={choice} onChange={e => setChoice(e.target.value)}><option value="">{sq ? 'Zgjidhni automjetin' : 'Select a vehicle'}</option>{without.map(v => <option key={v.id} value={String(v.id)}>{v.plate} {v.make} {v.model}</option>)}</select></label>
      <button type="button" className="primary-btn" disabled={busy || !choice} onClick={() => void start(choice)}>{sq ? 'Krijo planin' : 'Create plan'}</button></div>}
    {timeline && timeline.visits.length > 0 && <section className="order-section plan-timeline"><strong>{sq ? 'Kalendari i vizitave' : 'Visit timeline'}</strong>
      <p className="muted">{sq ? 'Automjetet e të njëjtit klient vijnë në të njëjtën ditë kur afatet e lejojnë.' : 'Vehicles of the same client come on the same day when their dates allow it.'}</p>{summary}<ServiceTimeline visits={timeline.visits} showVehicle onOpenOrder={openOrder} /></section>}
    {loose.length > 0 && <section className="order-section"><strong>{sq ? 'Afate të shënuara me dorë' : 'Dates entered by hand'}</strong><ul className="line-list">{loose.map(x => <li key={x.id}><b>{car(x.vehicle)!.plate}</b><span>{say(x.name, lang)} · {dateText(day(x.date), lang)}</span></li>)}</ul></section>}
  </div></>;
}
