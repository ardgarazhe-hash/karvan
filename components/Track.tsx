'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutDashboard, Maximize, Plus } from 'lucide-react';
import Logo from '@/components/Logo';
import Circuit, { Marker, type Tone } from '@/components/Circuit';
import Ticker, { type Quote } from '@/components/Ticker';
import { stepDetail, stepText } from '@/components/Bell';
import { adminTurn } from '@/components/WorkshopBoard';
import { dateText, say, stageText, useLang } from '@/lib/language';
import type { Lang } from '@/lib/i18n';
import type { Alert } from '@/lib/db';
import type { Target, Task } from '@/lib/tasks';
import { useUpdates } from '@/lib/updates';

type Car = { id: string | number; plate: string; make: string; model: string; status: string; stage?: string; stage_detail?: string; color?: string };
type Props<T extends Car> = {
  vehicles: T[]; loaded: boolean; tasks: Task[] | null; checkedAt: number; alerts: Alert[]; idle?: boolean;
  onOpen: (target: Target) => void; onVehicle: (vehicle: T) => void; onSection: (section: string) => void; onReload: () => void;
  onAdd?: () => void; onClassic?: () => void; onFullScreen?: () => void;
};

/* The circuit runs clockwise from the finish line at the bottom. One sector is one step of a job: the vehicle stands there on the outer lane.
   A vehicle that cannot move on stands in the pit lane. x and y are the place of the name in the picture. */
const sectors = [
  { stage: 'inspection', section: 'inspections', x: 27, y: 78.5 }, { stage: 'quote', section: 'quotes', x: 17.4, y: 46.5 }, { stage: 'client', section: 'quotes', x: 36, y: 30.5 },
  { stage: 'repair', section: 'workOrders', x: 60, y: 25.5 }, { stage: 'final_check', section: 'workOrders', x: 67.4, y: 47.2 }, { stage: 'ready', section: 'vehicles', x: 59, y: 78.5 },
];
const problems = ['declined', 'codes', 'unrepaired'];
const pitStages = ['payment', 'parts', 'visit', 'codes', 'unrepaired'];
const SECTOR = 100 / sectors.length, ROOM = 6, ROWS = 6, LAPS = 7;
const worst = (tones: Tone[]): Tone | '' => tones.includes('red') ? 'red' : tones.includes('yellow') ? 'yellow' : tones.length ? 'green' : '';

/** The digits of an Albanian plate, or the end of another one, like the number on a racing car. */
const short = (plate: string) => plate.replace(/[\s.-]/g, '').match(/^[A-Z]{2}(\d{3})[A-Z]{2}$/i)?.[1] || plate.replace(/[\s.-]/g, '').slice(-4);

const ago = (at: string, lang: Lang) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 6e4)), hours = Math.round(minutes / 60), sq = lang === 'sq';
  if (minutes < 1) return sq ? 'tani' : 'now';
  if (minutes < 60) return sq ? `para ${minutes} min` : `${minutes} min ago`;
  if (hours < 24) return sq ? (hours === 1 ? 'para 1 ore' : `para ${hours} orësh`) : `${hours} h ago`;
  return dateText(new Date(at), lang);
};

const happened: Record<string, [sq: string, en: string, tone: Quote['tone']]> = {
  submitted: ['Tekniku e përfundoi punën', 'The technician finished the job', 'good'], closed: ['Puna u mbyll', 'The job was closed', 'good'],
  handed_over: ['Iu dorëzua klientit', 'Handed over to the client', 'good'], inspected: ['Inspektimi përfundoi', 'The inspection is finished', 'good'],
  quote_accepted: ['Klienti e pranoi ofertën', 'The client accepted the quote', 'good'], quote_declined: ['Klienti e refuzoi ofertën', 'The client declined the quote', 'bad'],
  extra_accepted: ['Klienti e pranoi punën shtesë', 'The client accepted the extra work', 'good'], extra_declined: ['Klienti e refuzoi punën shtesë', 'The client declined the extra work', 'bad'],
  visit_accepted: ['Klienti e pranoi vizitën', 'The client accepted the visit', 'good'], visit_declined: ['Klienti e refuzoi vizitën', 'The client declined the visit', 'bad'],
  plan_accepted: ['Klienti e miratoi planin e mirëmbajtjes', 'The client approved the maintenance plan', 'good'], plan_declined: ['Klienti nuk e miratoi planin e mirëmbajtjes', 'The client did not approve the maintenance plan', 'bad'],
  reported: ['Shoferi raportoi një problem', 'The driver reported a problem', 'warn'], reported_stop: ['Shoferi raportoi: nuk është i sigurt për udhëtim', 'The driver reported: not safe to drive', 'bad'],
  received: ['Mbërriti në magazinë', 'Arrived in storage', 'good'],
};

