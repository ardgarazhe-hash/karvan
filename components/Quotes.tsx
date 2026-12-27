'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { allRows, counted } from '@/lib/rows';
import { loadSent, type Sent, type SentState } from '@/lib/clients';
import { sayError, useLang } from '@/lib/language';
import { spotlight } from '@/lib/focus';
import type { Target } from '@/lib/tasks';
import SentList, { sentState } from './SentList';
import VisitQuote from './VisitQuote';

const filters: SentState[] = ['waiting', 'accepted', 'declined', 'expired'];

/** Every quote with its phases, and every maintenance plan sent to clients, and what they answered. A new quote starts with the visit. */
export default function Quotes({ target, onTargetDone, onOpen, onCustomer, onChanged }: { target: Target | null; onTargetDone: () => void; onOpen: (target: Target) => void; onCustomer: (id: string) => void; onChanged: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [rows, setRows] = useState<Sent[] | null>(null);
  const [names, setNames] = useState(new Map<string, string>());
  const [filter, setFilter] = useState<SentState | 'all'>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState('');

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([loadSent(), allRows(() => supabase!.from('customers').select('id,name', counted).order('id'))]);
    if (s.error || c.error) return setError((s.error || c.error)!.message);
    setError(''); setNames(new Map(c.data!.map(x => [x.id, x.name]))); setRows(s.data);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Opened from a notification: show that quote.
  useEffect(() => {
    if (target?.kind !== 'quotes') return;
    setFilter('all'); setQuery(''); setOpenId(target.id);
    void load().then(() => { spotlight(`#quote-${target.id}`); onTargetDone(); });
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = () => { void load(); onChanged(); };

  const of = (f: SentState | 'all') => (rows || []).filter(x => f === 'all' || x.state === f);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return of(filter).filter(x => !words || `${(x.customerId && names.get(x.customerId)) || ''} ${x.plates.join(' ')} ${x.plates.join(' ').replace(/\s/g, '')} ${x.phases.map(y => `${y.car} ${y.number}`).join(' ')}`.toLowerCase().includes(words));
  }, [rows, names, filter, query]); // eslint-disable-line react-hooks/exhaustive-deps

  return <>
    <div className="page-heading"><div><h1>{sq ? 'Ofertat' : 'Quotes'}</h1><p>{sq ? 'Çfarë u është dërguar klientëve dhe si janë përgjigjur.' : 'What was sent to clients, and how they answered.'}</p></div>
      <button type="button" className="primary-btn" onClick={() => setAdding(true)}><Plus size={17} />{sq ? 'Ofertë e re' : 'New quote'}</button></div>
    <div className="order-filters"><div className="segments" role="group" aria-label={sq ? 'Statusi' : 'Status'}>{(['all', ...filters] as const).map(f =>
      <button type="button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? (sq ? 'Të gjitha' : 'All') : sentState(f, sq)}<b>{of(f).length}</b></button>)}</div>
      <div className="searchbox"><input value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko klientin, targën ose numrin…' : 'Search customer, plate or number…'} aria-label={sq ? 'Kërko' : 'Search'} /></div></div>
    {error && <p role="alert" className="form-error">{sayError(error, lang)}</p>}
    {!rows && !error && <p className="panel empty">{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {rows && !shown.length && <p className="panel empty">{rows.length ? (sq ? 'Asnjë ofertë në këtë pamje.' : 'No quotes in this view.') : (sq ? 'Ende nuk është dërguar asnjë ofertë.' : 'No quote has been sent yet.')}</p>}
    <SentList rows={shown} customers={names} openId={openId} onOpen={onOpen} onCustomer={onCustomer} onChanged={changed} />
    {adding && <VisitQuote onClose={() => setAdding(false)} onDone={changed} />}
  </>;
}
