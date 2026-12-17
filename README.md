# Royals Outreach

Royals Outreach tracks student service hours for the school's clubs. Students log hours and sign up for events. Club execs verify requests, take attendance and manage members. Staff and admins oversee clubs and run reports. Off-campus coordinators confirm hours through a signed email link.

Built with **Next.js 16 (App Router)**, **React 19**, **Drizzle ORM** on **Neon Postgres**, **Resend** for email, and **@react-pdf/renderer** for the Service Portfolio PDF.

> This version of Next.js has breaking changes from older releases. See [AGENTS.md](AGENTS.md) and `node_modules/next/dist/docs/` before changing framework code.

---

## Getting Started

```bash
npm install
# create .env with the variables listed under Environment below
npm run dev             # http://localhost:3000
```

| Script | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (also type-checks) |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint over the project |
| `npx tsc --noEmit` | Type-check without building |
| `npx drizzle-kit push` | Push `src/db/schema.ts` to the database |

### Environment

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Pooled Neon connection for the app's own tables |
| `DATABASE_URL_UNPOOLED` | For drizzle-kit | Direct connection; drizzle-kit hangs on the pooled one |
| `SSOT_DATABASE_URL` | Yes | Shared HSE-SSOT database (students and school admins), read only |
| `ROLL_CALL_DATABASE_URL` | Optional | Royal Roll Call's database, read only (role `royals_outreach_ro`), for Royal Roll Call clubs and events on Student Home, My Events and Look Up Students, and the Attendance reports. Use the same branch (prod or dev) as `SSOT_DATABASE_URL` |
| `COORDINATOR_LINK_SECRET` | Yes | Signs the coordinator verification links |
| `CRON_SECRET` | Production | Bearer token Vercel Cron sends to `/api/cron/*` |
| `RESEND_API_KEY` | For email | Without it, emails are skipped and the reason is logged |
| `EMAIL_REDIRECT_TO` | Dev email | Outside production, every email goes here instead |
| `EMAIL_LIVE` | Production | `true` sends to real recipients; otherwise mail is redirected |
| `EMAIL_FROM`, `EMAIL_FROM_UPDATES` | Optional | Sender addresses. The Reply-To comes from hse-ssot's app admins (see `src/lib/email.ts`) |
| `APP_URL` | Optional | Base URL used in email links (falls back to the Vercel URL) |
| `CLUB_EMAIL_DELAY_MINUTES` | Optional | Delay before a club is emailed about a new request |
| `SITE_PASSWORD` | Optional | Pre-launch password gate on every page; leave unset locally |
| `AUTH_SECRET` | Yes (unless `DEV_MODE`) | Signs the Auth.js session cookie (`npx auth secret` makes one) |
| `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_MICROSOFT_ENTRA_ID_SECRET`, `AUTH_MICROSOFT_ENTRA_TENANT_ID` | Yes (unless `DEV_MODE`) | Microsoft sign-in (HSE's Entra app). The app registration needs `<site>/api/auth/callback/microsoft-entra-id` as a redirect URI |
| `DEV_MODE` | Optional | `true` turns sign-in off: `/student`, `/staff` and `/admin` act as fixed dev accounts (`src/lib/auth/devAccounts.ts`). On production it only works while `SITE_PASSWORD` is set |

---

## How It Works

### Who uses it

| Area | Route | Users | Main jobs |
|---|---|---|---|
| Home | `/` | Everyone | Landing page, club directory |
| Student | `/student/*` | Students | Dashboard, log hours, my requests, goals, events, Service Portfolio export |
| Club panel | `/club/[clubId]/*` | Assigned staff, admins, club execs | Hour requests, members, groups, categories, events and attendance, progress, config, exec roles |
| Staff | `/staff/*` | Club sponsors | Their clubs, student lookup |
| Admin | `/admin/*` | Administrators | All clubs, student lookup, reports |
| Coordinator | `/coordinator/[token]` | Off-campus contacts | Approve or deny hours from an email link (no account) |
| Verify | `/verify/[code]` | Anyone | Check that a Service Portfolio PDF is genuine |
| Cron | `/api/cron/*` | Vercel Cron | Daily coordinator emails, weekly staff summaries (see `vercel.json`) |

### Who can do what

Pages and server actions both check (`src/lib/auth/guards.ts`); the proxy only checks that someone is signed in.

- **Students** (`@hsestudents.org`, active in hse-ssot) use `/student`. **Staff** (`@hse.k12.in.us`) use `/staff` and the panels of the clubs they're assigned to; they can create clubs and assign staff. **Admins** (hse-ssot's school admin list) use `/admin`, every club panel, Reports, and can delete clubs.
- **Club execs** are students with an exec role in a club. Staff build roles on **Exec And Roles**; each permission opens part of the panel (`src/lib/clubPermissions.ts`, `src/lib/canSee.ts`). Overview is open to every exec. Within an area, a higher permission includes the lower one (Manage Events includes Take Attendance). Execs with Manage Exec And Roles can only give out permissions their own role has.
- **Staff only:** adding a brand-new student to the school list, reactivating a student who left, Export, and the "Send ... Now" test buttons.