/** The state of the whole fleet as a race track. The same view is the dashboard and the screen after a time without activity ("idle"). */
export default function Track<T extends Car>({ vehicles, loaded, tasks, checkedAt, alerts, idle, onOpen, onVehicle, onSection, onReload, onAdd, onClassic, onFullScreen }: Props<T>) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const known = useRef<Set<string> | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [page, setPage] = useState(0);
  const [flash, setFlash] = useState<Task | null>(null);
  const version = (tasks || []).map(t => t.key).join();
  const updates = useUpdates(version);

  useEffect(() => { setNow(new Date()); const timer = setInterval(() => setNow(new Date()), 5000); return () => clearInterval(timer); }, []);
  // A screen that nobody touches still needs new dates and vehicles.
  const reload = useRef(onReload); reload.current = onReload;
  useEffect(() => { const timer = setInterval(() => reload.current(), 5 * 6e4); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!idle) return; const timer = setInterval(() => setPage(p => p + 1), 12000); return () => clearInterval(timer); }, [idle]);
  // Race control: a new step is announced in the middle of the idle screen. Elsewhere the bell does it.
  useEffect(() => {
    if (!tasks) return;
    const fresh = known.current && tasks.filter(t => t.ring && !known.current!.has(t.key));
    known.current = new Set(tasks.map(t => t.key));
    if (idle && fresh?.length) setFlash(fresh.find(t => t.mine) || fresh[0]);
    else setFlash(f => f && known.current!.has(f.key) ? f : null);
  }, [version, idle]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!flash) return; const timer = setTimeout(() => setFlash(null), 15000); return () => clearTimeout(timer); }, [flash]);

  const fleet = useMemo(() => vehicles.filter(v => v.status !== 'Archived'), [vehicles]);
  const working = fleet.filter(v => v.status === 'Operational').length;
  const unsafe = new Set((tasks || []).filter(t => t.step === 'driver_stop').map(t => t.vehicleId));
  const broken = (v: Car) => problems.includes(v.stage || '') || unsafe.has(String(v.id));
  const toneOf = (v: Car): Tone => broken(v) ? 'red' : adminTurn(v) || tasks?.some(t => t.mine && t.vehicleId === String(v.id)) ? 'yellow' : 'green';
  const jobs = fleet.filter(v => v.stage && v.stage !== 'operational');
  const inPit = jobs.filter(v => pitStages.includes(v.stage!)).sort((a, b) => pitStages.indexOf(a.stage!) - pitStages.indexOf(b.stage!));
  const inSector = (stage: string) => jobs.filter(v => (v.stage === 'declined' ? 'client' : v.stage) === stage);

  const mine = (tasks || []).filter(t => t.mine), red = fleet.filter(broken).length;
  const lost = !!now && !!checkedAt && now.getTime() - checkedAt > 9e4;
  const waiting = !tasks || !loaded;
  const flag = waiting || lost ? 'grey' : red ? 'red' : mine.length ? 'yellow' : 'green';
  const steps = mine.length === 1 ? (sq ? '1 hap pret veprimin tuaj' : '1 step is waiting for you') : (sq ? `${mine.length} hapa presin veprimin tuaj` : `${mine.length} steps are waiting for you`);
  const headline = lost ? (sq ? 'Lidhja u ndërpre' : 'Connection lost')
    : waiting ? (sq ? 'Po lexohet gjendja…' : 'Reading the state…')
    : red ? (red === 1 ? (sq ? '1 automjet ka problem' : '1 vehicle has a problem') : (sq ? `${red} automjete kanë problem` : `${red} vehicles have a problem`))
    : mine.length ? steps : (sq ? 'Pista është e lirë' : 'The track is clear');
  const under = lost ? (sq ? `Të dhënat janë të orës ${dateText(new Date(checkedAt), lang, 'time')}` : `This data is from ${dateText(new Date(checkedAt), lang, 'time')}`)
    : waiting ? '' : red && mine.length ? steps : mine.length ? '' : (sq ? 'Asgjë nuk pret veprimin tuaj' : 'Nothing is waiting for you');

  // Names of clients and suppliers stay off the idle screen: visitors can see it.
  const nameOf = (t: Task) => !idle ? t.plate : t.step === 'delivery_late' ? (sq ? 'Furnitor' : 'Supplier') : t.step.startsWith('visit_quote') || (t.step === 'payment' && !t.vehicleId) ? (sq ? 'Klient' : 'Client') : t.plate;
  const taskTone = (t: Task): Tone => t.step === 'driver_stop' || problems.includes(t.step) ? 'red' : t.mine ? 'yellow' : 'green';
  const order = { red: 0, yellow: 1, green: 2 };
  const seen = new Set<string>();
  const rows = [...(tasks || [])].sort((a, b) => order[taskTone(a)] - order[taskTone(b)] || Number(b.mine) - Number(a.mine))
    .filter(t => { const id = t.vehicleId || t.key; if (seen.has(id)) return false; seen.add(id); return true; });
  const pages = Math.max(1, Math.ceil(rows.length / ROWS)), first = idle ? (page % pages) * ROWS : 0;
  const shown = idle ? rows.slice(first, first + ROWS) : rows;

  const open = (v: T) => { const own = (tasks || []).filter(t => t.vehicleId === String(v.id)), next = own.find(t => t.mine) || own[0]; if (next) onOpen(next.target); else onVehicle(v); };
  const markers = (cars: T[], lane: 'stand' | 'pit', start: number, length: number, name: string) => {
    const visible = cars.length > ROOM ? cars.slice(0, ROOM - 1) : cars, all = visible.length + (cars.length > ROOM ? 1 : 0);
    const at = (i: number) => start + length * (i + 1) / (all + 1);
    return [...visible.map((v, i) => <Marker key={`${name}${v.id}`} lane={lane} at={at(i)} tone={toneOf(v)} color={v.color} label={short(v.plate)} title={`${v.plate} · ${v.make} ${v.model} · ${stageText(v.stage!, lang)}`} onClick={() => open(v)} />),
      ...(cars.length > ROOM ? [<Marker key={`${name}-more`} lane={lane} at={at(ROOM - 1)} tone={worst(cars.slice(ROOM - 1).map(toneOf)) || 'green'} label={`+${cars.length - ROOM + 1}`}
        title={sq ? `Edhe ${cars.length - ROOM + 1} automjete të tjera` : `${cars.length - ROOM + 1} more vehicles`} onClick={() => onSection('vehicles')} />] : [])];
  };

  const overdue = alerts.filter(a => a.kind === 'overdue' || a.kind === 'km_overdue'), soon = alerts.filter(a => a.kind === 'soon' || a.kind === 'km_soon');
  const count = (n: number) => String(n);
  const plans = () => onSection('plans');
  const quotes: Quote[] = waiting ? [{ key: 'wait', tag: 'KARVAN', text: sq ? 'Lëvizja nuk ndalet.' : 'Movement never stops.', tone: 'info' }] : [
    { key: 'fleet', tag: sq ? 'Në punë' : 'Operational', text: `${working}/${fleet.length}`, tone: working === fleet.length ? 'good' : 'info', onClick: () => onSection('vehicles') },
    { key: 'turn', tag: sq ? 'Radha juaj' : 'Your turn', text: count(mine.length), tone: mine.length ? 'warn' : 'good' },
    { key: 'jobs', tag: sq ? 'Në servis' : 'In the workshop', text: count(jobs.length), tone: 'info', onClick: () => onSection('workOrders') },
    { key: 'late', tag: sq ? 'Mirëmbajtje me vonesë' : 'Overdue maintenance', text: count(overdue.length), tone: overdue.length ? 'bad' : 'good', onClick: plans },
    { key: 'soon', tag: sq ? 'Mirëmbajtje së shpejti' : 'Maintenance due soon', text: count(soon.length), tone: soon.length ? 'warn' : 'good', onClick: plans },
    ...updates.map((u): Quote => { const h = happened[u.what]; return { key: u.key, tag: u.plate || (sq ? 'Vizitë' : 'Visit'), text: h[sq ? 0 : 1], tone: h[2], when: ago(u.at, lang) }; }),
    ...[...overdue, ...soon].slice(0, 6).map((a): Quote => ({ key: `service${a.key}`, tag: a.plate, text: say(a.text, lang), tone: a.kind.includes('overdue') ? 'bad' : 'warn',
      when: a.kind.includes('overdue') ? (sq ? 'me vonesë' : 'overdue') : (sq ? 'së shpejti' : 'due soon'), onClick: () => onOpen({ kind: 'plans', id: a.vehicleId || '' }) })),
  ];

  const pitTone = worst(inPit.map(toneOf));
  const label = (name: string, cars: T[]) => <><span>{name}</span><b>{cars.length}</b></>;

  return <section className={`track-view flag-${flag} ${idle ? 'idle' : ''}`}>
    <header className="track-head">
      {idle ? <div className="track-brand"><Logo size={42} /><b className="wordmark">KARVAN</b><span>{sq ? 'Lëvizja nuk ndalet.' : 'Movement never stops.'}</span></div>
        : <div className="track-tools">{onFullScreen && <button type="button" className="secondary-btn" onClick={onFullScreen}><Maximize size={17} />{sq ? 'Ekran i plotë' : 'Full screen'}</button>}
          {onClassic && <button type="button" className="secondary-btn" onClick={onClassic}><LayoutDashboard size={17} />{sq ? 'Pamja klasike' : 'Classic view'}</button>}
          {onAdd && <button type="button" className="primary-btn" onClick={onAdd}><Plus size={17} />{sq ? 'Shto automjet' : 'Add vehicle'}</button>}</div>}
      {now && <time className="track-clock"><b>{dateText(now, lang, 'time')}</b><span>{dateText(now, lang, 'full')}</span></time>}
    </header>

    <Circuit sectors={sectors.map(s => worst(inSector(s.stage).map(toneOf)))} running={fleet.filter(v => v.status === 'Operational').slice(0, LAPS).map(v => v.color)} moving={!lost}
        cars={<>{sectors.flatMap((s, i) => markers(inSector(s.stage), 'stand', i * SECTOR, SECTOR, s.stage))}{markers(inPit, 'pit', 12, 76, 'pit')}</>}>
        {sectors.map((s, i) => <button type="button" key={s.stage} className={`sector-name ${worst(inSector(s.stage).map(toneOf))}`} style={{ left: `${s.x}%`, top: `${s.y}%` }} onClick={() => onSection(s.section)}><i>{i + 1}</i>{label(stageText(s.stage, lang), inSector(s.stage))}</button>)}
        <button type="button" className={`sector-name ${pitTone}`} style={{ left: '23.5%', top: '60.4%' }} onClick={() => onSection('workOrders')}><i>Ⅱ</i>{label(sq ? 'Të ndalura' : 'Stopped', inPit)}</button>
        <div className="track-state" role="status">
          {flash ? <div className="race-control"><b>{nameOf(flash)}</b><span>{stepText(flash.step, lang)}</span></div>
            : <><h1>{headline}</h1>{under && <p>{under}</p>}{!waiting && fleet.length > 0 && <p className="track-count"><b>{working}</b>/{fleet.length} {sq ? 'automjete në punë' : 'vehicles operational'}</p>}</>}
        </div>
      </Circuit>

      <aside className="timing" aria-label={sq ? 'Hapat e radhës' : 'Next steps'}>
        <h2>{sq ? 'Hapat e radhës' : 'Next steps'}{idle && pages > 1 && <small>{page % pages + 1}/{pages}</small>}</h2>
        {!waiting && !rows.length && <p className="empty-note">{fleet.length ? (sq ? 'Asnjë punë në vazhdim.' : 'No work in progress.') : (sq ? 'Shtoni automjetin e parë për të filluar.' : 'Add the first vehicle to start.')}</p>}
        <ol start={first + 1}>{shown.map((t, i) => <li key={t.key}><button type="button" className={taskTone(t)} onClick={() => onOpen(t.target)}>
          <i>{first + i + 1}</i><b>{nameOf(t)}</b><span>{stepText(t.step, lang)}{stepDetail(t, lang) && <small>{stepDetail(t, lang)}</small>}</span></button></li>)}</ol>
        <p className="track-legend"><span className="yellow">{sq ? 'Radha juaj' : 'Your turn'}</span><span className="green">{sq ? 'Në vazhdim' : 'In progress'}</span><span className="red">Problem</span></p>
      </aside>
    <Ticker items={quotes} idle={idle} />
  </section>;
}
