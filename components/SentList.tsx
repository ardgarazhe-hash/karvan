'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';
import type { Item, Phase, Sent, SentState } from '@/lib/clients';
import type { Target } from '@/lib/tasks';
import VisitQuote from './VisitQuote';

const states: Record<SentState, [sq: string, en: string, tone: string]> = {
  waiting: ['Në pritje të klientit', 'Waiting for client', 'waiting'], accepted: ['Pranuar', 'Accepted', 'ready'], declined: ['Refuzuar', 'Declined', 'attention'],
  expired: ['Skaduar', 'Expired', 'maintenance'], changing: ['Në ndryshim', 'Being changed', 'maintenance'], cancelled: ['Anuluar', 'Cancelled', 'archived'],
};
export const sentState = (state: SentState, sq: boolean) => states[state][sq ? 0 : 1];
export const phaseTitle = (kind: Phase['kind'], sq: boolean) => ({ visit: ['Vizita dhe diagnostikimi', 'Visit and diagnosis'], repair: ['Riparimi', 'Repair'], extra: ['Punë shtesë', 'Extra work'], plan: ['Plan mirëmbajtjeje', 'Maintenance plan'] })[kind][sq ? 0 : 1];

type Props = { rows: Sent[]; customers?: Map<string, string>; openId?: string; onOpen: (target: Target) => void; onCustomer?: (id: string) => void; onChanged: () => void };

