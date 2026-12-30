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
// What a car is waiting for, and who acts next.
export const stageText = from({
  inspection: ['Në inspektim', 'In inspection'], quote: ['Në pritje të ofertës', 'Waiting for quote'],
  client: ['Në pritje të klientit', 'Waiting for client'], payment: ['Në pritje të pagesës', 'Waiting for payment'], declined: ['Oferta u refuzua', 'Quote declined'],
  repair: ['Në riparim', 'In repair'], parts: ['Në pritje të pjesëve', 'Waiting for parts'],
  visit: ['Vizita e dytë', 'Second visit'],
  final_check: ['Kontrolli përfundimtar', 'Final check'], ready: ['Gati për dorëzim', 'Ready for pickup'],
  unrepaired: ['Riparimi nuk u krye', 'Repair not done'], codes: ['Kode të mbetura', 'Codes remaining'],
  operational: ['Në punë', 'Operational'],
});
export const stageNext = from({
  inspection: ['Tekniku duhet të plotësojë inspektimin.', 'The technician needs to complete the inspection.'],
  quote: ['Administratori duhet të vendosë çmimet dhe të dërgojë ofertën.', 'The admin needs to enter prices and send the quote.'],
  client: ['Klienti duhet të përgjigjet.', 'The client needs to answer.'],
  payment: ['Administratori duhet të regjistrojë pagesën ose ta lejojë punën pa pagesë.', 'The admin needs to record the payment, or let the work go ahead unpaid.'],
  declined: ['Administratori duhet të dërgojë një ofertë të re ose të anulojë urdhrin.', 'The admin needs to send a new quote or cancel the order.'],
  repair: ['Puna është te tekniku.', 'The job is with the technician.'], parts: ['Puna vazhdon kur të vijnë pjesët.', 'Work continues when the parts arrive.'],
  visit: ['Pjesët mbërritën. Automjeti kthehet për vizitën e dytë.', 'The parts are here. The vehicle returns for the second visit.'],
  final_check: ['Administratori duhet ta kontrollojë dhe ta mbyllë punën.', 'The admin needs to check and close the job.'],
  ready: ['Tekniku ia dorëzon automjetin klientit dhe e konfirmon.', 'The technician hands the vehicle over to the client and confirms it.'],
  unrepaired: ['Automjeti ka defekte të pariparuara. Administratori duhet të vendosë.', 'The vehicle has unrepaired defects. The admin needs to decide.'],
  codes: ['Këto kode mbetën pas riparimit. Administratori duhet të vendosë.', 'These codes remained after the repair. The admin needs to decide.'],
  operational: ['Nuk ka asgjë në pritje.', 'Nothing is waiting.'],
});
export const severityText = from({ info: ['E ulët', 'Low'], warning: ['Mesatare', 'Medium'], critical: ['Kritike', 'Critical'] });
export const usageText = from({ CITY: ['Qytet', 'City'], HIGHWAY: ['Autostradë', 'Highway'], 'FULL LOAD': ['Ngarkesë e plotë', 'Full load'] });
export const fuels = ['diesel', 'petrol', 'hybrid', 'electric', 'lpg'] as const;
export const fuelText = from({ diesel: ['Naftë', 'Diesel'], petrol: ['Benzinë', 'Petrol'], hybrid: ['Hibrid', 'Hybrid'], electric: ['Elektrik', 'Electric'], lpg: ['Gaz', 'LPG'] });
export const levelText = from({ normal: ['Normale', 'Normal'], hard: ['E shpeshtë', 'Frequent'], severe: ['Shumë e shpeshtë', 'Very frequent'], custom: ['Vlera ime', 'My own value'] });
export const conditions = ['short_trips', 'dust', 'idling'] as const;
export const conditionText = from({ short_trips: ['Rrugë të shkurtra, nën 10 km', 'Short trips, under 10 km'], dust: ['Rrugë të pashtruara ose me pluhur', 'Unpaved or dusty roads'], idling: ['Motori punon gjatë në vend, ose tërheq rimorkio', 'Long idling, or towing a trailer'] });
export const priorityText = from({ urgent: ['Urgjente', 'Urgent'], normal: ['Normale', 'Normal'], later: ['Mund të presë', 'Can wait'] });
export const visitText = from({ unconfirmed: ['Pret konfirmimin tuaj', 'Waiting for your confirmation'], proposed: ['Pret konfirmimin e klientit', 'Waiting for the client to confirm'], confirmed: ['E konfirmuar nga klienti', 'Confirmed by the client'], change: ['Klienti kërkoi kohë tjetër', 'The client asked for another time'] });
export const roleText = from({ owner: ['Pronar', 'Owner'], admin: ['Administrator', 'Administrator'], technician: ['Teknik', 'Technician'], viewer: ['Shikues', 'Viewer'], client: ['Klient', 'Client'] });

