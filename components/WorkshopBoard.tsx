'use client';
import { stageText, useLang } from '@/lib/language';
import type { Task } from '@/lib/tasks';

type Car = { id: string | number; plate: string; make: string; model: string; status: string; stage?: string; stage_detail?: string };
const columns = ['inspection', 'quote', 'client', 'parts', 'repair', 'final_check', 'ready'];
const alerts = ['declined', 'unrepaired', 'codes'];

/** The admin has to act before this car can move on. */
const adminTurn = (car: Car) => ['quote', 'payment', 'final_check', 'ready', ...alerts].includes(car.stage || '')
  || (car.stage === 'client' && !!car.stage_detail && new Date(car.stage_detail) < new Date());

/** Where every car is right now, from inspection to pickup. */
export default function WorkshopBoard<T extends Car>({ vehicles, tasks, onOpen }: { vehicles: T[]; tasks: Task[] | null; onOpen: (vehicle: T) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const cars = vehicles.filter(v => v.status !== 'Archived' && v.stage);
  if (!cars.length) return null;
  const turnOf = (v: Car) => adminTurn(v) || !!tasks?.some(t => t.mine && t.vehicleId === v.id);
  const turn = cars.filter(turnOf).length;
  const working = cars.filter(v => v.stage === 'operational').length;
  const card = (v: T) => <button type="button" key={v.id} className={`board-car ${turnOf(v) ? 'yours' : ''}`} onClick={() => onOpen(v)}>
    <b>{v.plate}</b><small>{v.make} {v.model}</small>
    {(v.stage === 'visit' || v.stage === 'payment' || alerts.includes(v.stage!)) && <small>{stageText(v.stage!, lang)}{v.stage === 'codes' && v.stage_detail && `: ${v.stage_detail}`}</small>}
    {turnOf(v) && <em>{v.stage === 'client' ? (sq ? 'Oferta skadoi' : 'Quote expired') : (sq ? 'Radha juaj' : 'Your turn')}</em>}
  </button>;
  const attention = cars.filter(v => alerts.includes(v.stage!));

  return <section className="panel board">
    <div className="board-head"><div><h2>{sq ? 'Ku është çdo automjet' : 'Where every vehicle is'}</h2>
      <p>{sq ? `${working} në punë · shtypni një automjet për të hapur hapin e radhës` : `${working} operational · select a vehicle to open its next step`}</p></div>
      <span className="board-turn">{turn ? (sq ? `Në pritje të veprimit tuaj: ${turn}` : `Waiting for you: ${turn}`) : (sq ? 'Asgjë nuk pret veprimin tuaj' : 'Nothing is waiting for you')}</span></div>
    <div className="board-columns">{columns.map(stage => {
      const here = cars.filter(v => (v.stage === 'visit' ? 'parts' : v.stage === 'payment' ? 'client' : v.stage) === stage);
      return <div className="board-column" key={stage}><h3>{stageText(stage, lang)}<b>{here.length}</b></h3>{here.map(card)}</div>;
    })}</div>
    {attention.length > 0 && <div className="board-alert"><h3>{sq ? 'Kërkojnë një vendim' : 'Need a decision'}<b>{attention.length}</b></h3><div>{attention.map(card)}</div></div>}
  </section>;
}
