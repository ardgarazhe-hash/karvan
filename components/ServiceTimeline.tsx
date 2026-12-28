'use client';
import { dateText, numberLocale, useLang } from '@/lib/language';

type Name = { sq: string; en: string };
export type PlannedVisit = { day: string; services: Name[]; plate?: string; vehicle?: string; customer?: string | null; order_id?: string | null; state?: string | null; price?: number; minutes?: number; with?: string[] };
export type Timeline = { visits: PlannedVisit[]; separate: number };

/** The visits of the next 12 months, each with every service done in it. Visits on one day for one client are shown together. */
export default function ServiceTimeline({ visits, showVehicle, onOpenOrder }: { visits: PlannedVisit[]; showVehicle?: boolean; onOpenOrder?: (id: string) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const money = (n: number) => `${Number(n).toLocaleString(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;
  if (!visits.length) return <p className="muted">{sq ? 'Asnjë vizitë në 12 muajt e ardhshëm.' : 'No visits in the next 12 months.'}</p>;
  const days: { key: string; day: string; customer?: string | null; items: PlannedVisit[] }[] = [];
  for (const v of visits) {
    const key = `${v.day}|${v.customer || v.plate || ''}`, last = days.find(d => d.key === key);
    if (last) last.items.push(v); else days.push({ key, day: v.day, customer: v.customer, items: [v] });
  }
  return <ol className="visit-timeline">{days.map(d => { const total = d.items.reduce((n, v) => n + Number(v.price || 0), 0); return <li key={d.key}>
    <div className="visit-day"><b>{dateText(new Date(`${d.day}T12:00:00`), lang)}</b>{showVehicle && d.customer && <span>{d.customer}</span>}{total > 0 && <strong>{money(total)}</strong>}</div>
    {d.items.map((v, n) => <div className="visit-work" key={n}>
      {showVehicle && <p><b>{v.plate}</b> {v.vehicle}</p>}
      <ul>{v.services.map((s, i) => <li key={i}>{sq ? s.sq : s.en}</li>)}</ul>
      {!showVehicle && !!v.with?.length && <small>{sq ? 'Në të njëjtën ditë me' : 'Same day as'} {v.with.join(', ')}</small>}
      {v.order_id && onOpenOrder && <button type="button" className="text-btn" onClick={() => onOpenOrder(v.order_id!)}>{sq ? 'Takimi është caktuar: hap urdhrin' : 'Appointment made: open order'}</button>}
    </div>)}
  </li>; })}</ol>;
}
