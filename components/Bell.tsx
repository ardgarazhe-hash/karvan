'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Bell as BellIcon, Volume2, VolumeX, X } from 'lucide-react';
import { chime, prepareChime, setSound, soundOn } from '@/lib/chime';
import { dateText, say, useLang } from '@/lib/language';
import type { Lang } from '@/lib/i18n';
import { isPlanned, type Target, type Task } from '@/lib/tasks';

const steps: Record<string, [sq: string, en: string]> = {
  assign: ['Caktoni teknikun për vizitën', 'Assign a technician to the visit'],
  inspector: ['Caktoni teknikun për inspektimin', 'Assign a technician to the inspection'],
  inspection: ['Inspektimi duhet plotësuar', 'The inspection needs to be completed'],
  quote: ['Vendosni çmimet dhe dërgoni ofertën', 'Enter the prices and send the quote'],
  confirm_parts: ['Tekniku kërkon pjesë: konfirmoni çmimin dhe disponueshmërinë', 'The technician needs parts: confirm price and availability'],
  confirm_urgent: ['Tekniku kërkon pjesë urgjente: konfirmoni çmimin dhe disponueshmërinë', 'The technician needs urgent parts: confirm price and availability'],
  plan_confirm: ['Servis i planifikuar: konfirmoni datën dhe teknikun', 'Planned service: confirm the date and the technician'],
  client: ['Në pritje të përgjigjes së klientit', 'Waiting for the client’s answer'],
  expired: ['Oferta skadoi: dërgoni një të re', 'The quote expired: send a new one'],
  declined: ['Klienti e refuzoi ofertën: vendosni si të vazhdohet', 'The client declined the quote: decide what to do'],
  accepted: ['Klienti e pranoi ofertën: caktoni një teknik aktiv', 'The client accepted the quote: assign an active technician'],
  approve: ['Caktoni teknikun dhe miratoni urdhrin', 'Assign a technician and approve the order'],
  visit_date: ['Në pritje të pjesëve: caktoni datën e vizitës së dytë', 'Waiting for parts: set the date of the second visit'],
  visit_today: ['Vizita e dytë: konfirmoni pjesët dhe automjetin', 'Second visit: confirm the parts and the vehicle'],
  parts: ['Në pritje të pjesëve', 'Waiting for parts'],
  parts_ready: ['Të gjitha pjesët mbërritën: caktoni vizitën e dytë', 'All parts have arrived: book the second visit'],
  parts_here: ['Të gjitha pjesët mbërritën: konfirmojini në punë', 'All parts have arrived: confirm it on the job'],
  order_parts: ['Porositni pjesët që mungojnë', 'Order the missing parts'],
  delivery_late: ['Dërgesa e pjesëve është me vonesë', 'The parts delivery is late'],
  visit_later: ['Pjesët mbërritën, pritet vizita e dytë', 'Parts are here, waiting for the second visit'],
  planned: ['Vizitë e planifikuar', 'Planned visit'],
  approved: ['Puna u miratua dhe pret teknikun', 'The job is approved and waiting for the technician'],
  repair: ['Riparimi është në proces', 'The repair is in progress'],
  checking: ['Diagnostikimi është në proces', 'The diagnosis is in progress'],
  servicing: ['Servisi është në proces', 'The service is in progress'],
  final_check: ['Puna përfundoi: kontrolli përfundimtar', 'The work is done: final check'],
  ready: ['Dorëzojani automjetin klientit', 'Hand the vehicle over to the client'],
  ready_wait: ['Në pritje që tekniku të konfirmojë dorëzimin', 'Waiting for the technician to confirm the hand-over'],
  codes: ['Vendosni për kodet e mbetura', 'Decide about the remaining codes'],
  unrepaired: ['Riparimi nuk u krye: vendosni si të vazhdohet', 'Repair not done: decide what to do'],
  app_error: ['Diçka në aplikacion nuk funksionoi: shikoni hollësitë', 'Something in the app did not work: see the details'],
  driver_report: ['Shoferi raportoi një problem', 'The driver reported a problem'],
  driver_stop: ['Shoferi raportoi: nuk është i sigurt për udhëtim', 'The driver reported: not safe to drive'],
  plan_review: ['Kontrolloni planin e ri të mirëmbajtjes', 'Review the new maintenance plan'],
  plan_send: ['Dërgojani klientit planin për miratim', 'Send the plan to the client for approval'],
  plan_client: ['Në pritje që klienti të miratojë planin', 'Waiting for the client to approve the plan'],
  plan_declined: ['Klienti nuk e miratoi planin e mirëmbajtjes', 'The client did not approve the maintenance plan'],
  plan_error: ['Servisi i planifikuar nuk u krijua: hapni planin', 'The planned service was not created: open the plan'],
  visit_send: ['Servis i planifikuar: dërgojani klientit takimin', 'Planned service: send the appointment to the client'],
  visit_client: ['Në pritje që klienti të konfirmojë takimin', 'Waiting for the client to confirm the appointment'],
  visit_change: ['Klienti kërkon kohë tjetër për takimin', 'The client asks for another appointment time'],
  visit_confirmed: ['Klienti e konfirmoi takimin', 'The client confirmed the appointment'],
  visit_missed: ['Automjeti nuk erdhi në takim: caktoni kohë të re', 'The vehicle missed its appointment: set a new time'],
  visit_quote_client: ['Në pritje që klienti të pranojë vizitën', 'Waiting for the client to accept the visit'],
  visit_quote_expired: ['Oferta e vizitës skadoi: dërgojeni përsëri', 'The visit quote expired: send it again'],
  visit_quote_declined: ['Klienti e refuzoi vizitën: vendosni si të vazhdohet', 'The client declined the visit: decide what to do'],
  payment: ['Klienti pranoi: regjistroni pagesën që puna të fillojë', 'The client accepted: record the payment so the work can start'],
  payment_waiting: ['Inspektimi hapet kur të paguhet vizita', 'The inspection opens when the visit is paid'],
  visit_waiting: ['Inspektimi hapet kur klienti të pranojë vizitën', 'The inspection opens when the client accepts the visit'],
  extra_send: ['Pjesët u konfirmuan: dërgojani klientit punën shtesë', 'The parts are confirmed: send the extra work to the client'],
  extra_client: ['Në pritje të përgjigjes për punën shtesë', 'Waiting for the answer about the extra work'],
  extra_expired: ['Oferta e punës shtesë skadoi: dërgojeni përsëri ose tërhiqeni', 'The extra work quote expired: send it again or withdraw it'],
  extra_declined: ['Klienti e refuzoi punën shtesë', 'The client declined the extra work'],
  extra_accepted: ['U pranua punë shtesë: shihni listën e punës', 'Extra work was accepted: see the job checklist'],
  service_overdue: ['Mirëmbajtja ka kaluar afatin', 'Maintenance is overdue'],
  service_soon: ['Mirëmbajtja po afrohet', 'Maintenance is due soon'],
};
const REMIND = 5 * 60000;
export const stepText = (step: string, lang: Lang) => (steps[step] || [step, step])[lang === 'sq' ? 0 : 1];
export const stepDetail = (t: Task, lang: Lang) => !t.detail ? '' : t.step === 'codes' ? t.detail : t.step.startsWith('service') ? say(t.detail, lang) : dateText(new Date(t.detail), lang, t.step === 'delivery_late' ? 'short' : 'dateTime');

