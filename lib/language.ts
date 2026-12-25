import { useEffect, useSyncExternalStore } from 'react';
import type { Lang } from './i18n';

// One language setting for the whole app, remembered in this browser.
const KEY = 'karvan-lang';
const listeners = new Set<() => void>();
let current: Lang | null = null;

export function getLang(): Lang {
  if (current) return current;
  if (typeof window === 'undefined') return 'sq';
  try { current = localStorage.getItem(KEY) === 'en' ? 'en' : 'sq'; } catch { current = 'sq'; }
  return current;
}

export function setLang(lang: Lang) {
  current = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* the choice still applies until the page is closed */ }
  listeners.forEach(notify => notify());
}

function subscribe(notify: () => void) {
  const otherTab = (e: StorageEvent) => { if (e.key === KEY) { current = null; notify(); } };
  listeners.add(notify);
  window.addEventListener('storage', otherTab);
  return () => { listeners.delete(notify); window.removeEventListener('storage', otherTab); };
}

export function useLang() {
  const lang = useSyncExternalStore<Lang>(subscribe, getLang, () => 'sq');
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return [lang, setLang] as const;
}

// Chrome has no Albanian (sq) date or number formats and silently shows English ones,
// so Albanian dates are written here. French numbers look the same as Albanian: 123 456,50.
export const numberLocale = (lang: Lang) => (lang === 'sq' ? 'fr-FR' : 'en-GB');

const months = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const days = ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'];
const two = (n: number) => String(n).padStart(2, '0');
type DateStyle = 'short' | 'full' | 'month' | 'time' | 'dateTime';
const english: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: '2-digit', month: '2-digit', year: 'numeric' },
  full: { dateStyle: 'full' },
  month: { month: 'long', year: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit' },
  dateTime: { dateStyle: 'medium', timeStyle: 'short' },
};

