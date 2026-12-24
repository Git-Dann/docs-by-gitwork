# Foundry by Gitwork

Foundry is the platform Gitwork runs its design-and-build agency on, and that other businesses can
use for their own. It runs at **[foundry.gitwork.co.uk](https://foundry.gitwork.co.uk)**.

There are two sides to it:

- **The app at `/app`**, for the team: clients and their wikis, documents and e-signature, Pulse
  production-readiness scans, people and HR, studio tools, and Dispatch, an AI assistant that
  works in the app and in Slack.
- **Public pages**: [`/production-ready`](https://foundry.gitwork.co.uk/production-ready) (the
  audit, with the free scanner), shared documents, client wikis, Pulse reports and the API
  reference at `/api-docs`. `/` goes to the portal login.

> **Working on this repo?** Read [`CLAUDE.md`](CLAUDE.md) (conventions and the module map),
> [`DESIGN.md`](DESIGN.md), [`docs/build-checklist.md`](docs/build-checklist.md) and, for any
> layout work, [`docs/mobile-playbook.md`](docs/mobile-playbook.md) before changing anything.
> New to the team? Start with [`ONBOARDING.md`](ONBOARDING.md).

## What's in it

| Product | Route | What it does |
|---|---|---|
| Foundry HQ | `/app` | Dashboard: Needs you, today's work, and cards into My work, Money, Starters and Analytics |
| Pulse | `/app/pulse` | Production-readiness scans of a site, a repo or an app, with ~600 checks, a score and fix suggestions |
| Portal | `/app/portal` | Clients, their teams, projects, meetings (Scribe), facts and decisions, and each client's wiki |
| Docs | `/app/docs` | Word-compatible documents (Press), the business suite of invoices and contracts, sharing, tracking and DocuSeal signing |
| Staff | `/app/staff` | People, developers, hiring and DevSignal |
| Backstage | `/app/backstage` | Leave, expenses, the team calendar and HR records |
| Studio | `/app/studio` | Brand assets: free-form canvas, social templates, app screenshots and app icons |
| Monitors | `/app/monitors` | Every client's uptime monitors and incidents |
| Dispatch | panel on every page · `/app/dispatch` | The assistant: answers from Foundry's records, Drive, Slack and code, within the asker's own permissions |
| My work | `/app/my-work` | Each person's private to-dos. Never sent to an AI |
| Platform | `/app/platform` | For Gitwork only: every business on Foundry, billing, support, suspension, export and deletion |

The full map, including which server module backs each route, is in
[CLAUDE.md §4](CLAUDE.md#4-module-map).

## Stack

- **Next.js 15** (App Router) · **React 19** · **TypeScript** (strict)
- **Tailwind CSS v4**, configured in `src/app/globals.css` (there is no `tailwind.config.js`)
- **Prisma** on **PostgreSQL 17** with **pgvector**
- **NextAuth** for sign-in; workspace API keys for the REST API and the MCP server
- **TanStack Query v5** on the client, **Zod** for every request body
- **Anthropic** by default for AI, with OpenAI and Gemini supported per business
- **Vitest** for unit, isolation and smoke tests; **Playwright** for browser smoke tests
- **Docker Compose** on a Fasthosts VPS in production, behind nginx with Let's Encrypt

## Getting started

You need **Node 26** (`.nvmrc`; `npm install` refuses any other version) and Docker for a local
database.

```bash
nvm use
npm install
```

Start a local Postgres with pgvector:

```bash
docker run -d --name foundry-db -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=foundry pgvector/pgvector:0.8.7-pg17-bookworm
```

Copy the example environment and fill in what you need:

```bash
cp .env.example .env
```

Call it `.env`: Next.js reads `.env.local` too, but the Prisma commands below don't.

The minimum is `DATABASE_URL`, `DIRECT_URL` (both pointing at the local database), `AUTH_SECRET`
(`openssl rand -base64 32`) and `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` for the first
sign-in. Everything else switches on one integration each: AI keys, GitHub, DocuSeal, SMTP,
Turnstile. Never point a local `.env` at production.

Build the vendored document editor, switch on pgvector (the push fails without it), create the
schema and start the app:

```bash
npm run build:editor
```

```bash
docker exec foundry-db psql -U postgres -d foundry -c 'CREATE EXTENSION IF NOT EXISTS vector'
```

```bash
npm run db:push
```

```bash
npm run dev
```

The app is at <http://localhost:3000/app>. The `/demo/**` pages need no database or sign-in, which
makes them the quickest way to look at most screens.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm run verify` | **The gate.** Editor build, Prisma client, `tsc`, ESLint, unit tests and the UI-standards audit. Needs no database |
| `npm test` | Unit tests (Vitest) |
| `npm run test:isolation` | Tests that prove one business can't read or write another's data, against a real Postgres |
| `npm run test:smoke` | Browser smoke tests against a running build |
| `npm run lint` | ESLint |
| `npm run audit:ui` | Static checks of field, layout and AI-cost standards |
| `npm run audit:dependencies` | `npm audit`, failing on high-severity production advisories |
| `npm run pulse:catalogue` | Records the Pulse check catalogue after adding or retiring a check |
| `npm run db:generate` | Prisma client only. Run it after pulling a schema change (the git hooks do too) |

⚠️ **Don't run `npm run build` with a live `DATABASE_URL`**: it runs `prisma db push` against
whatever database it is given. Use `npx next build` to check a production build.

## Quality and safety

Every pull request runs, in GitHub Actions:

- **verify**: typecheck, lint, unit tests, the dependency audit and the UI-standards audit
- **isolation**: cross-business data-isolation tests on the same Postgres image as production
- **smoke**: a production build, started and checked in a browser
- **CodeQL**: static security analysis (results in the Security tab)

Dependabot opens grouped dependency updates each week. A `pre-push` hook runs `verify` before a
push to `main`. See [`docs/build-checklist.md`](docs/build-checklist.md) for what each check covers
and what it can't.

Report a security problem privately: see [`SECURITY.md`](SECURITY.md).

## Deploying

**`main` is production.** A push to `main` builds a Docker image, pushes it to GHCR and deploys it
to the VPS in about six minutes. A release counts as deployed only once `/api/health?deep=1`
answers with its commit and a working database; otherwise the previous image is put back. There
are no preview deployments. Any branch can be put on a staging copy on request (Actions → Deploy
to staging, see [`docs/staging.md`](docs/staging.md)).

Branches merge into `main` by **squash merge only**. Scheduled jobs live in
[`deploy/crontab`](deploy/crontab), which every deploy installs. The production setup, secrets and
recovery are covered in [CLAUDE.md §2–3 and §23](CLAUDE.md#2-repo--deployment).

## Repository layout

```
src/
  app/            Routes: the app under (app)/app, public pages, and api/ (REST)
  components/     React components, grouped by product
  server/         Server-side logic, one module per domain; agents in <domain>-agents/
  lib/            Shared helpers used on both sides
  hooks/          TanStack Query hooks
prisma/           The schema
deploy/           Crontab and scripts run on the VPS
scripts/          Audits, catalogue tools and test runners
vendor/           Vendored apps: the Press editor and the Deck slide editor
docs/             Runbooks, plans, the change history (docs/history/) and legal pages
tests/            Browser smoke tests
```

## Documentation

- [`CLAUDE.md`](CLAUDE.md): conventions, module map, infrastructure, and the index of every `§N`
  change-history section
- [`docs/history/`](docs/history/): what changed and why, one file a month
- [`DESIGN.md`](DESIGN.md): design tokens, type and components
- [`docs/dispatch.md`](docs/dispatch.md), [`docs/care.md`](docs/care.md),
  [`docs/provenance.md`](docs/provenance.md), [`docs/foundry-os.md`](docs/foundry-os.md): product
  runbooks
- `/api-docs` on a running instance: the REST API reference