/** Next steps, with a sound when something new arrives and a reminder until it has been seen. */
export default function Bell({ tasks, account, onOpen }: { tasks: Task[] | null; account: string; onOpen: (target: Target) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'steps' | 'planned'>('steps');
  const read = useRef(new Set<string>()); // the windows that were looked at while the list is open
  const [sound, setSoundState] = useState(true);
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<Task | null>(null);
  const known = useRef<Record<string, boolean> | null>(null);
  const store = `karvan-seen-${account}`;
  const text = (t: Task) => stepText(t.step, lang);
  const extra = (t: Task) => stepDetail(t, lang);
  const keep = (next: Record<string, boolean>) => { known.current = next; setSeen(next); try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* kept until reload */ } };

  useEffect(() => { setSoundState(soundOn()); return prepareChime(); }, []);
  useEffect(() => {
    if (!tasks) return;
    if (!known.current) try { known.current = JSON.parse(localStorage.getItem(store) || '{}'); } catch { known.current = {}; }
    const before = known.current!;
    const fresh = tasks.filter(t => !(t.key in before));
    // Steps that are over are forgotten, so a job that comes back rings again.
    // Maintenance dates load separately, so they are never forgotten.
    const next = Object.fromEntries([...Object.entries(before).filter(([k]) => k.startsWith('service:')), ...tasks.map(t => [t.key, before[t.key] ?? !t.ring])]);
    if (JSON.stringify(next) !== JSON.stringify(before) || !Object.keys(seen).length) keep(next);
    setToast(t => t && tasks.some(x => x.key === t.key) ? t : null); // the step is over
    const news = fresh.filter(t => t.ring);
    if (news.length) { setToast(news.find(t => t.mine) || news[0]); chime(); }
  }, [tasks]); // eslint-disable-line react-hooks/exhaustive-deps

  const latest = useRef(tasks);
  latest.current = tasks;
  useEffect(() => { if (open) read.current.add(tab); }, [open, tab]);

  const unseen = (tasks || []).filter(t => seen[t.key] === false);
  const waiting = unseen.some(t => t.mine);
  useEffect(() => { if (!waiting) return; const timer = setInterval(chime, REMIND); return () => clearInterval(timer); }, [waiting]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 15000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const outside = (e: PointerEvent) => { if (!(e.target as Element).closest('.notification-wrap')) setOpen(false); };
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside);
      const done = new Set((latest.current || []).filter(t => read.current.has(isPlanned(t) ? 'planned' : 'steps')).map(t => t.key));
      keep(Object.fromEntries(Object.entries(known.current || {}).map(([k, v]) => [k, v || done.has(k)]))); // these have been read
      read.current.clear();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = (tasks || []).filter(t => t.mine);
  const rows = (tasks || []).filter(t => isPlanned(t) === (tab === 'planned')), mine = rows.filter(t => t.mine), others = rows.filter(t => !t.mine);
  // Opens on the window that has something for this person.
  const toggle = () => { setToast(null); if (!open) { const first = unseen.find(t => t.mine) || all[0]; setTab(first && isPlanned(first) && !unseen.some(t => t.mine && !isPlanned(t)) ? 'planned' : 'steps'); } setOpen(!open); };
  const go = (t: Task) => { keep({ ...known.current, [t.key]: true }); setOpen(false); setToast(null); onOpen(t.target); };
  const row = (t: Task) => <button type="button" key={t.key} className={`notification-row ${seen[t.key] === false ? 'new' : ''} ${t.mine ? 'mine' : ''}`} onClick={() => go(t)}>
    <b>{t.plate}</b><span>{text(t)}{extra(t) && <small>{extra(t)}</small>}</span><ArrowRight size={17} /></button>;

  return <div className="notification-wrap">
    <button type="button" className={`bell ${unseen.length ? 'ringing' : ''} ${all.length ? 'busy' : ''}`} aria-expanded={open} onClick={toggle}
      aria-label={sq ? `Njoftimet: ${all.length} presin veprimin tuaj, ${unseen.length} të reja` : `Notifications: ${all.length} waiting for you, ${unseen.length} new`}>
      <BellIcon size={22} />{all.length > 0 && <span className="notification-count">{all.length > 99 ? '99+' : all.length}</span>}</button>
    {open && <div className="notification-menu">
      <div className="notification-head"><b>{sq ? 'Njoftimet' : 'Notifications'}</b>
        <button type="button" className="text-btn" aria-pressed={sound} onClick={() => { const on = !sound; setSound(on); setSoundState(on); if (on) chime(); }}>
          {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}{sound ? (sq ? 'Zëri aktiv' : 'Sound on') : (sq ? 'Pa zë' : 'Sound off')}</button></div>
      <div className="notification-tabs" role="group" aria-label={sq ? 'Njoftimet' : 'Notifications'}>{(['steps', 'planned'] as const).map(k => { const own = all.filter(t => isPlanned(t) === (k === 'planned')); return <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
        {k === 'steps' ? (sq ? 'Hapat e radhës' : 'Next steps') : (sq ? 'Të planifikuara' : 'Planned')} <b className={own.some(t => seen[t.key] === false) ? 'new' : ''}>{own.length}</b></button>; })}</div>
      <div className="notification-list">
        <h4>{sq ? 'Radha juaj' : 'Your turn'} ({mine.length})</h4>
        {mine.length ? mine.map(row) : <p className="empty-note">{sq ? 'Asgjë nuk pret veprimin tuaj.' : 'Nothing is waiting for you.'}</p>}
        {others.length > 0 && <><h4>{sq ? 'Në vazhdim te të tjerët' : 'In progress with others'} ({others.length})</h4>{others.map(row)}</>}
      </div>
    </div>}
    {toast && !open && createPortal(<div className="toast" role="status"><button type="button" className="toast-open" onClick={() => go(toast)}>
      <BellIcon size={22} /><span><b>{toast.plate}</b>{text(toast)}</span><em>{sq ? 'Hap' : 'Open'}</em></button>
      <button type="button" className="toast-close" aria-label={sq ? 'Mbyll' : 'Close'} onClick={() => setToast(null)}><X size={18} /></button></div>, document.body)}
  </div>;
}