export function dateText(date: Date, lang: Lang, style: DateStyle = 'short') {
  if (Number.isNaN(date.getTime())) return '—';
  if (lang === 'en') return new Intl.DateTimeFormat('en-GB', english[style]).format(date);
  const month = months[date.getMonth()], year = date.getFullYear(), time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (style === 'time') return time;
  if (style === 'month') return `${month} ${year}`;
  if (style === 'full') return `${days[date.getDay()]}, ${date.getDate()} ${month} ${year}`;
  if (style === 'dateTime') return `${date.getDate()} ${month} ${year}, ${time}`;
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${year}`;
}

type Pair = [sq: string, en: string];
const from = (pairs: Record<string, Pair>) => (value: string | null | undefined, lang: Lang) =>
  value ? pairs[value]?.[lang === 'sq' ? 0 : 1] ?? value : '';

export const statusText = from({
  draft: ['Skicë', 'Draft'], open: ['Hapur', 'Open'], approved: ['Miratuar', 'Approved'],
  in_progress: ['Në proces', 'In progress'], waiting_parts: ['Në pritje të pjesëve', 'Waiting for parts'],
  completed: ['Përfunduar', 'Completed'], cancelled: ['Anuluar', 'Cancelled'],
});
export const severityText = from({ info: ['E ulët', 'Low'], warning: ['Mesatare', 'Medium'], critical: ['Kritike', 'Critical'] });
export const usageText = from({ CITY: ['Qytet', 'City'], HIGHWAY: ['Autostradë', 'Highway'], 'FULL LOAD': ['Ngarkesë e plotë', 'Full load'] });
export const roleText = from({ owner: ['Pronar', 'Owner'], admin: ['Administrator', 'Administrator'], technician: ['Teknik', 'Technician'], viewer: ['Shikues', 'Viewer'] });

// Messages from the app and from database triggers.
const messages: Pair[] = [
  ['Lidhja me databazën nuk është konfiguruar.', 'Supabase is not configured.'],
  ['Nuk ka lidhje me databazën.', 'Supabase is not connected.'],
  ['Mungon konfigurimi i databazës.', 'Supabase configuration is missing.'],
  ['Hyrja dështoi. Kontrolloni email-in dhe fjalëkalimin.', 'Login failed. Check your email and password.'],
  ['Profili nuk është aktiv.', 'This profile is not active.'],
  ['Kjo kartelë nuk është e disponueshme në pamjen e teknikut.', 'This vehicle record is not available in the technician view.'],
  ['Automjeti nuk u gjet ose nuk keni autorizim për ta parë.', 'Vehicle not found, or you are not allowed to view it.'],
  ['Nuk u identifikua përdoruesi aktiv.', 'The signed-in user could not be identified.'],
  ['Organizata e përdoruesit nuk u gjet.', 'Organization not found.'],
  ['Ndodhi një gabim.', 'Error'],
  ['Kjo targë ose ky VIN ekziston tashmë.', 'This plate or VIN already exists.'],
  ['Automjeti nuk u përditësua.', 'Error updating vehicle.'],
  ['Ky numër patente ekziston tashmë.', 'This license number already exists.'],
  ['Shoferi nuk u ruajt.', 'Error saving driver.'],
  ['Të dhënat nuk u ngarkuan.', 'Data loading failed.'],
  ['Kodi QR nuk u krijua.', 'QR generation failed.'],
  ['Kalendari nuk u ngarkua.', 'Calendar data could not be loaded.'],
  ['Vizita nuk u ruajt.', 'Appointment could not be saved.'],
  ['Konfirmimi dështoi.', 'Confirmation failed.'],
  ['Pa planifikuar', 'Not scheduled'],
  ['Pa caktuar', 'Unassigned'],
  ['Shtoni të paktën një pikë kontrolli para konfirmimit.', 'Add at least one checklist item before confirmation.'],
  ['Plotësoni çdo pikë kontrolli para mbylljes.', 'Answer every checklist point before closing.'],
  ['Caktoni një teknik aktiv.', 'Appoint an active technician.'],
  ['Caktoni një teknik para konfirmimit të urdhrit.', 'Assign a technician before confirming this work order.'],
  ['Regjistri i veprimeve nuk mund të ndryshohet.', 'audit log entries cannot be changed'],
  ['Pika e kontrollit duhet të jetë e kryer ose e pakryer.', 'Checklist completion must be true or false.'],
  ['Tekniku nuk mund të ndryshojë udhëzimet e listës së kontrollit.', 'Checklist instructions cannot be changed by technicians.'],
  ['Pikat e kontrollit nuk mund të ndryshohen.', 'Checklist points cannot be changed.'],
  ['Gjetjet e një inspektimi të mbyllur nuk mund të ndryshohen.', 'closed inspection findings cannot be changed'],
  ['Inspektimi i mbyllur nuk mund të ndryshohet.', 'closed inspections cannot be changed'],
  ['Inspektimi i mbyllur nuk mund të fshihet.', 'closed inspections cannot be deleted'],
  ['Plotësoni të gjitha pikat e kontrollit para dërgimit të punës.', 'Complete every checklist item before submitting the work.'],
  ['Pikat e përfunduara nuk mund të çaktivizohen.', 'Completed checklist items cannot be unchecked.'],
  ['Çdo pikë kontrolli duhet të ketë tekst.', 'Every checklist item must contain text.'],
  ['Vetëm administratori mund ta ndryshojë caktimin.', 'Only the admin can change the appointment.'],
  ['Vetëm administratori mund ta regjistrojë konfirmimin e klientit.', 'Only the admin can record client confirmation.'],
  ['Udhëzimet e procedurës janë të detyrueshme para konfirmimit.', 'Procedure instructions are required before confirmation.'],
  ['Ruani shpenzimet dhe konfirmimin e klientit para miratimit.', 'Save the costs and the client confirmation before approval.'],
  ['Tekniku nuk mund të shtojë ose të heqë pika kontrolli.', 'Technicians cannot add or remove checklist items.'],
  ['Tekniku nuk mund të ndryshojë caktimin, udhëzimet, orarin ose kostot.', 'Technicians cannot change assignment, instructions, schedule or costs.'],
  ['Tekniku mund të nisë ose të përditësojë vetëm punët e caktuara.', 'Technicians may only start or update assigned work.'],
  ['Tekniku i caktuar duhet të jetë aktiv dhe pjesë e kësaj organizate.', 'The assigned technician must be active and belong to this organization.'],
  ['Lista e kontrollit nuk është e vlefshme.', 'The work order checklist must be a JSON array.'],
  ['Ky urdhër pune është dërguar tashmë për shqyrtim.', 'This work order has already been submitted for manager review.'],
  ['Puna duhet të jetë në proces para dërgimit.', 'Work must be in progress before submission.'],
];

// Built-in content that the app or the database stores in Albanian.
const content: Pair[] = [
  ['Kontrolli standard i furgonit', 'Standard van inspection'],
  ['Frenat', 'Brakes'], ['Gomat dhe rrotat', 'Tyres and wheels'], ['Timoni dhe suspensioni', 'Steering and suspension'],
  ['Motori dhe lëngjet', 'Engine and fluids'], ['Dritat dhe elektrika', 'Lights and electrics'], ['Karroceria dhe siguria', 'Body and safety'],
  ['Ferodot dhe disqet para', 'Front pads and discs'], ['Ferodot dhe disqet ose tamburët pas', 'Rear pads and discs or drums'],
  ['Vaji i frenave dhe tubat', 'Brake fluid and lines'], ['Freni i dorës', 'Handbrake'],
  ['Gjendja dhe thellësia e gomave', 'Tyre condition and tread depth'], ['Presioni, përfshirë gomën rezervë', 'Pressure, including the spare tyre'],
  ['Lojëra në timon dhe testina', 'Play in steering and ball joints'], ['Amortizatorët dhe sustat', 'Shock absorbers and springs'],
  ['Niveli i vajit dhe rrjedhje', 'Oil level and leaks'], ['Antifrizi dhe sistemi i ftohjes', 'Coolant and cooling system'],
  ['Rripat dhe tubat', 'Belts and hoses'], ['Marmita dhe shkarkimi', 'Silencer and exhaust'],
  ['Dritat dhe sinjalet', 'Lights and indicators'], ['Bateria dhe karikimi', 'Battery and charging'],
  ['Llambat paralajmëruese në panel', 'Dashboard warning lights'], ['Xhamat, pasqyrat dhe fshirëset', 'Windows, mirrors and wipers'],
  ['Dyert, rripat e sigurimit dhe ndenjëset', 'Doors, seat belts and seats'],
  ['Trekëndëshi, fikësja dhe kutia e ndihmës së parë', 'Warning triangle, fire extinguisher and first-aid kit'],
  ['Riparime nga inspektimi', 'Repairs from inspection'],
  ['Urdher i krijuar automatikisht. Administratori duhet te kontrolloje gjetjet, pjeset dhe proceduren para miratimit.', 'Order created automatically. The administrator must check the findings, parts and procedure before approval.'],
  ['Vizitë për diagnozë dhe vlerësim', 'Diagnostic assessment visit'], ['Vizitë për ndërhyrje dhe punime', 'Repair and workshop visit'],
  ['Verifiko diagnozën dhe autorizimin', 'Verify the diagnosis and authorization'], ['Kontrollo pjesët dhe materialet', 'Check parts and materials'],
  ['Kryej ndërhyrjen sipas procedurës', 'Carry out the repair according to the procedure'], ['Kryej testimin pas ndërhyrjes', 'Test after the repair'],
  ['Dokumento rezultatet dhe materialet', 'Document the results and materials'], ['Konfirmo ankesën dhe simptomat', 'Confirm the complaint and symptoms'],
  ['Kryej kontrollin vizual', 'Carry out a visual inspection'], ['Kryej diagnostikimin elektronik', 'Run electronic diagnostics'],
  ['Regjistro kodet dhe matjet', 'Record codes and measurements'], ['Dokumento gjetjet dhe rekomandimet', 'Document findings and recommendations'],
];

const known = new Map<string, Pair>();
[...content, ...messages].forEach(pair => pair.forEach(text => known.set(text, pair)));

// Lines that the database builds from inspection findings.
const generated = /^(DTC |Kontrollo DTC |Kontrollo pjesen |Pjese e rekomanduar: )|\[(info|warning|critical)\]$/;
const labels: [string, string, string][] = [
  ['Pjese e rekomanduar: ', 'Pjesë e rekomanduar: ', 'Recommended part: '], ['Kontrollo pjesen ', 'Kontrollo pjesën ', 'Check part '],
  ['Kontrollo DTC ', 'Kontrollo DTC ', 'Check DTC '], [' | Sasia: ', ' | Sasia: ', ' | Quantity: '], [' | Arsyeja: ', ' | Arsyeja: ', ' | Reason: '],
];
const longestFirst = [...content].sort((a, b) => b[0].length - a[0].length);

function generatedLine(line: string, lang: Lang) {
  let out = line.replace(/\[(info|warning|critical)\]$/, (_, s: string) => `[${severityText(s, lang)}]`);
  labels.forEach(([stored, sq, en]) => { out = out.replace(stored, lang === 'sq' ? sq : en); });
  if (lang === 'sq') out = out.replace(/(Sasia: [\d.]+) piece\b/, '$1 copë');
  if (lang === 'en') longestFirst.forEach(([sq, en]) => { out = out.replace(sq, en); });
  return out;
}

/** Translates built-in text. Text written by users is returned unchanged. */
export function say(text: string | null | undefined, lang: Lang): string {
  if (!text) return '';
  return text.split('\n').map(line => {
    const pair = known.get(line.trim());
    if (pair) return pair[lang === 'sq' ? 0 : 1];
    return generated.test(line) ? generatedLine(line, lang) : line;
  }).join('\n');
}

const technical: [RegExp, string][] = [
  [/failed to fetch|networkerror|load failed/i, 'Nuk ka lidhje me serverin. Kontrolloni internetin.'],
  [/row-level security|permission denied|unauthorized/i, 'Nuk keni leje për këtë veprim.'],
  [/duplicate key/i, 'Ky regjistrim ekziston tashmë.'],
  [/violates foreign key/i, 'Ky regjistrim është i lidhur me të dhëna të tjera.'],
  [/violates not-null/i, 'Plotësoni të gjitha fushat e detyrueshme.'],
  [/violates check|invalid input|out of range/i, 'Një nga vlerat nuk është e vlefshme.'],
  [/jwt|session (missing|expired|not found)|refresh token/i, 'Sesioni ka përfunduar. Hyni përsëri.'],
  [/maximum allowed size/i, 'Skedari është shumë i madh.'],
  [/mime type|invalid pdf/i, 'Lloji i skedarit nuk pranohet. Zgjidhni një PDF.'],
  [/multiple \(or no\) rows|cannot coerce/i, 'Regjistrimi nuk u gjet.'],
  [/more than one relationship|does not exist|schema cache/i, 'Gabim në databazë. Njoftoni administratorin.'],
];

/** Same as say(), and also explains common technical errors in Albanian. */
export function sayError(text: string | null | undefined, lang: Lang): string {
  const out = say(text, lang);
  if (lang === 'en' || !text || out !== text) return out;
  return technical.find(([pattern]) => pattern.test(text))?.[1] ?? out;
}