// Messages from the app and from database triggers.
const messages: Pair[] = [
  ['Lidhja me databazën nuk është konfiguruar.', 'Supabase is not configured.'],
  ['Nuk ka lidhje me databazën.', 'Supabase is not connected.'],
  ['Mungon konfigurimi i databazës.', 'Supabase configuration is missing.'],
  ['Hyrja dështoi. Kontrolloni email-in dhe fjalëkalimin.', 'Login failed. Check your email and password.'],
  ['Profili nuk është aktiv.', 'This profile is not active.'],
  ['Përdorni të paktën 8 shenja.', 'Use at least 8 characters.'],
  ['Fjalëkalimet nuk janë të njëjta.', 'The passwords are not the same.'],
  ['Fjalëkalimi i ri duhet të jetë i ndryshëm nga i vjetri.', 'New password should be different from the old password.'],
  ['Konfirmoni më parë email-in: hapni lidhjen që ju dërguam.', 'Confirm your email first: open the link we sent you.'],
  ['Ky email ka tashmë një llogari. Shkruani fjalëkalimin e saj, ose vendosni një të ri te faqja e hyrjes.', 'This email already has an account. Enter its password, or set a new one on the sign-in page.'],
  ['Shkruani emrin.', 'Enter the name.'],
  ['Ekziston tashmë një klient me këtë emër.', 'A customer with this name already exists.'],
  ['Shkruani çfarë u tha.', 'Write what was said.'],
  ['Java ka më së shumti 7 ditë.', 'A week has at most 7 days.'],
  ['Shkruani një kilometrazh të mëparshëm, të paktën 14 ditë të vjetër dhe nën kilometrazhin aktual.', 'Enter an earlier reading, at least 14 days old and below the current mileage.'],
  ['Kontrolloni kilometrat: rezultati duhet të jetë nga 1 deri në 40 000 km në muaj.', 'Check the km: the result must be between 1 and 40,000 km per month.'],
  ['Zgjidhni si përdoret automjeti.', 'Choose how the vehicle is used.'],
  ['Klienti ende nuk e ka pranuar këtë çmim.', 'The client has not accepted this price yet.'],
  ['Ky urdhër nuk është më i hapur. Rifreskoni listën.', 'This order is no longer open. Refresh the list.'],
  ['Shkruani një adresë të saktë email-i.', 'Enter a valid email address.'],
  ['Zgjidhni një rol.', 'Choose a role.'],
  ['Ky person ka tashmë një llogari këtu.', 'This person already has an account here.'],
  ['Kjo ftesë është përdorur.', 'This invitation has already been used.'],
  ['Kjo ftesë ka skaduar.', 'This invitation has expired.'],
  ['Kjo ftesë është për një adresë tjetër email-i.', 'This invitation is for another email address.'],
  ['Kjo llogari i përket tashmë një organizate.', 'This account already belongs to an organization.'],
  ['Personi nuk u gjet.', 'Person not found.'],
  ['Zgjidhni 1, 2 ose 3 muaj.', 'Choose 1, 2 or 3 months.'],
  ['Nuk mund ta ndryshoni vetë rolin ose qasjen tuaj.', 'You cannot change your own role or access.'],
  ['Pronari nuk mund të ndryshohet këtu.', 'The owner cannot be changed here.'],
  ['Ky teknik ka punë të hapura. Caktojani më parë dikujt tjetër.', 'This technician has open jobs. Give them to someone else first.'],
  ['Kjo kartelë nuk është e disponueshme në pamjen e teknikut.', 'This vehicle record is not available in the technician view.'],
  ['Automjeti nuk u gjet ose nuk keni autorizim për ta parë.', 'Vehicle not found, or you are not allowed to view it.'],
  ['Nuk u identifikua përdoruesi aktiv.', 'The signed-in user could not be identified.'],
  ['Organizata e përdoruesit nuk u gjet.', 'Organization not found.'],
  ['Ndodhi një gabim.', 'Error'],
  ['Kjo targë ose ky VIN ekziston tashmë.', 'This plate or VIN already exists.'],
  ['Automjeti nuk u përditësua.', 'Error updating vehicle.'],
  ['Disa klientë kanë këtë emër. Jepini më parë secilit një emër të ndryshëm te Klientët.', 'Several customers have this name. Give each one a different name under Customers first.'],
  ['Ky numër patente ekziston tashmë.', 'This license number already exists.'],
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
  ['Vetëm administratori mund t’i ndryshojë udhëzimet.', 'Only the admin can change the instructions.'],
  ['Oferta nuk mund të ndryshohet më.', 'The quote can no longer be changed.'],
  ['Vetëm administratori mund ta dërgojë ofertën.', 'Only the admin can send a quote.'],
  ['Ky urdhër nuk është në pritje të ofertës.', 'This order is not waiting for a quote.'],
  ['Vendosni çmimet para dërgimit të ofertës.', 'Enter the prices before sending the quote.'],
  ['Kjo lidhje nuk është e vlefshme.', 'This link is not valid.'],
  ['Kësaj oferte i është dhënë përgjigje ose është zëvendësuar.', 'This quote has already been answered or replaced.'],
  ['Kjo ofertë ka skaduar.', 'This quote has expired.'],
  ['Klienti e pranoi këtë ofertë. Shtojeni punën e re si shtesë.', 'The client accepted this quote. Add the extra work as an addition.'],
  ['Shtesa është e mundur vetëm kur klienti e ka pranuar ofertën dhe puna është e hapur.', 'An addition is only possible while the client has accepted the quote and the job is open.'],
  ['Kontrolloni sasitë dhe çmimet.', 'Check the quantities and prices.'],
  ['Kësaj shtese i është dhënë përgjigje tashmë.', 'This addition has already been answered.'],
  ['Klienti ende nuk i është përgjigjur shtesës. Prisni përgjigjen ose tërhiqeni.', 'The client has not answered the addition yet. Wait for the answer or withdraw it.'],
  ['Oferta ka ndryshuar. Shiheni përsëri para se të përgjigjeni.', 'The quote has changed. Check it again before you answer.'],
  ['Zgjidhni klientin.', 'Choose the customer.'],
  ['Zgjidhni të paktën një automjet.', 'Choose at least one vehicle.'],
  ['Një automjet nuk i përket këtij klienti. Hapeni ofertën përsëri.', 'A vehicle does not belong to this customer. Open the quote again.'],
  ['Një automjet i zgjedhur ka tashmë një vizitë të hapur ose një inspektim të nisur.', 'A chosen vehicle already has an open visit or a started inspection.'],
  ['Kontrolloni tarifat.', 'Check the fees.'],
  ['Vendosni tarifën e vizitës ose të diagnostikimit.', 'Enter the visit fee or the diagnosis fee.'],
  ['Zgjidhni një teknik aktiv.', 'Choose an active technician.'],
  ['Klienti ende nuk e ka pranuar vizitën.', 'The client has not accepted the visit yet.'],
  ['Kjo vizitë nuk mund të ndryshohet më.', 'This visit can no longer be changed.'],
  ['Shkruani emrin tuaj.', 'Enter your name.'],
  ['Shkruani kilometrazhin para dërgimit të punës.', 'Enter the mileage before submitting the work.'],
  ['Shtoni të paktën një foto para dërgimit të punës.', 'Add at least one photo before submitting the work.'],
  ['Ngarkoni raportin e ri DTC para dërgimit të punës.', 'Upload the new DTC report before submitting the work.'],
  ['Vetëm administratori mund ta bëjë këtë.', 'Only the admin can do this.'],
  ['Vetëm administratori ose tekniku i caktuar mund ta bëjë këtë.', 'Only the admin or the assigned technician can do this.'],
  ['Përshkruani çdo problem të listës para dërgimit.', 'Describe every problem in the checklist before submitting the work.'],
  ['Shkruani emrin e pjesës.', 'Enter the name of the part.'],
  ['Shkruani emrin ose numrin e pjesës.', 'Enter the name or number of the part.'],
  ['Kjo punë nuk ju është caktuar juve.', 'This job is not assigned to you.'],
  ['Pjesa nuk u gjet.', 'Part not found.'],
  ['Zgjidhni përparësinë.', 'Choose a priority.'],
  ['Servisi i planifikuar duhet konfirmuar më parë, edhe nga klienti.', 'Confirm the planned service with the client first.'],
  ['Ky servis i planifikuar ka ndryshuar. Rifreskoni listën.', 'This planned service has changed. Refresh the list.'],
  ['Konfirmoni më parë pjesët e kërkuara, te Pjesët → Kërkesat.', 'Confirm the requested parts first.'],
  ['Tekniku ka kërkuar një pjesë për të cilën nuk është vendosur ende. Konfirmojeni ose hiqeni më parë.', 'The technician asked for a part that is not decided yet. Confirm it or remove it first.'],
  ['Kjo punë nuk mund të fillojë ende: pjesët e saj nuk janë në magazinë.', 'This job cannot start yet: its parts are not in storage.'],
  ['Vizita nuk është paguar ende.', 'The visit is not paid yet.'],
  ['Klienti nuk e ka paguar ende këtë riparim. Regjistroni pagesën ose lejojeni pa pagesë.', 'The client has not paid this repair yet. Record the payment or let it go ahead.'],
  ['Klienti pranoi punë shtesë që nuk është paguar ende. Regjistroni pagesën ose lejojeni pa pagesë.', 'The client accepted extra work that is not paid yet. Record the payment or let it go ahead.'],
  ['Kjo shumë nuk u gjet. Rifreskoni listën.', 'This amount was not found. Refresh the list.'],
  ['Shkruani një shumë të vlefshme.', 'Enter a valid amount.'],
  ['Shuma është më e madhe se ajo që mbetet për t’u paguar.', 'The amount is more than what is owed.'],
  ['Data e pagesës nuk mund të jetë në të ardhmen.', 'The payment date cannot be in the future.'],
  ['Zgjidhni si u pagua.', 'Choose how it was paid.'],
  ['Ky email i përket një llogarie të personelit.', 'This email belongs to a staff account.'],
  ['Ky email i përket një llogarie klienti.', 'This email belongs to a client account.'],
  ['Shkruani çmimin e pjesës.', 'Enter the price of the part.'],
  ['Kjo kërkesë ka ndryshuar. Rifreskoni listën.', 'This request has changed. Refresh the list.'],
  ['Ky numër i përket një pjese tjetër.', 'This number already belongs to another part.'],
  ['Kjo pjesë është ende në magazinë, e rezervuar ose e porositur.', 'This part is still in stock, reserved or on order.'],
  ['Shkruani një sasi të vlefshme.', 'Enter a valid quantity.'],
  ['Shkruani furnitorin.', 'Enter the supplier.'],
  ['Zgjidhni të paktën një pjesë.', 'Choose at least one part.'],
  ['Kjo porosi është mbyllur tashmë.', 'This order is already closed.'],
  ['Janë më shumë pjesë se sa u porositën.', 'More parts than were ordered.'],
  ['Kjo pjesë është marrë tashmë nga magazina.', 'This part has already been taken from stock.'],
  ['Kjo punë është mbyllur.', 'This job is closed.'],
  ['Skanoni më parë kodin në automjet.', 'Scan the code on the vehicle first.'],
  ['Ky inspektim nuk ju është caktuar juve.', 'This inspection is not assigned to you.'],
  ['Ky kod i përket një automjeti tjetër.', 'This code belongs to another vehicle.'],
  ['Ky nuk është kod automjeti i KARVAN.', 'This is not a KARVAN vehicle code.'],
  ['Automjeti nuk u gjet.', 'Vehicle not found.'],
  ['Përshkruani problemin.', 'Describe the problem.'],
  ['Tregoni nëse automjeti është i sigurt për udhëtim.', 'Say whether the vehicle is safe to drive.'],
  ['Shkruani një kilometrazh të vlefshëm.', 'Enter a valid mileage.'],
  ['Ka shumë raporte për këtë automjet. Provoni më vonë ose telefononi servisin.', 'Too many reports for this vehicle. Try again later or call the workshop.'],
  ['Ky raport po trajtohet tashmë.', 'This report is already being handled.'],
  ['Nuk ka listë kontrolli aktive.', 'There is no active checklist.'],
  ['Zgjidhni karburantin.', 'Choose the fuel.'],
  ['Caktoni më parë intervalet e planit.', 'Set the intervals of the plan first.'],
  ['Vendosni më parë çmimet e planit.', 'Enter the prices of the plan first.'],
  ['Shkruani emrin e çdo shërbimi.', 'Enter the name of every service.'],
  ['Vendosni një interval në km ose muaj për çdo shërbim.', 'Enter an interval in km or months for every service.'],
  ['Kontrolloni intervalet dhe çmimet.', 'Check the intervals and prices.'],
  ['Servisi i fundit nuk mund të jetë pas datës së sotme ose mbi kilometrazhin aktual.', 'The last service cannot be after today or above the current mileage.'],
  ['Ky plan u ndryshua ndërkohë. Hapeni përsëri.', 'This plan was changed. Open it again.'],
  ['Takimi i kësaj pune nuk mund të ndryshohet më.', 'The appointment of this job can no longer be changed.'],
  ['Tani nuk ka asgjë për të miratuar.', 'There is nothing to approve now.'],
  ['Shkruani cila ditë dhe orë ju përshtatet.', 'Write which day and time suits you.'],
  ['Ky takim nuk mund të ndryshohet më. Ju lutemi na kontaktoni.', 'This appointment can no longer be changed. Please contact us.'],
  ['Ndryshojeni takimin nga dritarja e urdhrit.', 'Change the appointment from the job window.'],
  ['Kjo punë nuk mund të ndërpritet më.', 'This job can no longer be paused.'],
  ['Data e vizitës nuk mund të jetë në të kaluarën.', 'The visit date cannot be in the past.'],
  ['Kjo punë është në pritje të pjesëve.', 'This job is waiting for parts.'],
  ['Kjo punë nuk është në pritje të kontrollit përfundimtar.', 'This job is not waiting for the final check.'],
  ['Zgjidhni çfarë të bëhet me kodet e mbetura.', 'Choose what to do with the remaining codes.'],
  ['Shkruani arsyen.', 'Enter a reason.'],
  ['Ky urdhër nuk mund të anulohet më.', 'This order can no longer be cancelled.'],
  ['Ky automjet nuk është gati për dorëzim.', 'This vehicle is not ready for pickup.'],
  ['Nuk ka asgjë për të pranuar te ky automjet.', 'There is nothing to accept for this vehicle.'],
  ['Puna duhet të jetë në proces para dërgimit.', 'Work must be in progress before submission.'],
];