### Life of an hour request

1. A student logs hours in a category (`src/actions/hours.tsx`). The category decides the first status:
   `Pending Email Verification` (a coordinator must confirm), `Pending Club Verification` (club execs must confirm), or `Approved`.
2. Coordinators get a signed link by email (`src/lib/coordinatorLink.ts`, `coordinatorEmails.ts`) and approve or deny it in `/coordinator/[token]`.
3. Club execs review the rest in `/club/[clubId]/requests` (`src/actions/clubRequests.tsx`).
4. Approved hours count toward each category's goal (`src/lib/goalProgress.ts`), which the student dashboard, club progress page and reports all read.

### Code layout

```
src/
  app/                 Routes (App Router). Each route folder has:
    <route>/page.tsx     server component: reads params, loads data in parallel, renders ui.tsx
    <route>/ui.tsx       client component: state, handlers and layout for that page
    components/          Reusable UI used on more than one page (catalogued in docs/COMPONENTS.md)
    context/             Toast and alert providers
    css/                 One stylesheet per feature area; design tokens live in globals.css
    preview/             /preview gallery that renders every component in isolation
  actions/             Server actions ("use server"), one file per feature; the only way pages read or write data
  lib/                 Framework-free helpers: formatting, email, reports, goal math, PDF, SSOT access
  db/
    schema.ts            Drizzle schema for the app's own tables
    ssotSchema.ts        Read-only view of the shared HSE-SSOT tables
    index.ts, ssot.ts    Database clients
  auth.ts              Microsoft sign-in (Auth.js); who the signed-in user is: src/lib/auth/currentUser.ts
  proxy.ts             Pre-launch password gate (see src/lib/siteGate.ts), then the sign-in check (or dev mode)
docs/
  COMPONENTS.md        Every shared component: props, variants, CSS
  STYLE.md             Code and CSS conventions
mockups/               Read-only design specs the pages were built from
```

### Conventions

- **Pages are thin.** `page.tsx` validates route params, fetches with `Promise.all`, and hands plain data to `ui.tsx`.
- **Server actions own the data.** UI never touches the database; it calls a function in `src/actions/` and refreshes.
- **Helpers are pure and shared.** Formatting (`formatHours`, `formatDate`, `fullName`), status rules and math live in `src/lib/` so every page shows the same thing.
- **Components take everything through props** and render alone with sensible defaults, so they can be reused anywhere and previewed in `/preview`.
- Code and CSS style rules are in [docs/STYLE.md](docs/STYLE.md).

### Not yet built

- **Pre-launch buttons.** "Send Email Now" and "Send Advisor Report Now" are test tools, marked `TODO` for removal before launch.
