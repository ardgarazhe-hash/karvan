# KARVAN Fleet Control: project instructions

Fleet-management web app for KARVAN, in **Albanian and English**: vehicles, drivers, inspections, work orders, maintenance, diagnostics and costs.

## 1. Language: everything works in Albanian and English

**The app has two complete languages: Albanian (sq) and English (en).** In Albanian mode every text is Albanian; in English mode every text is English. Never mix them. Albanian is the default. This rule comes first.

It covers:
- menus, headings, buttons, form labels, placeholders and table columns
- success, error, confirmation, loading and empty-list messages
- status names, dates, printed labels and accessibility text (`title`, `aria-label`, `alt`)
- database errors that reach the screen (`raise exception` in `supabase/*.sql`)

How to apply it:
- Every new text needs both languages, added at the same time: `sq ? 'Ruaj' : 'Save'`.
- Users choose the language from a dropdown with two options, **Shqip** and **English** (`components/LanguageSelect.tsx`). It must be on the login page, in the top bar and on the circular dashboard. Always reuse this component.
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
| Driver / Drivers | Shoferi / Shoferët |
| Customer / Customers | Klienti / Klientët |
| Technician | Tekniku |
| Work order / Work orders | Urdhër pune / Urdhra pune |
| Inspection / Inspections | Inspektimi / Inspektimet |
| Maintenance | Mirëmbajtja |
| Diagnostics | Diagnostikimi |
| Parts & expenses | Pjesët dhe shpenzimet |
| Reports | Raportet |
| Settings | Cilësimet |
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
- Before finishing a change, run `npx tsc --noEmit` and check the affected screen.

## 3. Technology and structure

Next.js 15 (App Router), React 19, TypeScript and Supabase (login, database, file storage).

| Path | Contents |
|---|---|
| `app/page.tsx` | Main app: navigation, dashboard, vehicles, QR labels, service calendar |
| `app/login/page.tsx` | Login |
| `app/vehicle/[id]/page.tsx` | Opens a vehicle from its QR code |
| `components/WorkOrders.tsx` | Work orders for admins |
| `components/TechnicianWorkOrders.tsx` | Work orders for technicians |
| `components/Inspections.tsx` | Inspections, DTC codes, parts and scanner PDFs |
| `components/MaintenancePlans.tsx` | Preventive maintenance plans |
| `components/Drivers.tsx` | Drivers |
| `components/Module.tsx` | Shared lists: service history, diagnostics, customers, expenses, reports, settings |
| `components/Extras.tsx` | To-do list, vehicle archive, order costs and client confirmation |
| `components/CircularCommandCenter.tsx` | Circular dashboard |
| `components/LanguageSelect.tsx` | Language dropdown: Shqip / English |
| `lib/db.ts` | Most data loading and saving |
| `lib/i18n.ts` | Shared interface text in both languages |
| `lib/language.ts` | Language setting, translations of messages and stored content, dates |
| `middleware.ts`, `lib/supabase-middleware.ts` | Redirects signed-out users to login |
| `supabase/` | Database schema and numbered migrations |

## 4. Roles

- **owner / admin:** full access to their own organization's data.
- **technician:** sees only Work orders and Inspections, limited to assigned work. Can't change assignment, instructions, schedule or costs.
- **viewer:** exists in the database but can't use the app.

An account also needs an active row in `profiles`, otherwise the app refuses access.

## 5. Main workflow

1. An inspection is completed and closed. A closed inspection can't be changed.
2. If it has defects, DTC codes or recommended parts, the database creates a work order automatically.
3. The admin records the costs and the client's confirmation. This is required before approving an order that came from an inspection.
4. The admin assigns an active technician and approves. Instructions and at least one checklist item are required.
5. The technician does the work, completes the whole checklist and submits it for review.
6. The admin closes the order or returns it for correction.

Orders an admin creates directly in Work orders skip steps 1–4: they are saved as `approved` with a technician already assigned.

The database enforces these rules with triggers. Don't work around them in the interface.

## 6. Database rules

- Every business record belongs to an organization. Always set `organization_id` when inserting.
- Row-level security must stay enabled on every table. New tables need it too, with policies.
- Put database changes in a new numbered file in `supabase/`. Don't edit migrations that have already been run.
- Some tables have more than one link to `vehicles`, so name the relationship when joining, for example `vehicles!work_orders_vehicle_id_fkey(registration)`. Otherwise the query fails.
- Always check `error` after a Supabase call and show it to the user with `sayError`.
- Known gap: the live database has `current_customer_id()`, `vehicles.usage_category` and `profiles.customer_id`, but no file in `supabase/` creates them.

## 7. Security and git

- Never commit `.env.local`, and never put the Supabase service-role key in the app.
- Never commit real customer, driver or vehicle data.
- Use git history instead of creating `.backup` or `.old` copies.
- Repository: https://github.com/ardgarazhe-hash/karvan (branch `main`).
