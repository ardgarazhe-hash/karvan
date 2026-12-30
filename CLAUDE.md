# KARVAN Fleet Control: project instructions

Fleet-management web app for KARVAN, in **Albanian and English**: vehicles, technicians, inspections, work orders, maintenance, diagnostics and costs.

## 1. Language: everything works in Albanian and English

**The app has two complete languages: Albanian (sq) and English (en).** In Albanian mode every text is Albanian; in English mode every text is English. Never mix them. Albanian is the default. This rule comes first.

It covers:
- menus, headings, buttons, form labels, placeholders and table columns
- success, error, confirmation, loading and empty-list messages
- status names, dates, printed labels and accessibility text (`title`, `aria-label`, `alt`)
- database errors that reach the screen (`raise exception` in `supabase/*.sql`)

How to apply it:
- Every new text needs both languages, added at the same time: `sq ? 'Ruaj' : 'Save'`.
- Users choose the language from a dropdown with two options, **Shqip** and **English** (`components/LanguageSelect.tsx`). It must be on the login page and in the top bar. Always reuse this component.
- The current language comes from `useLang()` in `lib/language.ts`. It is remembered in the browser. Don't create a separate language state.
- Show errors with `sayError(message, lang)`. Add each new database or `lib/db.ts` message to the `messages` table in `lib/language.ts`.
- Show built-in content stored in Albanian (inspection points, automatic orders) with `say(text, lang)`, and add new entries to the `content` table.
- Never show raw stored values. Use `statusText`, `severityText`, `usageText` and `roleText`.
- Format dates with `dateText` and numbers with `numberLocale`. Don't use the `sq-AL` locale: Chrome doesn't support it and shows English.
- Write correct Albanian with **ë** and **ç**. Save files as UTF-8.
- Keep code in English: variable names, columns and stored values such as `open` or `CITY`.
- Text typed by users (names, notes, complaints) is shown as written, not translated.
- "KARVAN Fleet Control", "VIN", "QR", "PDF" and "DTC" stay the same in both languages.

### Standard terms

| English | Albanian |
|---|---|
| Dashboard | Paneli kryesor |
| Vehicle / Vehicles | Automjeti / Automjetet |
| Customer / Customers | Klienti / Klientët |
| Technician / Technicians | Tekniku / Teknikët |
| Work order / Work orders | Urdhër pune / Urdhra pune |
| Inspection / Inspections | Inspektimi / Inspektimet |
| Maintenance | Mirëmbajtja |
| Diagnostics | Diagnostikimi |
| Parts | Pjesët |
| Expenses | Shpenzimet |
| Reports | Raportet |
| Settings | Cilësimet |
| Repair guide | Udhëzuesi i riparimit |
| Quote / Quotes | Oferta / Ofertat |
| Mileage | Kilometrazhi |
| Plate number | Targa |
| Save / Cancel / Close | Ruaj / Anulo / Mbyll |
| Add / Edit / Delete | Shto / Ndrysho / Fshi |
| Archive / Restore | Arkivo / Rikthe |

Work order statuses:

| Stored value | Shown as |
|---|---|
| `draft` | Skicë |
| `open` | Hapur |
| `approved` | Miratuar |
| `in_progress` | Në proces |
| `waiting_parts` | Në pritje të pjesëve |
| `completed` | Përfunduar |
| `cancelled` | Anuluar |

### Look

- Brand colours: antique bronze `#8B6B3D` (lighter `#cf9f68` for text), graphite `#1A1A1A`, titanium `#A7A9AC`. Always use the `Logo` component.
- Text on screen is at least 12px, and normal text 15–16px. Printed labels have their own sizes.
- Colours in `globals.css` are the night version. `npm run theme` writes the day version (it also runs before `dev` and `build`). For a colour that must differ by day, add a rule that starts with `html.day` to `globals.css`. In `style={{…}}` use `var(--ink)`, `var(--warn)`, `var(--danger)`, not colour codes. The track, the login scene and printed labels keep their own colours (`KEEP` in the script).
- The pictures in `public/scene` were rendered from the 3D model in `scripts/scene` (needs `three` 0.170 in a folder of its own, not in this project). `lib/circuit.json` holds the lane positions of exactly these pictures: a new picture needs new positions.
- The idle screen can be seen by visitors: never show amounts, or names of clients and suppliers there.
- Slogan: "Lëvizja nuk ndalet." / "Movement never stops."

## 2. Running the app

