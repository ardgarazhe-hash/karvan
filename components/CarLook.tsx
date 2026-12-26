'use client';
import type { ReactNode } from 'react';
import { brandShape, carColors } from '@/lib/brands';
import { useLang } from '@/lib/language';

/** A number plate as it looks on the car. The blue "AL" bands are only for the Albanian format AA 123 BB. */
export function Plate({ value }: { value: string }) {
  const parts = value.toUpperCase().replace(/[\s.-]/g, '').match(/^([A-Z]{2})(\d{3})([A-Z]{2})$/);
  return <span className={`plate ${parts ? 'al' : ''}`} role="img" aria-label={value}>
    {parts && <span className="plate-band"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.2 10.6 4.4 8.4 3.2 6 4l1.9.9.6 1.6L10 8.3 8.7 9.6 7 7.4 5.6 9 4.7 6.7 3.4 9 2 7.6l.5 4L1 11.4l1.5 3 -1 .5 2.4 1.7 2.9-.4 1.6-.9-1 2.6-2 .8 2.5.6 1.6-.9L9.300 21l2.7 2.200L14.700 21l-.2-2.600 1.600.900 2.500-.600-2-.800-1-2.600 1.600.900 2.900.400 2.400-1.700-1-.500 1.500-3-1.500.200.500-4L20.600 9l-1.300-2.300L18.400 9 17 7.400l-1.700 2.200L14 8.300l1.500-1.800.6-1.600L18 4l-2.400-.8-2.200 1.200z" /></svg>AL</span>}
    <b>{parts ? parts.slice(1).join(' ') : value}</b>
    {parts && <span className="plate-band" />}</span>;
}

/** The colour of the car as a background, with the logo of its make. */
export function CarPaint({ make, color, className = '', children }: { make: string; color?: string; className?: string; children: ReactNode }) {
  const paint = carColors.find(c => c[0] === color), shape = brandShape(make);
  return <div className={`car-paint ${paint?.[4] ? 'light' : ''} ${className}`} style={paint && { backgroundColor: paint[3] }}>
    {shape ? <svg className="car-logo" viewBox="0 0 24 24" role="img" aria-label={make}><path d={shape} /></svg> : <span className="car-logo name">{make}</span>}
    {children}</div>;
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const chosen = carColors.find(c => c[0] === value);
  return <fieldset className="color-picker"><legend>{sq ? 'Ngjyra' : 'Colour'}: <b>{chosen ? chosen[sq ? 1 : 2] : sq ? 'e pazgjedhur' : 'not chosen'}</b></legend>
    <div>{carColors.map(c => <button type="button" key={c[0]} title={c[sq ? 1 : 2]} aria-label={c[sq ? 1 : 2]} aria-pressed={value === c[0]} style={{ backgroundColor: c[3] }} onClick={() => onChange(c[0])} />)}</div></fieldset>;
}
