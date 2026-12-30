'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, ScanLine, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';
import { isLate, localDay, partKey, partState, type JobPart, type Part, type PartRequest } from '@/lib/stock';
import { spotlight } from '@/lib/focus';
import type { Target } from '@/lib/tasks';
import CodeScanner from './CodeScanner';
import PartRequests from './PartRequests';

type Line = { id: string; part_id: string; quantity: number; received: number; unit_cost: number | null };
type Order = { id: string; supplier: string; reference: string | null; expected_at: string | null; created_at: string; part_order_lines: Line[] };
type Movement = { id: string; part_id: string; kind: 'receive' | 'use' | 'count'; quantity: number; unit_cost: number | null; note: string | null; created_at: string;
  parts: { name: string } | null; part_orders: { supplier: string } | null; work_orders: { order_number: string; vehicles: { registration: string } | null } | null; profiles: { full_name: string } | null };
type Tab = 'requests' | 'need' | 'incoming' | 'stock' | 'history';
type Draft = { id: string | null; name: string; brand: string; supplier: string; location: string; notes: string; min_quantity: string; purchase_price: string; sale_price: string; codes: string; count: string; link?: string };

const tabsOf = (sq: boolean): [Tab, string][] => [['requests', sq ? 'Kërkesat' : 'Requests'], ['need', sq ? 'Për porosi' : 'To order'], ['incoming', sq ? 'Në ardhje' : 'Incoming'], ['stock', sq ? 'Në magazinë' : 'In storage'], ['history', sq ? 'Historiku' : 'History']];
const empty: Draft = { id: null, name: '', brand: '', supplier: '', location: '', notes: '', min_quantity: '0', purchase_price: '0', sale_price: '0', codes: '', count: '' };
const movementColumns = 'id,part_id,kind,quantity,unit_cost,note,created_at,parts(name),part_orders(supplier),work_orders(order_number,vehicles!work_orders_vehicle_id_fkey(registration)),profiles(full_name)';

