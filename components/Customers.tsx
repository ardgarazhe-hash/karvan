'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Mail, MessageCircle, Pencil, Phone, Plus, Trash2, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { customerColumns, loadSent, waNumber, type Customer, type Sent } from '@/lib/clients';
import { customerKey } from '@/lib/customers';
import { dateText, numberLocale, say, sayError, statusText, useLang } from '@/lib/language';
import type { Target } from '@/lib/tasks';
import { Plate } from './CarLook';
import SentList, { phaseTitle } from './SentList';
import ClientAccess from './ClientAccess';
import Payments from './Payments';
import VisitQuote from './VisitQuote';
import { StageBadge } from './VehicleStage';

type Vehicle = { id: string | number; plate: string; make: string; model: string; year: number; km: number; status: 'Operational' | 'Maintenance' | 'Attention' | 'Archived'; stage?: string; customerId?: string };
type Props = { vehicles: Vehicle[]; openId: string; onSelect: (id: string) => void; onOpen: (target: Target) => void; onChanged: () => void };
type Kind = 'call' | 'message' | 'visit' | 'note';
type Event = { key: string; at: string; title: string; text?: string | null; plate?: string; tone?: string; contact?: string };
const kinds: Record<Kind, [sq: string, en: string]> = { call: ['Telefonatë', 'Phone call'], message: ['Mesazh', 'Message'], visit: ['Vizitë', 'Visit'], note: ['Shënim', 'Note'] };
const fields: [keyof Omit<Customer, 'id'>, string, string][] = [['name', 'Emri', 'Name'], ['contact_name', 'Personi i kontaktit', 'Contact person'], ['phone', 'Telefoni', 'Phone'], ['email', 'Email', 'Email'],
  ['tax_number', 'NIPT', 'Tax number'], ['address', 'Adresa', 'Address'], ['notes', 'Shënime', 'Notes']];