// Built-in content that the app or the database stores in Albanian.
const content: Pair[] = [
  ['Servis i planifikuar', 'Planned service'],
  ['Servis i planifikuar. Kryeni çdo shërbim të listës dhe shënoni kilometrazhin.', 'Planned service. Carry out every service on the list and record the mileage.'],
  ['Vaji i motorit dhe filtri', 'Engine oil and filter'],
  ['Kontrolli i frenave, gomave dhe dritave', 'Brakes, tyres and lights check'],
  ['Filtri i kabinës', 'Cabin filter'],
  ['Filtri i ajrit', 'Air filter'],
  ['Filtri i karburantit', 'Fuel filter'],
  ['Kandelat', 'Spark plugs'],
  ['Lëngu i frenave', 'Brake fluid'],
  ['Vaji i kambios', 'Gearbox oil'],
  ['Antifrizi', 'Coolant'],
  ['Rripi i shpërndarjes', 'Timing belt'],
  ['Ndërro vajin e motorit dhe filtrin', 'Change the engine oil and filter'],
  ['Mat trashësinë e frenave', 'Measure the brake thickness'],
  ['Kontrollo gomat dhe presionin', 'Check the tyres and pressure'],
  ['Kontrollo dritat', 'Check the lights'],
  ['Kontrollo rripin dhe tendosësit', 'Check the belt and tensioners'],
  ['Ndërro rripin sipas prodhuesit', 'Replace the belt as the manufacturer specifies'],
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
  ['Lidhni skanerin OBD dhe ngarkoni raportin PDF.', 'Connect the OBD scanner and upload the PDF report.'],
  ['Kontrolloni që VIN dhe kilometrazhi i lexuar përputhen me automjetin.', 'Check that the VIN and mileage match the vehicle.'],
  ['Plotësoni çdo pikë të listës së kontrollit.', 'Complete every checklist point.'],
  ['Për çdo defekt shënoni rëndësinë dhe përshkruani problemin.', 'For each defect, set the severity and describe the problem.'],
  ['Shtoni pjesët e nevojshme dhe dërgoni inspektimin për shqyrtim.', 'Add the required parts and send the inspection for review.'],
  ['Transmisioni', 'Transmission'],
  ['Treguesi ABS dhe sensorët', 'ABS light and sensors'],
  ['Testi i frenimit në rrugë', 'Road brake test'],
  ['Bulonat e rrotave', 'Wheel bolts'],
  ['Konsumimi i pabarabartë i gomave', 'Uneven tyre wear'],
  ['Kushinetat e rrotave', 'Wheel bearings'],
  ['Krahët dhe gomat e suspensionit', 'Suspension arms and bushes'],
  ['Filtrat e ajrit, vajit dhe karburantit', 'Air, oil and fuel filters'],
  ['Sistemi i karburantit dhe rrjedhjet', 'Fuel system and leaks'],
  ['Zhurma ose dridhje të motorit', 'Engine noise or vibration'],
  ['DPF, EGR dhe AdBlue', 'DPF, EGR and AdBlue'],
  ['Kambio dhe friksioni', 'Gearbox and clutch'],
  ['Gjysmëboshtet dhe mansheta', 'Drive shafts and boots'],
  ['Kondicioneri dhe ngrohja', 'Air conditioning and heating'],
  ['Boria dhe kamera e parkimit', 'Horn and parking camera'],
  ['Dëmtime të karrocerisë dhe ndryshk', 'Body damage and rust'],
  ['Hapësira e ngarkesës dhe pikat e lidhjes', 'Load area and lashing points'],
  ['Ndërro vajin dhe filtrin e vajit', 'Change the oil and oil filter'],
  ['Kontrollo filtrat e ajrit dhe karburantit', 'Check the air and fuel filters'],
  ['Kontrollo nivelet e lëngjeve', 'Check the fluid levels'],
  ['Kontrollo rripat dhe tubat', 'Check the belts and hoses'],
  ['Rivendos treguesin e servisit', 'Reset the service indicator'],
  ['Mat trashësinë e ferodove dhe disqeve', 'Measure pad and disc thickness'],
  ['Kontrollo tubat dhe vajin e frenave', 'Check the brake lines and fluid'],
  ['Kontrollo frenin e dorës', 'Check the handbrake'],
  ['Testo frenimin në rrugë', 'Test the brakes on the road'],
  ['Mat thellësinë e gomave', 'Measure the tyre tread depth'],
  ['Vendos presionin e duhur', 'Set the correct tyre pressure'],
  ['Shtrëngo bulonat me çelës dinamometrik', 'Tighten the wheel bolts with a torque wrench'],
  ['Kontrollo balancimin dhe drejtimin', 'Check wheel balance and alignment'],
  ['Bëj një provë në rrugë', 'Do a road test'],
  ['Kontrollo për rrjedhje', 'Check for leaks'],
  ['Fshi kodet dhe bëj raport të ri DTC', 'Clear the codes and make a new DTC report'],
  ['Pastro automjetin', 'Clean the vehicle'],
  ['Riparim vijues', 'Follow-up repair'],
  ['Riparoni kodet e mbetura dhe bëni një raport të ri DTC.', 'Repair the remaining codes and make a new DTC report.'],
  ['Riparime nga inspektimi', 'Repairs from inspection'],
  ['Urdhër i krijuar automatikisht. Administratori duhet të kontrollojë gjetjet, pjesët dhe procedurën para miratimit.', 'Order created automatically. The administrator must check the findings, parts and procedure before approval.'],
  ['Vizitë për diagnozë dhe vlerësim', 'Diagnostic assessment visit'], ['Vizitë për ndërhyrje dhe punime', 'Repair and workshop visit'],
  ['Verifiko diagnozën dhe autorizimin', 'Verify the diagnosis and authorization'], ['Kontrollo pjesët dhe materialet', 'Check parts and materials'],
  ['Kryej ndërhyrjen sipas procedurës', 'Carry out the repair according to the procedure'], ['Kryej testimin pas ndërhyrjes', 'Test after the repair'],
  ['Dokumento rezultatet dhe materialet', 'Document the results and materials'], ['Konfirmo ankesën dhe simptomat', 'Confirm the complaint and symptoms'],
  ['Kryej kontrollin vizual', 'Carry out a visual inspection'], ['Kryej diagnostikimin elektronik', 'Run electronic diagnostics'],
  ['Regjistro kodet dhe matjet', 'Record codes and measurements'], ['Dokumento gjetjet dhe rekomandimet', 'Document findings and recommendations'],
];

const known = new Map<string, Pair>();
[...content, ...messages].forEach(pair => pair.forEach(text => known.set(text, pair)));

// The database stores this sentence without ë.
known.set('Urdher i krijuar automatikisht. Administratori duhet te kontrolloje gjetjet, pjeset dhe proceduren para miratimit.',
  known.get('Urdhër i krijuar automatikisht. Administratori duhet të kontrollojë gjetjet, pjesët dhe procedurën para miratimit.')!);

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
  [/signups? (not allowed|are disabled)|signup.*disabled/i, 'Regjistrimi i llogarive është i mbyllur në Supabase. Njoftoni administratorin.'],
  [/rate limit|for security purposes/i, 'Shumë kërkesa. Prisni pak dhe provoni përsëri.'],
  [/error sending .*email/i, 'Email-i nuk u dërgua. Njoftoni administratorin.'],
  [/password.*(weak|at least|should contain|known to be)/i, 'Zgjidhni një fjalëkalim më të fortë.'],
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
