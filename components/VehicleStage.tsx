'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, sayError, stageNext, stageText, useLang } from '@/lib/language';

type Staged = { id: string | number; status: string; stage?: string; stage_detail?: string };

/** Red is only for cars with a problem, not for cars that are simply waiting. */
export const stageTone = (stage?: string) => !stage ? '' : ['declined', 'unrepaired', 'codes'].includes(stage) ? 'attention'
  : ['inspection', 'quote', 'client', 'payment'].includes(stage) ? 'waiting' : ['repair', 'parts', 'visit', 'final_check'].includes(stage) ? 'maintenance' : stage === 'ready' ? 'ready' : 'operational';

/** Status of a car: what it is waiting for. */
export function StageBadge({ vehicle }: { vehicle: Staged }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const text = vehicle.status === 'Archived' ? (sq ? 'Arkivuar' : 'Archived')
    : vehicle.stage ? stageText(vehicle.stage, lang)
    : vehicle.status === 'Operational' ? (sq ? 'Në punë' : 'Operational') : vehicle.status === 'Maintenance' ? (sq ? 'Mirëmbajtje' : 'Maintenance') : (sq ? 'Kërkon vëmendje' : 'Needs attention');
  return <span className={`status ${stageTone(vehicle.stage) || vehicle.status.toLowerCase()}`}>{text}</span>;
}

const steps = ['inspection', 'quote', 'client', 'repair', 'final_check', 'ready'];

/** The road of a job, from inspection to pickup. */
export function StageTrack({ stage, early = false }: { stage: string; early?: boolean }) {
  const [lang] = useLang();
  // A pause for parts is an extra step: before the quote, or between the client's answer and the repair.
  // A visit is paid before the inspection, a repair before it starts.
  const road = stage === 'payment' ? steps.toSpliced(early ? 0 : 3, 0, stage) : stage === 'parts' || stage === 'visit' ? steps.toSpliced(early ? 1 : 3, 0, stage) : steps;
  const now = road.indexOf(stage === 'declined' ? 'client' : stage);
  if (now < 0) return null;
  return <ol className="stage-track">{road.map((step, n) => <li key={step} aria-current={n === now ? 'step' : undefined}
    className={n < now ? 'done' : n > now ? '' : stage === 'declined' ? 'now stopped' : ['parts', 'visit', 'payment'].includes(stage) ? 'now paused' : 'now'}>
    <i>{n < now ? '✓' : ['parts', 'visit', 'payment'].includes(step) ? 'Ⅱ' : n + 1}</i>{stageText(n === now ? stage : step, lang)}</li>)}</ol>;
}

/** Current stage, the reason, who acts next, and the admin's action if there is one. */
export function StagePanel({ vehicle, onChanged, onNext }: { vehicle: Staged; onChanged: () => void; onNext?: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const { stage, stage_detail: detail } = vehicle;
  if (!stage || vehicle.status === 'Archived') return null;

  const expired = stage === 'client' && !!detail && new Date(detail) < new Date();
  const reason = !detail ? '' : stage === 'client'
    ? `${expired ? (sq ? 'Oferta skadoi më' : 'The quote expired on') : (sq ? 'Oferta vlen deri më' : 'The quote is valid until')} ${dateText(new Date(detail), lang)}`
    : stage === 'visit' ? dateText(new Date(detail), lang, 'dateTime')
    : stage === 'codes' ? `DTC: ${detail}` : `${sq ? 'Urdhri' : 'Order'} ${detail}`;
  const run = async (action: 'hand_over_vehicle' | 'monitor_vehicle', question: string) => {
    if (!confirm(question)) return;
    setBusy(true); setMsg('');
    const { error } = await supabase!.rpc(action, { p_vehicle: vehicle.id });
    if (error) setMsg(error.message); else onChanged();
    setBusy(false);
  };
  return <div className="panel stage-panel">
    <div><p style={{ margin: 0 }}>{reason && <><b>{reason}</b> · </>}{expired ? (sq ? 'Administratori duhet të dërgojë një ofertë të re.' : 'The admin needs to send a new quote.') : stageNext(stage, lang)}</p>
      {msg && <p role="alert">{sayError(msg, lang)}</p>}</div>
    {stage === 'ready' && <button className="primary-btn" disabled={busy} onClick={() => void run('hand_over_vehicle', sq ? 'Automjeti iu dorëzua klientit?' : 'Has the vehicle been handed over to the client?')}>{sq ? 'U dorëzua' : 'Handed over'}</button>}
    {(stage === 'codes' || stage === 'unrepaired') && <button className="secondary-btn" disabled={busy} onClick={() => void run('monitor_vehicle', sq ? 'Ta pranoj gjendjen dhe ta kthej automjetin në punë? Defektet mbeten në histori.' : 'Accept the condition and return the vehicle to service? The faults stay in its history.')}>{sq ? 'Prano dhe monitoro' : 'Accept and monitor'}</button>}
    {onNext && <button className={stage === 'ready' ? 'secondary-btn' : 'primary-btn'} onClick={onNext}>{sq ? 'Hap hapin e radhës' : 'Open the next step'}</button>}
    <StageTrack stage={stage} early={vehicle.status === 'Attention' && !(stage === 'payment' && detail)} />
  </div>;
}