/** The quotes of clients: one row each, which opens to show every phase the client received. */
export default function SentList({ rows, customers, openId, onOpen, onCustomer, onChanged }: Props) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [visit, setVisit] = useState<Phase['visit'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const money = (n: number, currency: string) => `${n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  const when = (value: string) => dateText(new Date(value), lang, 'dateTime');
  const run = async (name: string, args: object) => { setBusy(true); setMsg(''); const { error } = await supabase!.rpc(name, args); setBusy(false); if (error) setMsg(error.message); else onChanged(); };
  const lines = (items: Item[], x: Phase, live = false) => <ul className="line-list">{items.map((i, n) => <li key={n}><span>{sq ? i.sq : i.en || i.sq}{i.quantity != null && ` × ${Number(i.quantity).toLocaleString(numberLocale(lang))}`}</span>
    <span className="line-end">{live && i.vehicleId && x.state !== 'cancelled' && <button type="button" className="text-btn" disabled={busy} onClick={() => void run('waive_diagnosis_fee', { p_visit: x.id, p_vehicle: i.vehicleId, p_waive: !i.waived })}>{i.waived ? (sq ? 'Rikthe tarifën' : 'Charge the fee') : (sq ? 'Hiq tarifën' : 'Remove the fee')}</button>}
      <strong>{i.waived ? (sq ? 'Falas' : 'Free') : money(Number(i.total), x.currency)}</strong></span></li>)}</ul>;

  return <><div className="sent-list">{msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}{rows.map(q => { const last = q.phases[q.phases.length - 1]; return <details key={q.id} id={`quote-${q.id}`} open={q.id === openId || undefined}>
    <summary>
      <span>{customers && <b>{(q.customerId && customers.get(q.customerId)) || (sq ? 'Pa klient' : 'No customer')}</b>}<b className={customers ? 'plain' : ''}>{q.plates.slice(0, 3).join(', ') || '—'}{q.plates.length > 3 && ` +${q.plates.length - 3}`}</b><small>{q.plates.length === 1 ? last.car : `${q.plates.length} ${sq ? 'automjete' : 'vehicles'}`}</small></span>
      <span>{q.phases.length > 1 ? `${q.phases.length} ${sq ? 'faza' : 'phases'}` : phaseTitle(last.kind, sq)}<small>{q.phases.length > 1 ? `${sq ? 'E fundit' : 'Last'}: ${phaseTitle(last.kind, sq)}` : last.number}</small></span>
      <span>{dateText(new Date(q.sentAt), lang)}<small>{q.state === 'waiting' ? q.phases.some(p => p.state === 'waiting' && p.openedAt) ? (sq ? 'Hapur nga klienti' : 'Opened by the client') : (sq ? 'Ende e pahapur' : 'Not opened yet') : ''}</small></span>
      <strong>{money(q.total, q.currency)}</strong>
      <em className={`status ${states[q.state][2]}`}>{sentState(q.state, sq)}</em>
    </summary>
    <div className="sent-detail">{q.phases.map((x, n) => <section className="phase" key={x.id}>
      <div className="phase-head"><h3>{x.kind !== 'plan' && `${sq ? 'Faza' : 'Phase'} ${n + 1}: `}{phaseTitle(x.kind, sq)}{x.kind !== 'visit' && q.plates.length > 1 && ` · ${x.plate}`}</h3><em className={`status ${states[x.state][2]}`}>{sentState(x.state, sq)}</em></div>
      {x.reason && <p>{x.reason}</p>}
      {x.visit && (x.visit.visitAt || x.visit.place) && <p>{[x.visit.visitAt && when(x.visit.visitAt), x.visit.place].filter(Boolean).join(' · ')}</p>}
      {lines(x.items, x, true)}
      <p className="phase-total">{sq ? 'Totali' : 'Total'}: <b>{money(x.total, x.currency)}</b></p>
      <p>{sq ? 'Dërguar' : 'Sent'}: {when(x.sentAt)}
        {x.openedAt && <><br />{sq ? 'Hapur nga klienti' : 'Opened by the client'}: {when(x.openedAt)}</>}
        {x.answeredAt && <><br />{x.byPhone ? (sq ? 'Pranuar me telefon' : 'Accepted by phone') : sentState(x.state, sq)}: {when(x.answeredAt)}{x.clientName && ` · ${x.clientName}`}</>}
        {x.until && (x.state === 'waiting' || x.state === 'expired' || x.kind === 'plan') && <><br />{sq ? 'Vlen deri më' : 'Valid until'}: {dateText(new Date(x.until), lang)}</>}</p>
      {x.note && <blockquote>{x.note}</blockquote>}
      {x.versions.length > 0 && <details className="versions"><summary>{sq ? 'Versionet e mëparshme' : 'Earlier versions'} ({x.versions.length})</summary>{x.versions.map(v => <div key={v.at}><p>{when(v.at)} · <b>{money(v.total, x.currency)}</b></p>{lines(v.items, x)}</div>)}</details>}
      <div className="parts-actions">
        {x.visit && ['waiting', 'expired', 'declined'].includes(x.state) && <><button type="button" className="primary-btn" onClick={() => setVisit(x.visit)}>{sq ? 'Ndrysho ose dërgo përsëri' : 'Change or send again'}</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={() => { if (confirm(sq ? 'Ta anuloj këtë vizitë? Inspektimet e hapura do të mund të fillojnë pa pranimin e klientit.' : 'Cancel this visit? Open inspections will be able to start without the client’s acceptance.')) void run('withdraw_visit_quote', { p_visit: x.id }); }}>{sq ? 'Anulo vizitën' : 'Cancel the visit'}</button></>}
        {x.orderId && <button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'order', id: x.orderId!, focus: x.kind === 'extra' ? '.quote-additions' : '.quote-editor' })}>{sq ? 'Hap urdhrin e punës' : 'Open work order'}</button>}
        {x.kind === 'plan' && <button type="button" className="secondary-btn" onClick={() => onOpen({ kind: 'plans', id: x.vehicleId })}>{sq ? 'Hap planin' : 'Open plan'}</button>}
      </div></section>)}
      {onCustomer && q.customerId && <button type="button" className="secondary-btn sent-client" onClick={() => onCustomer(q.customerId!)}>{sq ? 'Profili i klientit' : 'Customer profile'}</button>}
    </div>
  </details>; })}</div>
  {visit && <VisitQuote visit={visit} onClose={() => setVisit(null)} onDone={onChanged} />}</>;
}
