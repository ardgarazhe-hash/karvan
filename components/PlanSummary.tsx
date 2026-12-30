'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, sayError, useLang } from '@/lib/language';
import { localDate } from '@/lib/tasks';
import { localDay } from '@/lib/stock';

type Plan = { km: number | null; status: string; count: number; next: { sq: string; en: string; day: string } | null; answer: string | null };

/** The maintenance plan in a few lines, on the vehicle card. The plan and the usage form have pages of their own. */
export default function PlanSummary({ vehicleId, onPlan, onUsage }: { vehicleId: string; onPlan: () => void; onUsage: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [plan, setPlan] = useState<Plan | null>(null);
  const [ready, setReady] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let alive = true;
    void Promise.all([
      supabase!.from('service_programs').select('status,km_per_month').eq('vehicle_id', vehicleId).maybeSingle(),
      supabase!.from('maintenance_plans').select('name,name_en,expected_at,active').eq('vehicle_id', vehicleId).order('expected_at', { nullsFirst: false }),
      supabase!.from('service_approvals').select('status,valid_until').eq('vehicle_id', vehicleId).neq('status', 'replaced').order('created_at', { ascending: false }).limit(1),
    ]).then(([p, m, a]) => {
      if (!alive) return;
      const error = p.error || m.error || a.error;
      if (error) return setMsg(error.message);
      // in a proposal every service counts; afterwards only those in the plan
      const list = m.data!.filter(x => x.active || p.data?.status === 'review');
      const first = list.find(x => x.expected_at), last = a.data![0];
      setPlan(p.data && { km: p.data.km_per_month, status: p.data.status, count: list.length, next: first ? { sq: first.name, en: first.name_en || first.name, day: first.expected_at.slice(0, 10) } : null,
        answer: last?.status === 'accepted' && (last.valid_until || '') < localDate() ? null : last?.status || null });
      setReady(true);
    });
    return () => { alive = false; };
  }, [vehicleId]);

  const [tone, state] = !plan ? ['off', sq ? 'Pa plan' : 'No plan'] : plan.status === 'review' ? ['wait', sq ? 'Për t’u shqyrtuar' : 'To review'] : plan.status === 'paused' ? ['off', sq ? 'I ndaluar' : 'Paused']
    : plan.answer === 'accepted' ? ['good', sq ? 'I miratuar nga klienti' : 'Approved by the client'] : plan.answer === 'sent' ? ['wait', sq ? 'Në pritje të klientit' : 'Waiting for the client']
    : plan.answer === 'declined' ? ['bad', sq ? 'Klienti nuk e miratoi' : 'Not approved by the client'] : ['wait', sq ? 'Për t’iu dërguar klientit' : 'To send to the client'];
  return <section className="panel plan-page plan-summary">
    <div className="plan-head"><h2>{sq ? 'Plani i mirëmbajtjes' : 'Maintenance plan'}</h2>{ready && <span className={`plan-state ${tone}`}>{state}</span>}</div>
    {msg && <p role="alert" className="form-error">{sayError(msg, lang)}</p>}
    {!ready && !msg && <p className="muted">{sq ? 'Duke ngarkuar...' : 'Loading...'}</p>}
    {ready && (plan ? <dl className="plan-facts">
      <div><dt>{sq ? 'Shërbime në plan' : 'Services in the plan'}</dt><dd>{plan.count}</dd></div>
      <div><dt>{sq ? 'Km në muaj' : 'Km per month'}</dt><dd>{plan.km ? plan.km.toLocaleString(numberLocale(lang)) : '—'}</dd></div>
      <div><dt>{sq ? 'Shërbimi i radhës' : 'Next service'}</dt><dd>{plan.next ? <>{dateText(localDay(plan.next.day), lang)}<small>{sq ? plan.next.sq : plan.next.en}</small></> : '—'}</dd></div></dl>
      : <p className="muted">{sq ? 'Përgjigjuni si punon automjeti dhe aplikacioni përgatit planin.' : 'Answer how the vehicle works and the app prepares the plan.'}</p>)}
    {ready && <div className="parts-actions">
      {plan && <button type="button" className="primary-btn" onClick={onPlan}>{sq ? 'Hap planin' : 'Open plan'}</button>}
      <button type="button" className={plan ? 'secondary-btn' : 'primary-btn'} onClick={onUsage}>{plan ? (sq ? 'Ndrysho përdorimin' : 'Change the usage') : (sq ? 'Krijo planin' : 'Create plan')}</button></div>}
  </section>;
}