/** Parts: what inspections ask for, what to order, what is on its way, what is in storage, and every movement. */
export default function Stock({ target, onTargetDone, onChanged, onOpen }: { target?: Target | null; onTargetDone?: () => void; onChanged?: () => void; onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [tab, setTab] = useState<Tab>('need');
  const [parts, setParts] = useState<Part[] | null>(null);
  const [needs, setNeeds] = useState<JobPart[]>([]);
  const [requests, setRequests] = useState<PartRequest[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [moves, setMoves] = useState<Movement[]>([]);
  const [query, setQuery] = useState('');
  const [scan, setScan] = useState(false);
  const [openId, setOpenId] = useState('');
  const [partMoves, setPartMoves] = useState<Movement[]>([]);
  const [count, setCount] = useState({ value: '', note: '' });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [basket, setBasket] = useState<Record<string, { on: boolean; quantity: string; cost: string }>>({});
  const [buy, setBuy] = useState({ supplier: '', reference: '', expected: '' });
  const [arrive, setArrive] = useState<Record<string, { quantity: string; cost: string }>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [p, n, o, m, r, t] = await Promise.all([
      allRows(() => supabase!.rpc('parts_overview', undefined, counted).order('name').order('id')), supabase!.rpc('job_parts_status'),
      supabase!.from('part_orders').select('id,supplier,reference,expected_at,created_at,part_order_lines(id,part_id,quantity,received,unit_cost)').eq('status', 'ordered').order('expected_at', { nullsFirst: false }),
      supabase!.from('stock_movements').select(movementColumns).order('created_at', { ascending: false }).limit(200),
      allRows(() => supabase!.from('job_parts').select('id,work_order_id,source_item_id,created_at,part_id,description,description_en,quantity,priority,work_order_items(unit_price),work_orders!inner(client_confirmed_at,source_inspection_id,parent_order_id,planned_service,order_number,assigned_to,created_at,evaluation,status,vehicles!work_orders_vehicle_id_fkey(registration,make,model))', counted)
        .is('confirmed_at', null).not('work_orders.status', 'in', '(completed,cancelled)').order('created_at').order('description').order('id')),
      supabase!.from('profiles').select('id,full_name').eq('role', 'technician')
    ]);
    const failed = p.error || n.error || o.error || m.error || r.error || t.error;
    if (failed) { setMsg(failed.message); return null; }
    setParts((p.data || []) as Part[]); setNeeds((n.data || []) as JobPart[]); setOrders((o.data || []) as unknown as Order[]); setMoves((m.data || []) as unknown as Movement[]); 
    const names = new Map((t.data || []).map(x => [x.id, x.full_name]));
    setRequests(((r.data || []) as unknown as PartRequest[]).map(x => ({ ...x, technician: names.get(x.work_orders.assigned_to || '') || '' })));
    return (r.data || []).length;
  }, []);
  // Requests come first: a client waits for that quote.
  useEffect(() => { void load().then(n => { if (n && !target) setTab(t => t === 'need' ? 'requests' : t); }); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (target?.kind !== 'stock') return; setTab((target.focus as Tab) || 'need'); const { id, focus } = target; void load().then(() => { if (focus === 'requests') spotlight(`#request-${id}`); }); onTargetDone?.(); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ready for a USB scanner. Not on touch screens, where the keyboard would cover the page.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (window.matchMedia('(pointer: fine)').matches) search.current?.focus(); }, []);

  const byId = useMemo(() => new Map((parts || []).map(p => [p.id, p])), [parts]);
  const open = byId.get(openId);
  useEffect(() => {
    setPartMoves([]); setCount({ value: '', note: '' });
    if (!openId) return;
    let current = true;
    void supabase!.from('stock_movements').select(movementColumns).eq('part_id', openId).order('created_at', { ascending: false }).limit(30)
      .then(({ data, error }) => { if (!current) return; if (error) setMsg(error.message); else setPartMoves((data || []) as unknown as Movement[]); });
    return () => { current = false; };
  }, [openId, moves]);
  useEffect(() => {
    if (!openId && !draft) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (draft) setDraft(null); else setOpenId(''); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [openId, draft]);

  const num = (n: number) => Number(n).toLocaleString(numberLocale(lang), { maximumFractionDigits: 2 });
  const money = (n: number | null) => n == null ? '—' : `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  const run = async (name: string, args: object, done: string) => {
    setBusy(true); setMsg('');
    const { data, error } = await supabase!.rpc(name, args);
    if (error) setMsg(error.message); else { await load(); onChanged?.(); setMsg(done); }
    setBusy(false);
    return error ? null : { data };
  };
  const matches = (p: Part, text: string) => { const q = text.trim().toLowerCase(), key = partKey(text); return !q || `${p.name} ${p.brand || ''} ${p.supplier || ''} ${p.location || ''}`.toLowerCase().includes(q) || (key.length > 2 && p.codes.some(c => partKey(c).includes(key))); };
  const addNew = (patch: Partial<Draft> = {}) => { setMsg(''); setDraft({ ...empty, ...patch }); };

  /** Enter or a scanner: an exact number opens the part. */
  const find = (text: string) => {
    const key = partKey(text), hit = key && (parts || []).find(p => p.codes.some(c => partKey(c) === key));
    setMsg('');
    if (hit) { setQuery(''); setOpenId(hit.id); } else { setQuery(text); setTab('stock'); }
  };
  const edit = (p: Part) => setDraft({ id: p.id, name: p.name, brand: p.brand || '', supplier: p.supplier || '', location: p.location || '', notes: p.notes || '', min_quantity: String(p.min_quantity), purchase_price: String(p.purchase_price), sale_price: String(p.sale_price), codes: p.codes.join('\n'), count: '' });
  const save = async () => {
    if (!draft) return;
    const { id, codes, count: first, link, ...values } = draft;
    const saved = await run('save_part', { p_id: id, p_data: values, p_codes: codes.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean) }, sq ? 'Pjesa u ruajt.' : 'Part saved.');
    if (!saved) return;
    const partId = saved.data as string;
    setDraft({ ...draft, id: partId, count: '' }); // a retry must not add the part twice
    if (Number(first) > 0 && !await run('count_stock', { p_part: partId, p_counted: Number(first), p_note: sq ? 'Sasia fillestare' : 'Opening quantity' }, sq ? 'Pjesa u ruajt.' : 'Part saved.')) return;
    if (link && !await connect(link, partId)) return;
    setDraft(null); setQuery('');
  };
  const connect = async (id: string, partId: string) => {
    const { error } = await supabase!.from('job_parts').update({ part_id: partId }).eq('id', id);
    if (error) { setMsg(error.message); return false; }
    await load(); onChanged?.(); return true;
  };
  const drop = async (row: JobPart) => {
    if (!window.confirm(sq ? `Pjesa "${row.description}" nuk duhet për ${row.plate}?` : `Is "${row.description_en || row.description}" not needed for ${row.plate}?`)) return;
    const { error } = await supabase!.from('job_parts').delete().eq('id', row.id);
    if (error) setMsg(error.message); else { await load(); onChanged?.(); }
  };

  const waiting = new Set(requests.map(r => r.id));
  const unlinked = needs.filter(n => n.counted && n.state === 'unlinked' && !waiting.has(n.id));
  const newFor = (n: { id: string; description: string }) => { const [code, ...rest] = n.description.split(' - '); const numbered = /\d/.test(code) && !/\s{2,}/.test(code) && (rest.length > 0 || !code.trim().includes(' ')); addNew({ link: n.id, name: numbered && rest.length ? rest.join(' - ') : n.description, codes: numbered ? code : '' }); };
  const short = (parts || []).filter(p => p.short > 0);
  const extra = (parts || []).filter(p => !(p.short > 0) && basket[p.id]);
  const line = (p: Part) => basket[p.id] || { on: true, quantity: String(p.short || 1), cost: p.purchase_price ? String(p.purchase_price) : '' };
  const chosen = [...short, ...extra].filter(p => line(p).on);
  const place = async () => {
    const ok = await run('place_part_order', { p_supplier: buy.supplier, p_reference: buy.reference, p_expected: buy.expected || null, p_lines: chosen.map(p => ({ part_id: p.id, quantity: Number(line(p).quantity) || 0, unit_cost: line(p).cost })) }, sq ? 'Porosia u regjistrua.' : 'Order recorded.');
    if (ok) { setBasket({}); setBuy({ supplier: '', reference: '', expected: '' }); setTab('incoming'); }
  };
  const suppliers = [...new Set([...(parts || []).map(p => p.supplier), ...orders.map(o => o.supplier)].filter(Boolean))] as string[];
  const left = (l: Line) => Number(l.quantity) - Number(l.received);
  const receiveRow = (l: Line) => { const a = arrive[l.id] || { quantity: String(left(l)), cost: l.unit_cost == null ? '' : String(l.unit_cost) }; const set = (patch: object) => setArrive({ ...arrive, [l.id]: { ...a, ...patch } }); return <div className="receive-row">
    <label>{sq ? 'Mbërritën' : 'Arrived'}<input type="number" min="0.01" max={left(l)} step="any" value={a.quantity} onChange={e => set({ quantity: e.target.value })} /></label>
    <label>{sq ? 'Çmimi i blerjes' : 'Purchase price'}<input type="number" min="0" step="0.01" value={a.cost} onChange={e => set({ cost: e.target.value })} /></label>
    <button type="button" className="primary-btn" disabled={busy} onClick={() => void run('receive_part', { p_line: l.id, p_quantity: Number(a.quantity) || 0, p_cost: a.cost.trim() ? Number(a.cost) : null }, sq ? 'Pjesët hynë në magazinë.' : 'The parts are in storage.').then(ok => { if (ok) setArrive(({ [l.id]: _, ...rest }) => rest); })}>{sq ? 'Prano' : 'Receive'}</button></div>; };
  const kinds = { receive: sq ? 'Hyrje' : 'Received', use: sq ? 'Përdorur' : 'Used', count: sq ? 'Numërim' : 'Count' };
  const history = (rows: Movement[], named: boolean) => <ul className="line-list movements">{rows.map(m => <li key={m.id}><b className={m.quantity < 0 ? 'minus' : ''}>{m.quantity > 0 ? '+' : ''}{num(m.quantity)}</b>
    <span>{named && <button type="button" className="text-btn" onClick={() => setOpenId(m.part_id)}>{m.parts?.name}</button>}{named && ' · '}{kinds[m.kind]}{m.work_orders && ` · ${m.work_orders.vehicles?.registration || ''} ${m.work_orders.order_number}`}{m.part_orders && ` · ${m.part_orders.supplier}`}{m.note && ` · ${m.note}`}
      <small>{dateText(new Date(m.created_at), lang, 'dateTime')}{m.profiles && ` · ${m.profiles.full_name}`}{m.unit_cost != null && ` · ${money(m.unit_cost)}`}</small></span></li>)}</ul>;
  const badge = (t: Tab) => t === 'requests' ? requests.length : t === 'need' ? unlinked.length + short.length : t === 'incoming' ? orders.length : t === 'stock' ? parts?.length || 0 : null;
  const shown = (parts || []).filter(p => matches(p, query));
  const message = msg && <p role="status" className="notice">{sayError(msg, lang)}<button type="button" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setMsg('')}><X size={16} /></button></p>;
  const field = (key: 'name' | 'brand' | 'supplier' | 'location' | 'min_quantity' | 'purchase_price' | 'sale_price' | 'count', label: string, number = false) =>
    <label>{label}<input type={number ? 'number' : 'text'} min={number ? 0 : undefined} step={number ? 'any' : undefined} list={key === 'supplier' ? 'suppliers' : undefined} value={draft![key]} onChange={e => setDraft({ ...draft!, [key]: e.target.value })} /></label>;

  return <div className="inspections stock">
    <div className="page-heading"><div><h1>{sq ? 'Pjesët' : 'Parts'}</h1><p>{sq ? 'Kërkesat e teknikëve, porositë dhe magazina.' : 'Technicians’ requests, orders and storage.'}</p></div>
      <button type="button" className="primary-btn add-part" onClick={() => addNew()}><Plus size={18} />{sq ? 'Pjesë e re' : 'New part'}</button></div>
    <form className="part-search" onSubmit={e => { e.preventDefault(); if (query.trim()) find(query); }}>
      <input ref={search} type="search" value={query} onChange={e => { setQuery(e.target.value); if (e.target.value.trim()) setTab('stock'); }} placeholder={sq ? 'Skanoni barkodin ose shkruani numrin OEM, emrin a raftin' : 'Scan a barcode, or type an OEM number, name or shelf'} aria-label={sq ? 'Kërko pjesën' : 'Search parts'} />
      <button type="button" className="secondary-btn" onClick={() => setScan(true)}><ScanLine size={20} />{sq ? 'Skano' : 'Scan'}</button></form>
    <datalist id="suppliers">{suppliers.map(s => <option key={s} value={s} />)}</datalist>
    {!open && !draft && message}
    <div className="segments" role="group" aria-label={sq ? 'Filtri' : 'Filter'}>{tabsOf(sq).map(([t, label]) => <button type="button" key={t} aria-pressed={tab === t} onClick={() => { setTab(t); setQuery(''); setMsg(''); }}>{label}{badge(t) != null && <> <b>{badge(t)}</b></>}</button>)}</div>
    {!parts && !msg && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}

    {tab === 'requests' && parts && <PartRequests rows={requests} parts={parts} needs={needs} onLink={connect} onNew={newFor} onOpen={onOpen} onChanged={async () => { await load(); onChanged?.(); }} />}

    {tab === 'need' && parts && <>
      {unlinked.length > 0 && <section className="panel stock-panel"><h2>{sq ? 'Cila pjesë është kjo?' : 'Which part is this?'} <span className="count">{unlinked.length}</span></h2>
        <p className="muted">{sq ? 'Këto punë kërkojnë një pjesë që nuk është lidhur ende me magazinën.' : 'These jobs need a part that is not linked to the storage yet.'}</p>
        {unlinked.map(n => <div className="need-row" key={n.id}>
          <span><b>{num(n.quantity)} × {sq ? n.description : n.description_en || n.description}</b><small><button type="button" className="text-btn" onClick={() => onOpen({ kind: 'order', id: n.work_order_id, focus: '.job-parts' })}>{n.plate}</button> {n.vehicle} · {n.order_number}</small></span>
          <select aria-label={sq ? 'Zgjidh pjesën' : 'Choose the part'} value="" onChange={e => { if (e.target.value === '+') newFor(n); else if (e.target.value) void connect(n.id, e.target.value); }}>
            <option value="">{sq ? 'Zgjidh pjesën…' : 'Choose the part…'}</option><option value="+">{sq ? '+ Pjesë e re' : '+ New part'}</option>{parts.map(p => <option key={p.id} value={p.id}>{p.name}{p.codes[0] && ` · ${p.codes[0]}`} ({num(p.quantity)})</option>)}</select>
          <button type="button" className="text-btn" onClick={() => void drop(n)}>{sq ? 'Nuk duhet' : 'Not needed'}</button></div>)}</section>}
      {short.length + extra.length > 0 ? <section className="panel stock-panel"><h2>{sq ? 'Porosit' : 'Order'} <span className="count">{chosen.length}</span></h2>
        {[...short, ...extra].map(p => { const l = line(p), set = (patch: object) => setBasket({ ...basket, [p.id]: { ...l, ...patch } }); const cars = [...new Set(needs.filter(n => n.part_id === p.id && n.counted && n.state === 'to_order').map(n => n.plate))]; return <div className="need-row order-row" key={p.id}>
          <input type="checkbox" checked={l.on} aria-label={p.name} onChange={e => set({ on: e.target.checked })} />
          <span><button type="button" className="text-btn" onClick={() => setOpenId(p.id)}>{p.name}</button><small>{[p.codes[0], cars.length ? `${sq ? 'për' : 'for'} ${cars.join(', ')}` : p.short > 0 && (sq ? 'nën minimumin' : 'below the minimum'), p.supplier].filter(Boolean).join(' · ')}</small></span>
          <label>{sq ? 'Sasia' : 'Quantity'}<input type="number" min="0.01" step="any" value={l.quantity} onChange={e => set({ quantity: e.target.value })} /></label>
          <label>{sq ? 'Çmimi i blerjes' : 'Purchase price'}<input type="number" min="0" step="0.01" value={l.cost} onChange={e => set({ cost: e.target.value })} /></label></div>; })}
        <div className="form-grid"><label>{sq ? 'Furnitori' : 'Supplier'}<input list="suppliers" value={buy.supplier} onChange={e => setBuy({ ...buy, supplier: e.target.value })} /></label>
          <label>{sq ? 'Nr. i porosisë (opsional)' : 'Order reference (optional)'}<input value={buy.reference} onChange={e => setBuy({ ...buy, reference: e.target.value })} /></label>
          <label>{sq ? 'Pritet më' : 'Expected on'}<input type="date" value={buy.expected} onChange={e => setBuy({ ...buy, expected: e.target.value })} /></label></div>
        <button type="button" className="primary-btn" disabled={busy || !chosen.length || !buy.supplier.trim()} onClick={() => void place()}>{sq ? 'Regjistro porosinë' : 'Record the order'}</button></section>
        : !unlinked.length && <p className="panel empty">{sq ? 'Nuk ka pjesë për të porositur.' : 'There are no parts to order.'}</p>}</>}

    {tab === 'incoming' && parts && <>{!orders.length && <p className="panel empty">{sq ? 'Nuk pritet asnjë dërgesë.' : 'No deliveries are expected.'}</p>}
      {orders.map(o => <section className="panel stock-panel" key={o.id}><div className="category-head"><h2>{o.supplier}{o.reference && <small> · {o.reference}</small>}</h2>
        <span className={`status ${isLate(o.expected_at) ? 'attention' : 'waiting'}`}>{isLate(o.expected_at) ? (sq ? 'Me vonesë' : 'Late') : (sq ? 'Në ardhje' : 'Incoming')}</span></div>
        <div className="delivery-date"><label>{sq ? 'Pritet më' : 'Expected on'}<input type="date" value={o.expected_at || ''} onChange={e => void run('change_part_order', { p_order: o.id, p_reference: o.reference, p_expected: e.target.value || null }, sq ? 'Data u ndryshua.' : 'Date changed.')} /></label>
          <small>{sq ? 'Porositur më' : 'Ordered on'} {dateText(new Date(o.created_at), lang)}</small></div>
        {o.part_order_lines.map(l => { const p = byId.get(l.part_id); return <div className="need-row" key={l.id}><span><button type="button" className="text-btn" onClick={() => setOpenId(l.part_id)}>{p?.name || '—'}</button><small>{p?.codes[0] && `${p.codes[0]} · `}{num(l.received)}/{num(l.quantity)} {sq ? 'kanë mbërritur' : 'arrived'}</small></span>
          {left(l) > 0 ? receiveRow(l) : <span className="status ready">{sq ? 'Mbërriti' : 'Arrived'}</span>}</div>; })}
        <button type="button" className="text-btn" disabled={busy} onClick={() => { if (window.confirm(sq ? 'Të mos priten më pjesët e mbetura të kësaj porosie?' : 'Stop expecting the remaining parts of this order?')) void run('cancel_part_order', { p_order: o.id }, sq ? 'Porosia u mbyll.' : 'Order closed.'); }}>{sq ? 'Anulo pjesët e mbetura' : 'Cancel the rest'}</button></section>)}</>}

    {tab === 'stock' && parts && <>{!shown.length && <div className="panel empty"><p>{query ? (sq ? `Asnjë pjesë nuk përputhet me "${query}".` : `No part matches "${query}".`) : (sq ? 'Magazina është bosh.' : 'The storage is empty.')}</p>
      <button type="button" className="primary-btn" onClick={() => addNew(/\d/.test(query) ? { codes: query.trim() } : { name: query.trim() })}>{sq ? 'Shto pjesën' : 'Add part'}</button></div>}
      <div className="inspection-grid">{shown.map(p => <article className="panel inspection-card part-card" key={p.id}>
        <div className="vehicle-card-top"><span className={`status ${p.quantity < 0 || p.short > 0 ? 'attention' : p.quantity > 0 ? 'ready' : 'waiting'}`}>{p.quantity < 0 ? (sq ? 'Numëroni përsëri' : 'Count again') : p.short > 0 ? (sq ? 'Duhet porositur' : 'To be ordered') : p.quantity > 0 ? (sq ? 'Në magazinë' : 'In stock') : (sq ? 'Pa gjendje' : 'None in stock')}</span><small>{p.location && `${sq ? 'Rafti' : 'Shelf'} ${p.location}`}</small></div>
        <h2>{p.name}</h2><p>{[p.brand, p.codes[0]].filter(Boolean).join(' · ') || '—'}</p>
        <dl className="part-counts"><div><dt>{sq ? 'Gjendja' : 'In stock'}</dt><dd>{num(p.quantity)}</dd></div><div><dt>{sq ? 'Rezervuar' : 'Reserved'}</dt><dd>{num(p.reserved)}</dd></div><div><dt>{sq ? 'Në ardhje' : 'Incoming'}</dt><dd>{num(p.incoming)}</dd></div></dl>
        <button type="button" className="secondary-btn open-part" onClick={() => setOpenId(p.id)}>{sq ? 'Hap' : 'Open'}</button></article>)}</div></>}

    {tab === 'history' && parts && <section className="panel stock-panel">{moves.length ? history(moves, true) : <p className="muted">{sq ? 'Ende nuk ka lëvizje.' : 'No movements yet.'}</p>}</section>}

    {open && !draft && <div className="modal-backdrop" onClick={() => setOpenId('')}><div className="modal part-window" role="dialog" aria-modal="true" aria-label={open.name} onClick={e => e.stopPropagation()}>
      <div className="modal-head"><h2>{open.name}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setOpenId('')}><X /></button></div>
      {message}
      <p>{[open.brand, open.location && `${sq ? 'Rafti' : 'Shelf'} ${open.location}`, open.supplier].filter(Boolean).join(' · ') || '—'}{open.notes && <><br />{open.notes}</>}</p>
      {open.codes.length > 0 && <p className="part-codes">{open.codes.map(c => <code key={c}>{c}</code>)}</p>}
      <dl className="part-counts five">{([[sq ? 'Gjendja' : 'In stock', num(open.quantity)], [sq ? 'Rezervuar' : 'Reserved', num(open.reserved)], [sq ? 'E lirë' : 'Free', num(open.quantity - open.reserved)], [sq ? 'Blerja' : 'Purchase', money(open.purchase_price)], [sq ? 'Shitja' : 'Sale', money(open.sale_price)]]).map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
      {orders.flatMap(o => o.part_order_lines.filter(l => l.part_id === open.id && left(l) > 0).map(l => <section className="stock-box" key={l.id}><h3>{sq ? 'Në ardhje nga' : 'Incoming from'} {o.supplier} · {num(left(l))}{o.expected_at && ` · ${dateText(localDay(o.expected_at), lang)}`}</h3>{receiveRow(l)}</section>))}
      {needs.some(n => n.part_id === open.id && n.counted && n.state !== 'used') && <section className="stock-box"><h3>{sq ? 'Për këto punë' : 'For these jobs'}</h3><ul className="line-list">{needs.filter(n => n.part_id === open.id && n.counted && n.state !== 'used').map(n => { const s = partState(n.state, sq); return <li key={n.id}><b>{num(n.quantity)} ×</b><span><button type="button" className="text-btn" onClick={() => onOpen({ kind: 'order', id: n.work_order_id, focus: '.job-parts' })}>{n.plate}</button> {n.vehicle}</span><span className={`status ${s.tone}`}>{s.label}</span></li>; })}</ul></section>}
      <section className="stock-box"><h3>{sq ? 'Korrigjo gjendjen' : 'Correct the count'}</h3><div className="receive-row">
        <label>{sq ? 'Sa janë në raft' : 'How many are on the shelf'}<input type="number" min="0" step="any" value={count.value} onChange={e => setCount({ ...count, value: e.target.value })} /></label>
        <label>{sq ? 'Shënim' : 'Note'}<input value={count.note} maxLength={200} onChange={e => setCount({ ...count, note: e.target.value })} /></label>
        <button type="button" className="secondary-btn" disabled={busy || !count.value.trim()} onClick={() => void run('count_stock', { p_part: open.id, p_counted: Number(count.value), p_note: count.note }, sq ? 'Gjendja u korrigjua.' : 'Count corrected.').then(ok => { if (ok) setCount({ value: '', note: '' }); })}>{sq ? 'Ruaj numërimin' : 'Save count'}</button></div></section>
      {partMoves.length > 0 && <details className="stock-box"><summary>{sq ? 'Historiku i pjesës' : 'History of this part'}</summary>{history(partMoves, false)}</details>}
      <div className="modal-actions"><button type="button" className="text-btn" disabled={busy} onClick={() => { if (window.confirm(sq ? 'Të arkivohet kjo pjesë?' : 'Archive this part?')) void run('archive_part', { p_part: open.id }, sq ? 'Pjesa u arkivua.' : 'Part archived.').then(ok => { if (ok) setOpenId(''); }); }}>{sq ? 'Arkivo' : 'Archive'}</button>
        <button type="button" className="secondary-btn" onClick={() => { setBasket({ ...basket, [open.id]: { ...line(open), on: true } }); setOpenId(''); setTab('need'); }}>{sq ? 'Porosit' : 'Order'}</button>
        <button type="button" className="primary-btn" onClick={() => { setMsg(''); edit(open); }}>{sq ? 'Ndrysho' : 'Edit'}</button></div>
    </div></div>}

    {draft && <div className="modal-backdrop"><div className="modal part-window" role="dialog" aria-modal="true">
      <div className="modal-head"><h2>{draft.id ? (sq ? 'Ndrysho pjesën' : 'Edit part') : (sq ? 'Pjesë e re' : 'New part')}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setDraft(null)}><X /></button></div>
      {message}
      <div className="form-grid">{field('name', sq ? 'Emri i pjesës' : 'Part name')}{field('brand', sq ? 'Marka' : 'Brand')}
        <label className="wide">{sq ? 'Numrat OEM dhe barkodet (një për rresht)' : 'OEM numbers and barcodes (one per line)'}<textarea rows={3} value={draft.codes} onChange={e => setDraft({ ...draft, codes: e.target.value })} /></label>
        <button type="button" className="secondary-btn wide" onClick={() => setScan(true)}><ScanLine size={20} />{sq ? 'Skano një kod' : 'Scan a code'}</button>
        {field('supplier', sq ? 'Furnitori' : 'Supplier')}{field('location', sq ? 'Rafti' : 'Shelf')}{field('purchase_price', sq ? 'Çmimi i blerjes (EUR)' : 'Purchase price (EUR)', true)}{field('sale_price', sq ? 'Çmimi i shitjes (EUR)' : 'Sale price (EUR)', true)}
        {field('min_quantity', sq ? 'Sasia minimale në magazinë' : 'Minimum in storage', true)}{!draft.id && field('count', sq ? 'Sa keni tani' : 'How many you have now', true)}
        <label className="wide">{sq ? 'Shënime' : 'Notes'}<textarea rows={2} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label></div>
      <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button><button type="button" className="primary-btn" disabled={busy || !draft.name.trim()} onClick={() => void save()}>{sq ? 'Ruaj' : 'Save'}</button></div>
    </div></div>}
    {scan && <CodeScanner onClose={() => setScan(false)} onCode={code => { setScan(false); if (draft) setDraft(d => d && ({ ...d, codes: [d.codes.trim(), code].filter(Boolean).join('\n') })); else find(code); }} />}
  </div>;
}