/** The customers as cards, and the profile of the opened one. */
export default function Customers(props: Props) {
  const { vehicles, openId, onSelect, onChanged } = props;
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [list, setList] = useState<Customer[] | null>(null);
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Partial<Customer> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const now = new Date().toISOString();
    const [c, q, e, v] = await Promise.all([allRows(() => supabase!.from('customers').select(customerColumns, counted).order('name').order('id')),
      allRows(() => supabase!.from('quotes').select('id,customer_id', counted).eq('status', 'sent').gt('expires_at', now).order('id')),
      allRows(() => supabase!.from('quote_additions').select('id,quotes(customer_id)', counted).eq('status', 'sent').gt('expires_at', now).order('id')),
      allRows(() => supabase!.from('visit_quotes').select('id,customer_id', counted).eq('status', 'sent').gt('expires_at', now).order('id'))]);
    const failed = c.error || q.error || e.error || v.error;
    if (failed) return setError(failed.message);
    const n: Record<string, number> = {};
    for (const id of [...q.data!, ...v.data!].map(x => x.customer_id).concat(e.data!.map((x: any) => x.quotes?.customer_id))) if (id) n[id] = (n[id] || 0) + 1;
    setWaiting(n); setList(c.data as Customer[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const cars = useMemo(() => { const m = new Map<string, Vehicle[]>(); for (const v of vehicles) if (v.customerId) m.set(v.customerId, [...(m.get(v.customerId) || []), v]); return m; }, [vehicles]);
  const save = async () => {
    if (!draft) return;
    setError('');
    const name = (draft.name || '').trim().replace(/\s+/g, ' ');
    if (!name) return setError('Enter the name.');
    if (list?.some(c => c.id !== draft.id && customerKey(c.name) === customerKey(name))) return setError('A customer with this name already exists.');
    const body = { ...Object.fromEntries(fields.map(([k]) => [k, (draft[k] || '').trim() || null])), name };
    setBusy(true);
    let failed: { message: string } | null;
    if (draft.id) failed = (await supabase!.from('customers').update(body).eq('id', draft.id)).error;
    else {
      const { data: u } = await supabase!.auth.getUser();
      const p = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
      failed = p.error || (await supabase!.from('customers').insert({ ...body, organization_id: p.data!.organization_id })).error;
    }
    setBusy(false);
    if (failed) return setError(failed.message);
    setDraft(null); await load(); onChanged();
  };

  const opened = list?.find(c => c.id === openId);
  const words = query.trim().toLowerCase();
  const shown = (list || []).filter(c => !words || [c.name, c.contact_name, c.phone, c.email, c.tax_number, ...(cars.get(c.id) || []).flatMap(v => [v.plate, v.plate.replace(/\s/g, '')])].join(' ').toLowerCase().includes(words));

  return <>
    {opened ? <Profile key={opened.id} {...props} customer={opened} cars={cars.get(opened.id) || []} onEdit={() => { setError(''); setDraft(opened); }} onDeleted={() => { onSelect(''); void load(); onChanged(); }} /> : <>
      <div className="page-heading"><div><h1>{sq ? 'Klientët' : 'Customers'}</h1><p>{sq ? 'Kontaktet, automjetet dhe historia e çdo klienti.' : 'Contacts, vehicles and history of every customer.'}</p></div>
        <button type="button" className="primary-btn" onClick={() => { setError(''); setDraft({}); }}><Plus size={17} />{sq ? 'Shto klient' : 'Add customer'}</button></div>
      {!draft && error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
      {!list && !error && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
      {list && <div className="panel table-panel vehicle-panel"><div className="list-toolbar"><div className="searchbox"><input value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko klientin, telefonin ose targën…' : 'Search customer, phone or plate…'} aria-label={sq ? 'Kërko' : 'Search'} /></div>
        <span className="muted">{shown.length} {sq ? (shown.length === 1 ? 'klient' : 'klientë') : (shown.length === 1 ? 'customer' : 'customers')}</span></div>
        {!shown.length && <p className="empty">{sq ? 'Asnjë klient.' : 'No customers.'}</p>}
        <div className="vehicle-grid">{shown.map(c => { const own = cars.get(c.id) || []; return <article className="vehicle-card customer-card" key={c.id}>
          <button type="button" className="vehicle-open" onClick={() => onSelect(c.id)}><b>{c.name}</b><small>{c.contact_name || ' '}</small></button>
          <dl><div><dt>{sq ? 'Telefoni' : 'Phone'}</dt><dd>{c.phone || '—'}</dd></div><div><dt>{sq ? 'Automjetet' : 'Vehicles'}</dt><dd>{own.length}</dd></div></dl>
          <p className="customer-plates">{own.slice(0, 3).map(v => <span key={v.id}>{v.plate}</span>)}{own.length > 3 && <span>+{own.length - 3}</span>}</p>
          {waiting[c.id] > 0 && <em className="status waiting">{sq ? 'Oferta në pritje' : 'Quotes waiting'}: {waiting[c.id]}</em>}
        </article>; })}</div></div>}</>}

    {draft && <div className="modal-backdrop" onClick={() => setDraft(null)}><div className="modal" onClick={e => e.stopPropagation()}>
      <div className="modal-head"><h2>{draft.id ? (sq ? 'Ndrysho klientin' : 'Edit customer') : (sq ? 'Shto klient' : 'Add customer')}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setDraft(null)}><X /></button></div>
      <div className="form-grid">{fields.map(([k, a, e]) => <label key={k}>{sq ? a : e}{k === 'notes' ? <textarea rows={3} value={draft[k] || ''} onChange={x => setDraft({ ...draft, [k]: x.target.value })} />
        : <input type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'} value={draft[k] || ''} onChange={x => setDraft({ ...draft, [k]: x.target.value })} />}</label>)}</div>
      {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
      <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button><button type="button" className="primary-btn" disabled={busy} onClick={() => void save()}>{sq ? 'Ruaj' : 'Save'}</button></div></div></div>}
  </>;
}

function Profile({ customer: c, cars, onSelect, onOpen, onEdit, onDeleted, onChanged }: Props & { customer: Customer; cars: Vehicle[]; onEdit: () => void; onDeleted: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [data, setData] = useState<{ sent: Sent[]; orders: any[]; reports: any[]; contacts: any[] } | null>(null);
  const [form, setForm] = useState<{ kind: Kind; note: string }>({ kind: 'call', note: '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [visit, setVisit] = useState(false);

  const load = useCallback(async () => {
    const [s, w, r, n] = await Promise.all([loadSent(c.id),
      allRows(() => supabase!.from('work_orders').select('id,order_number,title,status,labour_cost,parts_cost,created_at,completed_at,handed_over_at,handed:profiles!work_orders_handed_over_by_fkey(full_name),client_confirmed_at,cancel_reason,resolution,planned_service,appointment_at,appointment_state,appointment_sent_at,vehicles!work_orders_vehicle_id_fkey(registration)', counted).eq('customer_id', c.id).order('created_at', { ascending: false }).order('id')),
      allRows(() => supabase!.from('driver_reports').select('id,driver_name,description,can_drive,created_at,vehicles(registration)', counted).eq('customer_id', c.id).order('created_at', { ascending: false }).order('id')),
      allRows(() => supabase!.from('customer_contacts').select('id,kind,note,happened_at,profiles(full_name)', counted).eq('customer_id', c.id).order('happened_at', { ascending: false }).order('id'))]);
    const failed = s.error || w.error || r.error || n.error;
    if (failed) return setMsg(failed.message);
    setData({ sent: s.data, orders: w.data!, reports: r.data!, contacts: n.data! });
  }, [c.id]);
  useEffect(() => { void load(); }, [load]);

  const money = (n: number) => `${n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const cost = (o: any) => (Number(o.labour_cost) || 0) + (Number(o.parts_cost) || 0);
  const when = (value: string) => dateText(new Date(value), lang, 'dateTime');

  const events = useMemo(() => {
    if (!data) return [];
    const out: Event[] = [];
    const phases = data.sent.flatMap(q => q.phases);
    for (const x of phases) {
      const plan = x.kind === 'plan', base = { plate: x.plate }, amount = `${x.number ? `${x.number} · ` : ''}${money(x.total)}`;
      // Prices agreed by phone without a message were never sent.
      if (!(x.byPhone && !x.openedAt && (plan || x.sentAt === x.answeredAt))) out.push({ ...base, key: `${x.id}s`, at: x.sentAt, title: plan ? (sq ? 'U dërgua plani i mirëmbajtjes' : 'Maintenance plan sent') : (sq ? 'U dërgua oferta' : 'Quote sent'), text: `${plan ? '' : `${phaseTitle(x.kind, sq)} · `}${amount}` });
      for (const v of x.versions) out.push({ ...base, key: `${x.id}${v.at}`, at: v.at, title: plan ? (sq ? 'U dërgua plani i mirëmbajtjes' : 'Maintenance plan sent') : (sq ? 'U dërgua oferta (version i mëparshëm)' : 'Quote sent (earlier version)'), text: money(v.total) });
      if (x.openedAt) out.push({ ...base, key: `${x.id}o`, at: x.openedAt, title: plan ? (sq ? 'Klienti hapi planin' : 'The client opened the plan') : (sq ? 'Klienti hapi ofertën' : 'The client opened the quote') });
      if (x.answeredAt && x.state === 'declined') out.push({ ...base, key: `${x.id}a`, at: x.answeredAt, tone: 'attention', title: plan ? (sq ? 'Plani u refuzua' : 'Plan declined') : (sq ? 'Oferta u refuzua' : 'Quote declined'), text: [x.clientName, x.note].filter(Boolean).join(' · ') });
      else if (x.answeredAt) out.push({ ...base, key: `${x.id}a`, at: x.answeredAt, tone: 'ready', title: `${plan ? (sq ? 'Plani u pranua' : 'Plan accepted') : (sq ? 'Oferta u pranua' : 'Quote accepted')}${x.byPhone ? (sq ? ' me telefon' : ' by phone') : ''}`, text: [amount, x.clientName, x.note].filter(Boolean).join(' · ') });
      if (x.state === 'expired') out.push({ ...base, key: `${x.id}e`, at: x.until!, tone: 'attention', title: sq ? 'Oferta skadoi pa përgjigje' : 'The quote expired without an answer', text: amount });
    }
    const answered = new Set(phases.filter(x => x.orderId && x.state === 'accepted').map(x => x.orderId));
    for (const o of data.orders) {
      const base = { plate: o.vehicles?.registration };
      if (o.client_confirmed_at && !answered.has(o.id) && !o.planned_service) out.push({ ...base, key: `${o.id}p`, at: o.client_confirmed_at, tone: 'ready', title: sq ? 'Klienti i konfirmoi shpenzimet' : 'The client confirmed the costs', text: `${o.order_number} · ${money(cost(o))}` });
      if (o.appointment_sent_at && o.appointment_at) out.push({ ...base, key: `${o.id}v`, at: o.appointment_sent_at, title: sq ? 'U propozua takimi për servis' : 'Service appointment proposed', text: `${when(o.appointment_at)}${o.appointment_state === 'confirmed' ? (sq ? ' · konfirmuar' : ' · confirmed') : o.appointment_state === 'change' ? (sq ? ' · klienti kërkoi kohë tjetër' : ' · the client asked for another time') : ''}` });
      if (o.status === 'completed' && o.completed_at) out.push({ ...base, key: `${o.id}c`, at: o.completed_at, tone: 'ready', title: sq ? 'Puna u përfundua' : 'Work completed', text: [say(o.title, lang), o.resolution, money(cost(o))].filter(Boolean).join(' · ') });
      if (o.handed_over_at) out.push({ ...base, key: `${o.id}h`, at: o.handed_over_at, title: sq ? 'Automjeti u dorëzua' : 'Vehicle handed over', text: o.handed?.full_name });
    }
    for (const r of data.reports) out.push({ key: r.id, at: r.created_at, plate: r.vehicles?.registration, tone: r.can_drive ? undefined : 'attention', title: sq ? 'Shoferi raportoi një problem' : 'A driver reported a problem', text: `${r.driver_name}: ${r.description}` });
    for (const n of data.contacts) out.push({ key: n.id, at: n.happened_at, title: kinds[n.kind as Kind]?.[sq ? 0 : 1] || n.kind, text: [n.note, n.profiles?.full_name].filter(Boolean).join(' · '), contact: n.id });
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [data, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setMsg('');
    const r = await work();
    setBusy(false);
    if (r.error) { setMsg(r.error.message); return false; }
    return true;
  };
  const addContact = async () => {
    if (!form.note.trim()) return setMsg('Write what was said.');
    if (await run(async () => {
      const { data: u } = await supabase!.auth.getUser();
      const p = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
      return p.error ? p : supabase!.from('customer_contacts').insert({ organization_id: p.data.organization_id, customer_id: c.id, kind: form.kind, note: form.note.trim(), created_by: u.user!.id });
    })) { setForm({ ...form, note: '' }); await load(); }
  };
  const removeContact = async (id: string) => { if (confirm(sq ? 'Ta fshij këtë shënim?' : 'Delete this note?') && await run(() => supabase!.from('customer_contacts').delete().eq('id', id))) await load(); };
  const unused = data && !cars.length && !events.length && !data.orders.length;
  const remove = async () => { if (confirm(sq ? 'Ta fshij këtë klient?' : 'Delete this customer?') && await run(() => supabase!.from('customers').delete().eq('id', c.id))) onDeleted(); };

  const sent = data?.sent || [];
  const done = data?.orders.filter(o => o.status === 'completed') || [];
  const wa = waNumber(c.phone), shown = all ? events : events.slice(0, 15);
  const facts: [string, string | number][] = [[sq ? 'Automjetet' : 'Vehicles', cars.length], [sq ? 'Oferta të dërguara' : 'Quotes sent', sent.length], [sq ? 'Në pritje' : 'Waiting', sent.filter(x => x.state === 'waiting').length], [sq ? 'Punë të përfunduara' : 'Completed work', money(done.reduce((n, o) => n + cost(o), 0))]];

  return <div className="vehicle-overview customer-profile">
    <div className="page-heading"><div><div className="eyebrow">KARVAN / {sq ? 'PROFILI I KLIENTIT' : 'CUSTOMER PROFILE'}</div><h1>{c.name}</h1>{c.contact_name && <p>{c.contact_name}</p>}</div>
      <div className="overview-actions"><button type="button" className="secondary-btn" onClick={() => onSelect('')}>{sq ? 'Kthehu te lista' : 'Back to customers'}</button>
        {unused && <button type="button" className="secondary-btn" disabled={busy} onClick={() => void remove()}><Trash2 size={15} />{sq ? 'Fshi' : 'Delete'}</button>}
        <button type="button" className="primary-btn" onClick={onEdit}><Pencil size={15} />{sq ? 'Ndrysho' : 'Edit'}</button></div></div>
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
    {!data && !msg && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {data && <dl className="technician-facts four">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    <div className="overview-grid">
      <div className="panel overview-card"><div className="panel-head"><h2>{sq ? 'Kontakti' : 'Contact'}</h2></div>
        <div className="overview-data">{fields.filter(([k]) => !['name', 'notes'].includes(k)).flatMap(([k, a, e]) => [<span key={k}>{sq ? a : e}</span>, <b key={`${k}v`}>{c[k] || '—'}</b>])}</div>
        {c.notes && <p className="overview-note">{c.notes}</p>}
        <div className="parts-actions">{c.phone && <a className="secondary-btn" href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}><Phone size={16} />{sq ? 'Telefono' : 'Call'}</a>}
          {wa.length > 7 && <a className="secondary-btn" target="_blank" rel="noreferrer" href={`https://wa.me/${wa}`}><MessageCircle size={16} />WhatsApp</a>}
          {c.email && <a className="secondary-btn" href={`mailto:${encodeURIComponent(c.email)}`}><Mail size={16} />Email</a>}</div></div>
      <div className="panel overview-card"><div className="panel-head"><h2>{sq ? 'Automjetet' : 'Vehicles'}</h2></div>
        {!cars.length && <p className="muted">{sq ? 'Asnjë automjet.' : 'No vehicles.'}</p>}
        <div className="customer-cars">{cars.map(v => <button type="button" key={v.id} onClick={() => onOpen({ kind: 'vehicle', id: String(v.id) })}><Plate value={v.plate} /><span>{v.make} {v.model}<small>{v.km.toLocaleString(numberLocale(lang))} km</small></span><StageBadge vehicle={v} /></button>)}</div></div>
      <ClientAccess customer={c.id} email={c.email} />
    </div>
    {data && <>
      <section className="customer-section"><div className="section-head"><h2>{sq ? 'Ofertat e dërguara' : 'Quotes sent'}</h2>{cars.length > 0 && <button type="button" className="secondary-btn" onClick={() => setVisit(true)}><Plus size={16} />{sq ? 'Ofertë e re' : 'New quote'}</button>}</div>{data.sent.length ? <SentList rows={data.sent} onOpen={onOpen} onChanged={() => void load()} /> : <p className="panel empty">{sq ? 'Ende nuk është dërguar asnjë ofertë.' : 'No quote has been sent yet.'}</p>}</section>
      <section className="customer-section"><h2>{sq ? 'Pagesat' : 'Payments'}</h2><Payments customer={c.id} onOpen={onOpen} onChanged={() => { void load(); onChanged(); }} /></section>
      <section className="customer-section"><h2>{sq ? 'Urdhrat e punës' : 'Work orders'}</h2>{!data.orders.length && <p className="panel empty">{sq ? 'Asnjë urdhër pune.' : 'No work orders.'}</p>}
        <div className="technician-jobs customer-orders">{data.orders.map(o => <button type="button" key={o.id} onClick={() => onOpen({ kind: 'order', id: o.id })}><span><b>{o.vehicles?.registration || '—'}</b><small>{dateText(new Date(o.created_at), lang)}</small></span><span>{say(o.title, lang)}<small>{o.order_number}{o.cancel_reason && ` · ${o.cancel_reason}`}</small></span><strong>{money(cost(o))}</strong><em className={`status ${o.status === 'completed' ? 'ready' : o.status === 'cancelled' ? 'attention' : 'waiting'}`}>{statusText(o.status, lang)}</em></button>)}</div></section>
      <section className="customer-section"><h2>{sq ? 'Historia dhe ndërveprimet' : 'History and interactions'}</h2>
        <form className="panel contact-form" onSubmit={e => { e.preventDefault(); void addContact(); }}>
          <select aria-label={sq ? 'Lloji' : 'Type'} value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as Kind })}>{(Object.keys(kinds) as Kind[]).map(k => <option key={k} value={k}>{kinds[k][sq ? 0 : 1]}</option>)}</select>
          <input aria-label={sq ? 'Çfarë u tha' : 'What was said'} maxLength={2000} value={form.note} placeholder={sq ? 'P.sh. e pyeta për ofertën, do të përgjigjet nesër' : 'E.g. asked about the quote, will answer tomorrow'} onChange={e => setForm({ ...form, note: e.target.value })} />
          <button type="submit" className="primary-btn" disabled={busy}>{sq ? 'Shto' : 'Add'}</button></form>
        {!events.length && <p className="panel empty">{sq ? 'Ende pa ndërveprime.' : 'No interactions yet.'}</p>}
        <ol className="timeline">{shown.map(e => <li key={e.key} className={e.tone || ''}><time dateTime={e.at}>{when(e.at)}</time><div><b>{e.title}</b>{e.plate && <span className="timeline-plate">{e.plate}</span>}{e.text && <p>{e.text}</p>}</div>
          {e.contact && <button type="button" className="icon-btn" aria-label={sq ? 'Fshi shënimin' : 'Delete note'} onClick={() => void removeContact(e.contact!)}><Trash2 size={16} /></button>}</li>)}</ol>
        {events.length > shown.length && <button type="button" className="secondary-btn" onClick={() => setAll(true)}>{sq ? 'Shfaq të gjitha' : 'Show all'} ({events.length})</button>}</section></>}
    {visit && <VisitQuote customer={c.id} onClose={() => setVisit(false)} onDone={() => { void load(); onChanged(); }} />}
  </div>;
}
