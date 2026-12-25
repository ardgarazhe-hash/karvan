# KARVAN Fleet Control — v1.0 starter

A bilingual (Albanian/English) admin-first fleet-management web application starter. It includes a responsive dashboard UI, demo vehicle list, add-vehicle interaction, navigation for the planned modules, and a PostgreSQL/Supabase schema for the complete fleet-management data model.

## Included in this first build
- KARVAN industrial/bronze visual identity
- Albanian/English language toggle
- Responsive admin dashboard and sidebar
- Vehicle overview, search, and add-vehicle demo flow
- Dashboard fleet status indicators
- Module navigation for maintenance, work orders, diagnostics, customers, parts/expenses, reports and settings
- Supabase client placeholder and complete initial SQL schema
- Multi-organization data model and row-level security policies

## Important implementation status
The UI currently uses in-memory demo data. Adding a vehicle updates the current browser session only; it is not yet persisted to Supabase. GPS, CANbus, customer login, file uploads, live database CRUD and the remaining module workflows are integration steps, not active connections in this starter. Do not enter real customer or vehicle data until Supabase authentication, RLS, backups and storage policies have been configured and tested.

## Run locally
Requires Node.js 20.9+.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. The dashboard runs in demo mode without Supabase credentials.

## Connect Supabase
1. Create a Supabase project.
2. Copy Project URL and anon/public key into `.env.local`.
3. Open Supabase SQL Editor and run `supabase/schema.sql`, then `supabase/002_security.sql`.
4. Create the initial KARVAN organization and an Auth user.
5. Assign that user's `profiles` row to the KARVAN organization with role `owner`.
6. Implement server-side session checks before exposing real data. Never place the service-role key in browser code.
7. Configure private Storage buckets and per-organization policies before enabling document uploads.

Example initial organization/profile setup (replace values):

```sql
insert into public.organizations (name) values ('KARVAN Operations') returning id;
-- Use the returned UUID and your Supabase Auth user's UUID:
insert into public.profiles (id, organization_id, full_name, role, preferred_language)
values ('AUTH-USER-UUID', 'ORGANIZATION-UUID', 'KARVAN Admin', 'owner', 'sq');
```

## Recommended next development milestones
1. Add Supabase SSR authentication and protected admin routes.
2. Replace demo vehicle state with validated database CRUD.
3. Implement customer, maintenance plan/event and work-order screens.
4. Add private document storage and audit logging triggers.
5. Integrate Traccar using a server-side API route/webhook; do not expose Traccar credentials to the browser.
6. Add role-based technician accounts, then customer portal access with tenant-isolation tests.

## Data model
See `supabase/schema.sql`. It includes organizations, profiles, customers, vehicles, documents, odometer readings, maintenance plans/events, work orders/items, parts, diagnostics, expenses, attachments, telematics devices/records and audit logs.