Needs Node.js 20.9 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
```

- Create `.env.local` from `.env.example` with the Supabase URL and public (anon) key.
- Stop the dev server before running `npm run build`: both write to `.next`.
- There are no automated tests, and ESLint isn't installed, so `npm run lint` doesn't work yet.
- `translate="no"` in `app/layout.tsx` stays: a browser that translates the page changes it behind React's back, and the page breaks.
- Before finishing a change, run `npx tsc --noEmit` and check the affected screen.

## 3. Technology and structure

Next.js 15 (App Router), React 19, TypeScript and Supabase (login, database, file storage).

| Path | Contents |
|---|---|
| `app/page.tsx` | Main app: dashboard, vehicle cards, QR labels, service calendar |
| `app/login/page.tsx`, `components/AccountPage.tsx` | Login and forgotten password; the page around all account forms, with the KARVAN vans on the road |
| `app/reset-password/page.tsx` | New password, from the email link or from Settings |
| `app/join/[token]/page.tsx` | Invited staff choose a password and join, without an account |
| `components/Staff.tsx` | Settings: staff accounts, invitations, roles and access |
| `app/vehicle/[id]/page.tsx` | Opened by the QR code on a vehicle: staff go to the vehicle, a driver without an account reports a problem |
| `components/DriverReports.tsx` | Driver reports on the vehicle card and in inspections |
| `components/CarLook.tsx`, `lib/brands.ts` | Albanian number plate, car colour and brand logo on the vehicle cards |
| `components/VehicleFile.tsx` | Technician's "Scan" page: the file of any scanned vehicle |
| `components/WorkOrders.tsx` | Work orders for admins |
| `components/TechnicianWorkOrders.tsx` | Technician workspace: grouped jobs, and one page per job |
| `components/Inspections.tsx` | Inspections, DTC codes, parts and scanner PDFs |
| `components/OrderEvaluation.tsx` | Evaluation with repair guide, and the quote editor with the client link |
| `components/JobFiles.tsx` | Photos and DTC report after a repair |
| `components/ClosingPanel.tsx` | Final check: shows what closing a job will change |
| `components/VehicleStage.tsx` | Vehicle status badge and panel, with "Handed over" |
| `components/TopNav.tsx` | Main menu: a bar at the top, at the bottom on phones. The app has no sidebar |
| `components/Bell.tsx`, `lib/tasks.ts` | Notifications: the next step of every job, with sound, in two windows: next steps, and planned (`isPlanned`: plans, planned services and visits). Each one opens the exact panel through `Target` |
| `components/PartsPause.tsx` | Pause for parts and the second visit |
| `components/WorkshopBoard.tsx` | Dashboard board: where every vehicle is, and which ones wait for the admin |
| `components/Logo.tsx`, `app/icon.svg` | KARVAN logo and browser icon |
| `components/RepairGuides.tsx` | Repair guide editor (admin) |
| `app/quote/[token]/page.tsx` | Client's quote page, opened without an account |
| `components/MaintenancePlans.tsx` | Maintenance plans of the vehicles, and the parts database (how often each part is changed) they are made from |
| `components/ServiceTimeline.tsx` | The planned visits of the next 12 months, with the services done in each: plans page, client's plan link and client space |
| `components/PlanSummary.tsx` | The plan in a few lines on the vehicle card. The plan (`MaintenancePlans`) and the usage form are pages of their own; saving a plan closes it and goes back to where it was opened |
| `components/UsagePlan.tsx` | The usage form of a vehicle: km per month from the daily use, and the maintenance plan made from it |
| `components/VehicleParts.tsx` | Vehicle card: the parts, separately for each job |
| `components/ServiceVisit.tsx`, `components/ServiceLink.tsx` | The admin's confirmation of a planned service, the client's appointment for a planned service, and the message with the private link |
| `app/plan/[token]/page.tsx` | Client's maintenance plan: approves the costs and confirms the appointment, without an account |
| `components/JobChecklist.tsx` | Checklist of a job: done, not needed or problem, with notes |
| `components/ChecklistEditor.tsx` | The admin adds or removes inspection points |
| `components/Stock.tsx`, `lib/stock.ts` | Parts: requests, to order, incoming, in storage and history |
| `components/PartRequests.tsx` | Parts asked for by an inspection: the admin confirms price and availability before the quote |
| `components/JobParts.tsx` | Parts of one job and whether they are in stock |
| `components/PartPicker.tsx` | Asking for a part in an inspection or a job: searches storage while typing, or makes a new request, with quantity and priority |
| `components/CodeScanner.tsx` | Reads barcodes with the camera (`@zxing/browser`; needs https) |
| `components/Technicians.tsx` | Technicians: current jobs, progress and printable report. It replaced the Drivers page; the `drivers` table stays in the database |
| `components/Module.tsx` | Shared lists: service history, diagnostics, expenses, reports, settings |
| `components/Quotes.tsx`, `components/SentList.tsx` | Quotes tab: every quote with its phases, and every maintenance plan sent to clients, when it was opened, and the answer |
| `components/VisitQuote.tsx` | New quote, phase 1: the visit fee and the diagnosis fee of each vehicle |
| `components/QuoteAdditions.tsx` | Extra work on a job the client accepted: a new phase of the same quote |
| `components/ClientMessage.tsx` | The message with a private link: copy, WhatsApp or email. Use it for every client link |
| `components/Customers.tsx`, `lib/clients.ts` | Customers as cards, and the profile: contact, vehicles, quotes, work orders and the history of interactions |
| `components/Payments.tsx`, `lib/payments.ts` | Payments tab and the payments on the customer profile: what each accepted phase costs, what was paid, and which work waits |
| `components/ClientAccess.tsx` | Customer profile: invites the client to their own space, removes access |
| `app/client/page.tsx` | The client's own space, behind a password: quotes, payments, finished work, next service |
| `components/Extras.tsx` | Vehicle archive, order costs and client confirmation |
| `components/Track.tsx`, `components/Circuit.tsx`, `lib/circuit.json` | Dashboard as a race track: each sector is a step of a job, stopped vehicles stand in the pit lane, vehicles in service drive laps. Also the idle screen (`idle`) |
| `components/Ticker.tsx`, `lib/updates.ts` | The ribbon under the track: main numbers and the events of the last 7 days |
| `components/Screensaver.tsx` | Shows the track after a time without activity (admins only, time in Settings), or full screen for a screen on the wall |
| `components/ThemeButton.tsx`, `lib/theme.ts`, `lib/theme-script.ts` | Day and night colours: automatic (day from 7 to 19), or chosen |
| `components/Besa.tsx`, `lib/besa.json` | The caravan's lantern, KARVAN's symbol for good faith, and its story: login page (on click), client space (once, on the first visit) and one line on the quote page. All its texts are in the JSON file. Always keep the KARVAN logo beside it |
| `lib/report.ts`, `components/ErrorWatch.tsx`, `components/AppErrors.tsx` | Faults of the app itself: found on every page, listed in Settings and announced to the admin |
| `components/ErrorPage.tsx`, `app/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx` | Shown when a page breaks or does not exist |
| `components/Backup.tsx`, `lib/zip.ts`, `scripts/restore.mjs` | Complete copy of the data as a ZIP file, and putting it back |
| `scripts/day-theme.mjs`, `app/day.css` | Writes the day colours from `globals.css`. Never edit `day.css` |
| `public/scene/` | Pictures of the circuit, the vans and the login page |
| `components/LanguageSelect.tsx` | Language dropdown: Shqip / English |
| `lib/db.ts` | Most data loading and saving |
| `lib/rows.ts` | `allRows`: loads a whole list, past the limit of 1000 rows per request |
| `lib/customers.ts` | Matches a typed customer name with an existing customer |
| `lib/obd.ts` | Reads VIN, mileage and DTC codes (`P0301` style, or any code in a DTC / Description / State / System table, such as VW `01064`) from a scanner PDF |
| `lib/i18n.ts` | Shared interface text in both languages |
| `lib/language.ts` | Language setting, translations of messages and stored content, dates |
| `middleware.ts`, `lib/supabase-middleware.ts` | Redirects signed-out users to login |
| `supabase/` | Database schema and numbered migrations |

## 4. Roles

- **owner / admin:** full access to their own organization's data.
- **technician:** sees only Work orders, Inspections and Scan, limited to assigned work. Scanning a vehicle also opens its file (driver reports, codes, past services), without client or prices. Can't change assignment, instructions, schedule or costs.
- **viewer:** exists in the database but can't use the app.

- **client:** not a role in `profiles`. A client signs in through `client_accounts` and may only call `client_space()`; staff rules and tables never apply to them. They see quotes, payments, finished work and the next service, never inspection results, photos, live status or notes. Never give a client a `profiles` row.

An account also needs an active row in `profiles`, otherwise the app refuses access. `accept_invite` creates it from an invitation (valid for 7 days), and `update_staff` changes it. Nobody can change their own role or access, or the owner's.

## 5. Main workflow

1. The admin adds a vehicle and chooses a technician. The database creates the inspection, with instructions, assigned to that technician.
   A driver can also start this: they scan the code on the vehicle and report a problem without an account. The admin creates the inspection from the report; an inspection that is already open takes the report over.
2. The technician scans the KARVAN code or VIN barcode on the vehicle. The database refuses any entry before that, unless the admin allows it (`allow_without_scan`). Then the technician uploads the OBD report (PDF). The app reads VIN, mileage and DTC codes, and the technician confirms them.
3. The technician completes the checklist (OK, Monitor, Defect, Not applicable; with measurement, note and photos), marks defects and sends the inspection for review. This closes it: it can't be changed any more. The vehicle's mileage, status and empty VIN are updated.
4. If there are defects, DTC codes or recommended parts, the database creates a work order with an evaluation and quote lines from the repair guide (`repair_guides`).
5. The parts of a new job arrive as requests under Parts → Requests (`job_parts.confirmed_at` is empty). The admin links them to storage and confirms price and availability (`confirm_parts`); the database refuses the quote before that. Parts the admin adds later need no confirmation. Then the admin enters the labour price and creates a private client link, valid for 14 days. Changing the quote makes a new version; every old link opens the current one.
6. The client accepts or declines without an account. The admin can also record an acceptance by phone. Accepting approves the order and sends it to the technician. If that technician is no longer active, the order stays `open` and the admin chooses another one (`approve_accepted_order`); it must never ask for a quote again (`order_accepted`).
7. The technician completes the checklist, adds at least one photo, a new DTC report and the mileage, and submits.
   A job can pause for parts, at the end of the inspection or later. The second visit goes on the calendar. Without a date, the admin is asked to set one.
   A part the technician adds during the repair is a request too. Once confirmed, it goes to the client as extra work (`job_part_prices` keeps the price until then). The job needs it only when `approved_at` is set: after the client accepts, or at once with price 0 or on a job without a quote. An undecided request stops the job from being closed.
   Parts of a job (`job_parts`) are reserved once the client accepts. Missing ones appear under Parts → To order. An approved job cannot start while one of its parts is not in storage (also a part without a part number): `work_orders.parts_missing`, kept by `refresh_missing_parts`, shows it as waiting for parts and clears by itself. A started job is not stopped. Closing the job takes them from stock.
8. The admin does the final check: closes the job or returns it for correction. Closing updates the mileage, fault codes, service history and, for a planned service, the next due date.
9. If codes remain, the admin must choose: a follow-up job with a new quote, or accept and monitor.
10. The vehicle becomes **Ready for pickup**. The client's link shows this and the work done. The technician of the job confirms **Handed over** (`hand_over_vehicle`, `handed_over_by`); the admin can too, for example when that technician has left. It returns the vehicle to Operational.

An order can be cancelled with a reason, for example after the client declines. The vehicle is then ready for pickup, and shows "Repair not done" afterwards until the admin accepts it or a new inspection is closed.

Orders an admin creates directly in Work orders skip steps 1–6: they are saved as `approved` with a technician already assigned.

### Quotes in phases

A client gets one quote for each visit, never separate quotes for the same work.

1. **Phase 1, the visit** (`visit_quotes`, `send_visit_quote`): one visit fee and a diagnosis fee for each vehicle. The database refuses the inspections of those vehicles (`inspections.visit_waiting`) until the client accepts it, or the admin records it as accepted by phone. Accepting creates missing inspections. An inspection without a visit quote is not blocked.
2. **Repairs:** the quote of each vehicle's work order is the next phase. Follow-up jobs belong to the same quote (`work_orders.visit_quote_id`, `quote_root`).
3. **Extra work** (`quote_additions`, `send_quote_addition`): accepted lines are locked, so a change after that is an addition. When accepted, it adds its costs, parts and checklist lines to the job. A job cannot be closed while an addition waits for an answer.

- The client answers each phase separately. Every link of the visit opens the whole quote (`get_quote`). An answer names the version the client saw, so nobody accepts a price they have not seen.
- The admin decides each time whether a diagnosis fee is charged (`waive_diagnosis_fee`), also after the client accepted.
- Technicians see the time and place of the visit, never the fees.
- The service calendar shows each sent or accepted visit once, with all its vehicles. Declined and withdrawn visits are left out. "Schedule visit" there opens the visit quote; "Work without a quote" creates a draft work order, for repairs only.

### Payments

- Accepting a phase makes a `charges` row. What is owed is always worked out (`charge_due`): a removed diagnosis fee or a cancelled order changes it. Phases accepted before `031` have none.
- The work of a phase waits until it is paid (`record_payment`) or the admin lets it go ahead (`release_charge`): the visit holds the inspections (`inspections.payment_waiting`), a repair stays `open`, and extra work joins the job later (`open_addition`, `quote_additions.added_at`). An unpaid addition stops the job from being closed. Planned services are owed, not held.
- Technicians never see amounts. VAT and invoices are not built yet.

### Maintenance plans

1. Closing the first inspection of a vehicle proposes a plan (`service_programs`, `maintenance_plans`) from the parts database (`service_templates`, read through `service_catalogue`). A row for the make and model replaces the general one. Each part has three frequencies: `normal`, `hard` and `severe`. An empty one is worked out from the normal km: 80% and 70% for a general row. City use counts as hard, full load as severe, and each hard condition is one step more (`service_level`).
   The usage form on the vehicle card does the same at any time (`plan_from_usage`; with `p_save` false it only shows the result). `maintenance_plans.frequency` keeps the chosen frequency; `custom` values are the admin's own and are never recalculated.
2. The admin sets intervals, last services, prices and the technician. "Use these values for every new …" saves them for that make and model.
3. The client approves the prices once, for 12 months, through a private link (`service_approvals`), or by phone. A new owner needs a new approval.
4. 10 days before a service is due, the database creates one work order with every service that may already be done on that day, and proposes an appointment (9, 11, 13 or 15 o'clock, not on Sundays). Km become a date through the km per month: set by the admin, measured, or a usual value.
   Services are grouped into as few visits as possible (`service_windows`): one may be done earlier, never later (only a Sunday moves to Monday). How much earlier is `service_programs.group_days` (30, 60 or 90), and at most a quarter of its interval, or 30 days. Vehicles of the same client share the day; each keeps its own work order. `service_timeline` works out the next 12 months with the same rules and saves nothing.
5. The admin confirms the date and the technician first (`confirm_planned_service`, `work_orders.planned_confirmed_at`). Before that the client sees no appointment. Then the client gets the message. The order goes to the technician only when the client has confirmed the appointment and the price is approved (`approve_planned_orders`); it is a service job, never an inspection.
6. The client confirms or asks for another time. `appointment_state` is `proposed`, `confirmed` or `change`. The admin answers with `set_service_appointment`.
7. Closing the job sets the next due date of every service in it (`work_order_plans`). A cancelled one is proposed again after 30 days.

`run_service_plans` does step 4. `pg_cron` runs it every morning, and the app when it is opened. It is safe to repeat. The starting intervals are general values, not a manufacturer's schedule: never present them as such.

### Vehicle status

Automatic; never set it by hand. `vehicles.stage` says what the vehicle is waiting for, and `vehicles.status` is the summary. Show it with `StageBadge`.

| `stage` | Albanian | English | `status` |
|---|---|---|---|
| `inspection` | Në inspektim | In inspection | `attention` |
| `quote` | Në pritje të ofertës | Waiting for quote | `attention` |
| `client` | Në pritje të klientit | Waiting for client | `attention` |
| `payment` | Në pritje të pagesës | Waiting for payment | `attention` |
| `declined` | Oferta u refuzua | Quote declined | `attention` |
| `repair` | Në riparim | In repair | `maintenance` |
| `parts` | Në pritje të pjesëve | Waiting for parts | `maintenance`, or `attention` before the client accepts |
| `visit` | Vizita e dytë | Second visit | `maintenance` |
| `final_check` | Kontrolli përfundimtar | Final check | `maintenance` |
| `ready` | Gati për dorëzim | Ready for pickup | `maintenance` |
| `unrepaired` | Riparimi nuk u krye | Repair not done | `attention` |
| `codes` | Kode të mbetura | Codes remaining | `attention` |
| `operational` | Në punë | Operational | `active` |

An inspection that has started (scanned) shows as `inspection` even beside a running repair, and an order of type `diagnosis` made by the admin is an inspection too, never `repair`.

Archived and sold vehicles are left alone. Close, cancel, hand over and monitor only through the database functions `close_work_order`, `cancel_work_order`, `pause_for_parts`, `parts_arrived`, `vehicle_returned`, `hand_over_vehicle` and `monitor_vehicle`.

The database enforces these rules with triggers. Don't work around them in the interface.

## 6. Database rules

- Every business record belongs to an organization. Always set `organization_id` when inserting.
- Row-level security must stay enabled on every table. New tables need it too, with policies.
- Put database changes in a new numbered file in `supabase/`. Don't edit migrations that have already been run.
- Some tables have more than one link to `vehicles`, so name the relationship when joining, for example `vehicles!work_orders_vehicle_id_fkey(registration)`. Vehicles have two links to `customers`: use `customers!vehicles_customer_id_fkey(name)`. Otherwise the query fails.
- Always check `error` after a Supabase call and show it to the user with `sayError`.
- Load lists that keep growing with `allRows` and `counted`, ordered by a unique column last. A plain `select` stops at 1000 rows without an error.
- `014_service_workflow.sql` then `015_closing_and_handover.sql` then `016_parts_pause.sql`, `017_checklists.sql`, `018_parts_stock.sql`, `019_vehicle_scan_and_driver_reports.sql`, `020_vehicle_color.sql`, `021_service_plans.sql`, `022_staff_accounts.sql`, `023_client_history.sql`, `024_usage_plans.sql`, `025_quote_phases.sql`, `026_inspection_rules.sql`, `027_visit_technician.sql`, `028_part_requests.sql`, `029_parts_during_repair.sql`, `030_wait_for_parts.sql`, `031_payments.sql`, `032_client_space.sql`, `033_technician_hand_over.sql`, `034_grouped_visits.sql`, `035_errors_and_backup.sql`, `036_first_trial_fixes.sql` and `037_confirm_planned_and_parts.sql` must be run in Supabase before this version of the app is used.
- Signed-out visitors may only call `get_quote`, `respond_quote`, `respond_visit`, `respond_quote_addition`, `get_report_vehicle`, `submit_driver_report` (at most 5 reports per vehicle per hour), `get_invite`, `link_opened`, `report_app_error`, and with the client's plan link `get_service_plan`, `get_plan_timeline`, `respond_service_plan` and `respond_appointment`. Don't give them access to tables.
- Known gap: the live database has `current_customer_id()`, `vehicles.usage_category` and `profiles.customer_id`, but no file in `supabase/` creates them.

- `supabase/reset_records.sql` is not a migration. One run deletes all vehicles, inspections, maintenance, work orders and their records.

- Quotes, plan approvals, driver reports and work orders keep the client they were made for in `customer_id` (trigger `stamp_customer`). Read a client's history from it, not from the vehicle: the vehicle may have a new owner.

- Stock changes only through `receive_part`, `count_stock` and closing a job; each change is a row in `stock_movements`. Never write `parts.quantity` directly.
- `job_parts` is separate from the quote lines (`work_order_items`), so stock work never changes a quote. Technicians never see purchase prices.
- Technicians ask for parts, and take back a request that is not confirmed, only through `request_inspection_part`, `withdraw_inspection_part`, `change_inspection_part`, `request_job_part` and `withdraw_job_part`. They choose a part in storage (`search_parts`, without prices) or make a new request; a name or a number is enough. Each request has a `priority` (`urgent`, `normal`, `later`), and keeps it and its part when the inspection becomes a job.
- Part numbers are compared with `part_key()` / `partKey()`: spaces, dots and dashes don't matter.

### App faults

- `report_app_error` keeps one open row in `app_errors` for each different fault, and at most 20 new ones per hour. A rule that refuses something (`raise exception`) is not a fault and is not reported; a missing table or function, a wrong query, missing permission or a broken page is.
- Never put private links, names or email addresses in a report. If the database itself cannot be reached, nothing can be reported.

### Backup and restore

- `backup_data()` returns every table that has `organization_id`, as it is at one moment. A new table without that column must be added to it, and to `own` in `scripts/restore.mjs`.
- To restore: unpack the ZIP and run `node scripts/restore.mjs <folder>`. It writes `restore.sql` there; run that in Supabase. It adds only missing records. With `--replace` the organization becomes exactly as in the copy, and everything newer is lost.
- Upload the contents of `files/` to the `inspection-reports` bucket with the same folders. Login accounts are not restored: `accounts` in `data.json` lists their ids and emails.
- A copy holds real client data: never commit one.

## 7. Security and git

- Never commit `.env.local`, and never put the Supabase service-role key in the app.
- Never commit real customer, driver or vehicle data, including sample scanner PDFs.
- Use git history instead of creating `.backup` or `.old` copies.
- Repository: https://github.com/ardgarazhe-hash/karvan (branch `main`).
