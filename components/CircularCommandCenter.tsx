'use client';

import { useState } from 'react';

import {
  Truck, CalendarDays, ClipboardCheck, Wrench,
  FileText, Users, ChartNoAxesCombined, Plus,
  Activity, ArrowUpRight, Gauge, ShieldAlert, X, ChevronRight
} from 'lucide-react';

type Zone = {
  id: string;
  label: string;
  subtitle: string;
  section: string;
  icon: typeof Truck;
  detail: string;
  position: string;
};

const operations: Zone[] = [
  { id: 'fleet', label: 'FLOTA', subtitle: 'Automjetet', section: 'vehicles', icon: Truck, detail: 'Kartelat teknike, statuset, dokumentet dhe historiku i flotës.', position: 'top' },
  { id: 'visits', label: 'VIZITAT', subtitle: 'Kalendari i servisit', section: 'maintenance', icon: CalendarDays, detail: 'Rezervimet, pranimi i automjeteve dhe vizitat e planifikuara.', position: 'right' },
  { id: 'inspection', label: 'INSPEKTIMI', subtitle: 'Kontrollet teknike', section: 'inspections', icon: ClipboardCheck, detail: 'Inspektimet, defektet dhe raportet e kontrollit teknik.', position: 'bottom' },
  { id: 'workshop', label: 'PUNISHTJA', subtitle: 'Urdhrat e punës', section: 'workOrders', icon: Wrench, detail: 'Ndërhyrjet, riparimet dhe puna e caktuar për teknikët.', position: 'left' }
];

const intelligence: Zone[] = [
  { id: 'reports', label: 'RAPORTET', subtitle: 'Dokumentimi', section: 'reports', icon: FileText, detail: 'Raportet e drejtuesve, klientëve dhe historiku i dokumentuar.', position: 'top' },
  { id: 'people', label: 'PERSONELI', subtitle: 'Klientë dhe staf', section: 'customers', icon: Users, detail: 'Klientët, drejtuesit, teknikët dhe përgjegjësit e flotës.', position: 'right' },
  { id: 'analytics', label: 'ANALITIKA', subtitle: 'Performanca', section: 'reports', icon: ChartNoAxesCombined, detail: 'Treguesit operacionalë dhe performanca e flotës.', position: 'left' }
];

function OrbitRing({
  title, subtitle, zones, total, primary, secondary, lang, onNavigate, variant
}: {
  title: string;
  subtitle: string;
  zones: Zone[];
  total: number;
  primary: number;
  secondary: number;
  lang: 'sq' | 'en';
  onNavigate: (section: string) => void;
  variant: 'operations' | 'intelligence';
}) {
  const sq = lang === 'sq';
  const [selectedZone, setSelectedZone] = useState<Zone | null>(null);
  const [coreExpanded, setCoreExpanded] = useState(false);

  return (
    <section className={`orbit-system orbit-${variant}`}>
      <div className="orbit-heading">
        <span className="orbit-heading-line" />
        <div>
          <span className="orbit-overline">{sq ? 'SISTEMI' : 'SYSTEM'}</span>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <span className="orbit-heading-line" />
      </div>

      <div className="orbit-stage">
        <div className="orbit-path orbit-path-outer" />
        <div className="orbit-path orbit-path-inner" />
        <div className="orbit-path orbit-path-dash" />

        <div className={`orbit-core ${coreExpanded ? 'is-expanded' : 'is-compact'}`}>
          <button
            type="button"
            className="orbit-core-toggle"
            onClick={() => setCoreExpanded(value => !value)}
            aria-expanded={coreExpanded}
            aria-label={coreExpanded ? 'Collapse command center' : 'Expand command center'}
          >
            <div className="orbit-core-glow" />
            <div className="orbit-core-mark">K</div>
            <span className="orbit-core-name">KARVAN</span>
            <span className="orbit-core-caption">
              {variant === 'operations'
                ? (sq ? 'KONTROLLI I FLOTËS' : 'FLEET CONTROL')
                : (sq ? 'INTELIGJENCA OPERACIONALE' : 'OPERATIONAL INTELLIGENCE')}
            </span>
            <div className="orbit-core-divider" />
            <div className="orbit-core-metrics">
              <div>
                <b>{String(total).padStart(2, '0')}</b>
                <small>{variant === 'operations' ? (sq ? 'AUTOMJETE' : 'VEHICLES') : (sq ? 'URDHRA' : 'ORDERS')}</small>
              </div>
              <div>
                <b>{String(primary).padStart(2, '0')}</b>
                <small>{variant === 'operations' ? (sq ? 'AKTIVE' : 'ACTIVE') : (sq ? 'OPERACIONALE' : 'OPERATIONAL')}</small>
              </div>
            </div>
            <div className="orbit-core-status"><i /> {sq ? 'SISTEMI AKTIV' : 'SYSTEM ONLINE'}</div>
            <span className="orbit-core-hint">
              {coreExpanded ? (sq ? 'KLIK PËR MBYLLJE' : 'CLICK TO COLLAPSE') : (sq ? 'KLIK PËR HAPJE' : 'CLICK TO EXPAND')}
            </span>
          </button>

          {coreExpanded && (
            <div className="orbit-core-quick">
              {variant === 'operations' ? (
                <>
                  <button type="button" onClick={() => onNavigate('vehicles')}>
                    <Truck size={15} /><span>{sq ? 'FLOTA' : 'FLEET'}</span>
                  </button>
                  <button type="button" onClick={() => onNavigate('maintenance')}>
                    <CalendarDays size={15} /><span>{sq ? 'SERVISI' : 'SERVICE'}</span>
                  </button>
                  <button type="button" onClick={() => onNavigate('workOrders')}>
                    <Wrench size={15} /><span>{sq ? 'PUNISHTJA' : 'WORKSHOP'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => onNavigate('reports')}>
                    <FileText size={15} /><span>{sq ? 'RAPORTET' : 'REPORTS'}</span>
                  </button>
                  <button type="button" onClick={() => onNavigate('drivers')}>
                    <Users size={15} /><span>{sq ? 'DREJTUESIT' : 'DRIVERS'}</span>
                  </button>
                  <button type="button" onClick={() => onNavigate('diagnostics')}>
                    <ShieldAlert size={15} /><span>{sq ? 'DIAGNOSTIKA' : 'DIAGNOSTICS'}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {zones.map(zone => {
          const Icon = zone.icon;
          return (
            <button
              type="button"
              key={zone.id}
              className={`orbit-node node-${zone.position}`}
              onClick={() => setSelectedZone(zone)}
              title={zone.detail}
            >
              <span className="orbit-node-icon"><Icon size={20} /></span>
              <span className="orbit-node-label">{zone.label}</span>
              <span className="orbit-node-subtitle">{zone.subtitle}</span>
              <span className="orbit-node-detail">{zone.detail}</span>
              <span className="orbit-node-arrow"><ArrowUpRight size={14} /></span>
            </button>
          );
        })}

        <div className="orbit-signal signal-one" />
        <div className="orbit-signal signal-two" />
        <div className="orbit-signal signal-three" />

        {selectedZone && (
          <button
            type="button"
            className="orbit-detail-backdrop"
            aria-label="Close module details"
            onClick={() => setSelectedZone(null)}
          />
        )}        {selectedZone && (
          <div className="orbit-detail-panel" role="dialog" aria-modal="true">
            <button
              type="button"
              className="orbit-detail-close"
              onClick={() => setSelectedZone(null)}
              aria-label="Close"
            >
              <X size={20} />
            </button>
            <span className="orbit-detail-eyebrow">
              {variant === 'operations' ? 'OPERATIONS SYSTEM' : 'INTELLIGENCE SYSTEM'}
            </span>
            <h3>{selectedZone.label}</h3>
            <p className="orbit-detail-subtitle">{selectedZone.subtitle}</p>
            <p className="orbit-detail-description">{selectedZone.detail}</p>
            <div className="orbit-detail-stats">
              <div><b>{String(total).padStart(2, '0')}</b><span>{sq ? 'TOTAL' : 'TOTAL'}</span></div>
              <div><b>{String(primary).padStart(2, '0')}</b><span>{sq ? 'AKTIVE' : 'ACTIVE'}</span></div>
              <div><b>{String(secondary).padStart(2, '0')}</b><span>{sq ? 'NË VËMENDJE' : 'DUE'}</span></div>
            </div>
            <button
              type="button"
              className="orbit-detail-open"
              onClick={() => {
                onNavigate(selectedZone.section);
                setSelectedZone(null);
              }}
            >
              {sq ? 'HAP MODULIN' : 'OPEN MODULE'}
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>

      <div className="orbit-footline">
        <span><Activity size={13} /> {sq ? 'RRJEDHA OPERACIONALE' : 'OPERATIONAL NETWORK'}</span>
        <span>{sq ? 'NË KOHË REALE' : 'REAL TIME'}</span>
      </div>
    </section>
  );
}

export default function CircularCommandCenter({
  lang, total, operational, due, orders, attention,
  onNavigate, onAddVehicle, onClassicView
}: {
  lang: 'sq' | 'en';
  total: number;
  operational: number;
  due: number;
  orders: number;
  attention: number;
  onNavigate: (section: string) => void;
  onAddVehicle: () => void;
  onClassicView: () => void;
}) {
  const sq = lang === 'sq';

  return (
    <main className="dual-orbit-stage">
      <div className="space-nebula nebula-one" />
      <div className="space-nebula nebula-two" />
      <div className="space-stars stars-one" />
      <div className="space-stars stars-two" />
      <div className="space-stars stars-three" />

      <header className="dual-orbit-header">
        <div className="dual-brand">
          <div className="dual-brand-mark">K</div>
          <div><b>KARVAN</b><span>FLEET CONTROL / 01</span></div>
        </div>
        <div className="dual-header-status"><i /> {sq ? 'QENDRA E KONTROLLIT' : 'COMMAND ENVIRONMENT'}</div>
        <div className="dual-header-date">{sq ? 'SISTEM I INTEGRUAR' : 'INTEGRATED SYSTEM'}</div>
      </header>

      <div className="dual-orbit-title">
        <span>{sq ? 'UNIVERSI OPERACIONAL' : 'OPERATIONAL UNIVERSE'}</span>
        <h1>{sq ? 'Kontroll nga një qendër.' : 'One center. Total control.'}</h1>
        <p>{sq ? 'Dy sisteme. Një flotë. Një pamje e plotë.' : 'Two systems. One fleet. Complete visibility.'}</p>
      </div>

      <div className="dual-orbit-grid">
        <OrbitRing
          title={sq ? 'OPERACIONET' : 'OPERATIONS'}
          subtitle={sq ? 'Menaxhimi i përditshëm i flotës' : 'Daily fleet operations'}
          zones={operations}
          total={total}
          primary={operational}
          secondary={due}
          lang={lang}
          onNavigate={onNavigate}
          variant="operations"
        />
        <div className="orbit-bridge">
          <div className="bridge-line" />
          <div className="bridge-core"><span>K</span></div>
          <div className="bridge-line" />
          <small>{sq ? 'KONTROLL' : 'CONTROL'}</small>
        </div>
        <OrbitRing
          title={sq ? 'INTELIGJENCA' : 'INTELLIGENCE'}
          subtitle={sq ? 'Të dhëna dhe performancë' : 'Data and performance'}
          zones={intelligence}
          total={orders}
          primary={attention}
          secondary={due}
          lang={lang}
          onNavigate={onNavigate}
          variant="intelligence"
        />
      </div>

      <footer className="dual-orbit-footer">
        <div className="dual-footer-metrics">
          <span><Gauge size={14} /> {sq ? 'SERVISE' : 'SERVICE'} <b>{String(due).padStart(2, '0')}</b></span>
          <span><Wrench size={14} /> {sq ? 'URDHRA PUNE' : 'WORK ORDERS'} <b>{String(orders).padStart(2, '0')}</b></span>
          <span><ShieldAlert size={14} /> {sq ? 'VËMENDJE' : 'ATTENTION'} <b className="orbit-danger">{String(attention).padStart(2, '0')}</b></span>
        </div>
        <div className="dual-footer-actions">
          <button type="button" className="orbit-add-button" onClick={onAddVehicle}><Plus size={15} /> {sq ? 'AUTOMJET I RI' : 'ADD VEHICLE'}</button>
          <button type="button" className="orbit-classic-button" onClick={onClassicView}>{sq ? 'PAMJA KLASIKE' : 'CLASSIC VIEW'} <ArrowUpRight size={13} /></button>
        </div>
        <span className="dual-footer-version">KARVAN SYSTEMS · 2026</span>
      </footer>
    </main>
  );
}








