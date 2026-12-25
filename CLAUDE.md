# Foundry by Gitwork — Claude Code Guide

## 🛑 STOP — READ THESE FIRST. MANDATORY, NO EXCEPTIONS.

**Read all five of these BEFORE you change, create, refactor or deploy anything.** Not skimmed.
Not assumed from an earlier session. Not inferred from the diff or the file you're about to open.
If you are about to touch this repo and haven't read them, **stop and read them now.**

| File | What it governs |
|---|---|
| **`CLAUDE.md`** (this file) | Project guide, conventions, module map, and the index to the change history |
| **[`docs/history/`](docs/history/)** | The change history itself — one file a month, numbers unchanged |
| **[`DESIGN.md`](DESIGN.md)** | The design system — tokens, type, components, spacing, radius |
| **[`docs/build-checklist.md`](docs/build-checklist.md)** | The quality gate: `npm run verify` and what it checks |
| **[`docs/mobile-playbook.md`](docs/mobile-playbook.md)** | **Mandatory** for any layout / responsive / spacing work |

There is no exemption for a small change. "It's a one-liner", "it's just copy", "it's only a
class name" and a request to move fast are **not** exemptions — most of the defects catalogued in
§30 and §31 arrived in exactly those disguises. This is enforced at session start by
`.claude/hooks/session-start.sh`, which prints these rules into every session (§32).

**Three hard rules that follow from the above:**

- **Name your chat to the convention** — `<Name> {{Product}}` / `{{Feat}}` / `{{Agent}}`. See
  **§32**. This is how work is tracked across the team; an untagged chat is invisible.
- **Run `npm run verify` before any PR**, and report what it actually printed. CI runs the same
  thing on every PR (§31), and a `pre-push` hook runs it for you on a push to `main`. Never call
  something verified that wasn't run. **Only `main` deploys to production** — straight to the
  Fasthosts VPS (§23), not Vercel. There is no staging and there are no branch previews (Vercel
  is retired, §2) — see `docs/build-checklist.md` §4 for what can be verified before merging.
- **Keep [`ONBOARDING.md`](ONBOARDING.md) current — in the same PR as the change.** It's the
  one-page handover new builders actually read, so a stale one actively misleads them. It is **not**
  a summary of this file; it only covers what someone needs in week one. Update it when you change:
  the **workflow or a gate** (`verify`, CI, the hooks), a **canonical route or the module map**, a
  **shared field/layout convention** it names, or when a **trap in its §4 list** is fixed or a new
  one is learned. Adding a feature does *not* require touching it — resist growing it into a second
  `CLAUDE.md`; its value is that it is short enough to be read in full.

---

---

## 1. Project Overview

**Foundry by Gitwork** is a design-and-build agency SaaS platform for the Gitwork team.
It serves two audiences simultaneously:

- **Public** — a Foundry marketing homepage at `/` (Gitwork branding, cream/Foundry design)
- **Internal** — a full platform app at `/app` for the Gitwork team to manage proposals,
  clients, developer hiring, AI project validation, user research, and client support

**Owner:** Dan Lindsay (dan@gitwork.co.uk) — Gitwork founder  
**Agency:** Gitwork (gitwork.co.uk)

---

## 2. Repo & Deployment

> **Vercel retired (Nov 2026).** `vercel.json` is gone, the middleware no longer treats
> `*.vercel.app` as a Foundry host, and there are no branch previews. Its builds had started running
> out of memory, it was wired to the stale Neon database, and nothing served production from it.
> The Vercel project was **paused and disconnected from GitHub on 20 Nov 2026**, so no push or PR
> builds there or gets a Vercel comment; it can be deleted when convenient. Neon is to be backed up
> once and deleted. Read every Vercel/Neon mention below as
> history. (`wedge-course-backend.vercel.app` is Big Wedge's own service, not ours: leave it.)
>
> **⚠️ INFRASTRUCTURE MIGRATED — July 2026.** Production **no longer runs on Vercel/Neon**. It now
> runs on a **Fasthosts VPS** (`194.164.127.222`) via **Docker Compose** — the Next.js app container
> + a self-hosted **PostgreSQL** container (with pgvector), behind a reverse proxy with a **Let's
> Encrypt** cert. `foundry.gitwork.co.uk` points at the VPS by an **A record** (managed in
> **Squarespace** DNS). **Push to `main` auto-deploys to the VPS** via GitHub Actions
> (`.github/workflows/deploy.yml`): build image → GHCR → SSH to VPS → `docker compose pull` +
> `prisma db push` + restart (~6 min). Vercel is still Git-connected and builds in parallel, but
> that's **vestigial** (DNS no longer points at it). The Vercel-specific details in this section
> (`vercel.json` build, Neon URLs) are **historical/rollback context** — Vercel + Neon are kept live
> as a fallback until decommissioned. **See §23 for the current setup.**

| Item | Value |
|---|---|
| GitHub repo | `Git-Dann/docs-by-gitwork` |
| Production host | **Fasthosts VPS `194.164.127.222`** — Docker Compose (app + Postgres). See §23 |
| Production branch | `main` — **auto-deploys to the VPS** via GitHub Actions (`deploy.yml`) once the Checks workflow passes on the commit (§435), ~12 min of checks then ~6 min. (Vercel retired Nov 2026) |
| Merge policy | **Squash-merge only** · merge & rebase-merge disabled · branches auto-delete on merge |
| Production URL | `foundry.gitwork.co.uk` |
| Vercel team | `dans-projects-7462374f` |
| Vercel project ID | `prj_u7FhnIWLk1xj5pHtAaApEnshLZfS` |
| Vercel project name | `foundry-by-gitwork` |
| Also aliases | `foundry-by-gitwork.vercel.app`, `docs-by-gitwork.vercel.app` |

### Branch, merge & deploy workflow

**`main` is the production branch — every push auto-deploys once CI passes (§435)**, now to the **Fasthosts VPS** via
GitHub Actions (`.github/workflows/deploy.yml`, ~6 min), not Vercel (§23). The squash-merge
discipline below is still worth keeping for a clean, readable history:

- **Squash-merge only** — merge commits and rebase-merge are disabled. Each PR lands as a
  single commit on `main`, titled with the PR title (which becomes the Vercel deploy label).
- **Auto-delete head branches on merge** — merged branches are removed automatically, so they
  don't accumulate.

Rules of thumb:

- **Small fixes** → commit directly to `main` with a clear [Conventional Commit](https://www.conventionalcommits.org)
  message (`fix:`, `feat:`, `chore:`, `docs:` …). That message is what appears in the Vercel
  deploy feed — make it descriptive.
- **Features** → branch (`feature/...`), open a PR, let it **squash-merge**. One feature →
  one clean deploy line.
- **Syncing a feature branch with `main`** → **rebase** (`git fetch && git rebase origin/main`).
  Do **not** `git merge main` into the branch and push that merge onto `main` — merge commits
  like *"Merge origin/main into feature/x"* land on production as unreadable deploys. (This was
  the single biggest source of deploy-feed noise before it was cleaned up in June 2026.)
- **Stay tidy** → prune stale worktrees (`git worktree prune`) and don't leave dozens of
  abandoned branches around. Auto-delete handles remote branches post-merge.

### Branch history (resolved Nov 2026)

`main`'s history was re-rooted in July 2026 and then reattached (§33): its root is `bd8d7145`
(2026-03-11), so the old lineage is in `main` again. On 19 Nov 2026 every old branch was cleaned
up: each one was either already in `main` or had its tip tagged first (`archive/branch/<name>` for
GitHub branches, `archive/local/<name>` for local ones), and each tag was checked against the
branch's commit before the branch was deleted. To bring one back:
`git push origin archive/branch/<name>^{commit}:refs/heads/<name>`.

⚠️ Before deleting a branch, check `git merge-base --is-ancestor <branch> main`. A squash-merged
PR's branch is NOT an ancestor (its commits differ from the squash), so tag it first.

### Git hygiene — prevent object store corruption

Claude Code creates a worktree per session. Without maintenance, accumulated worktrees and stale
local `claude/` branches cause pack-file corruption (missing delta bases, orphaned commit objects)
that breaks `git gc`, `git prune`, and `git fsck`. This happened in June 2026 and required a full
mirror clone to repair — and that repair is what orphaned the history described above, so treat
the recipe below as a last resort, not routine maintenance.

**Run periodically** (every few sessions, or when > ~5 active worktrees):

```bash
# From the MAIN repo directory (not a worktree):
git worktree prune
git branch | grep claude/ | xargs git branch -D 2>/dev/null || true
git gc --prune=now
```

> ⚠️ That `git branch -D` line deletes `claude/` branches with no check. Before deleting any other
> branch, local or remote, tag it unless it is already in `main` (see "Branch history" above).

**If `git gc` fails** with "bad tree object" or "unable to read [sha]":
1. **Do NOT use `--depth=20`** for repair — shallow clone packs have their own missing bases.
2. Do a full mirror clone: `git clone --mirror https://github.com/Git-Dann/docs-by-gitwork.git /tmp/repair`
3. Copy ALL pack files: `cp /tmp/repair/objects/pack/*.{pack,idx} .git/objects/pack/`
4. Remove temp: `rm -rf /tmp/repair`
5. Retry `git gc --prune=now`

**Build safety:** `vercel.json` runs `prisma db push` **without** `--accept-data-loss` on every
build. Never re-add it: it let any preview branch silently mutate the shared production database.

⚠️ **Schema-change footgun (learned the hard way, June 2026 — PR #189).** Prisma's safety check
is *all-or-nothing per push*. If your schema diff contains anything Prisma deems potentially
data-losing — even something benign like a removed column on a sibling table — the **whole sync
is skipped, additive parts included**. So a "purely additive" PR (new table, new column with a
default) can still fail to apply to prod if the schema also carries an unrelated pending drop
from an earlier commit. The Prisma client generates fine and TypeScript compiles, but the live
DB never gets the column → `upsert()` calls fail at runtime with *"the column does not exist
in the current database."*

⚠️ **A new `@unique` is refused even on a brand-new, all-null column** (Oct 2026, §87). Prisma
counts any added unique constraint as possible data loss, so `Candidate.memberId @unique` blocked
the whole deploy of #739 while the old image kept serving. Enforce one-per-parent in code and use
`@@index` instead, or add the constraint by hand first. A scratch Postgres loaded with production's
schema reproduces the refusal exactly; run `prisma db push` against it before merging.

When shipping a schema change, **before merging**:

1. Run `git diff origin/main -- prisma/schema.prisma` and look for anything dropped — columns,
   tables, enum values, indices, FKs. If everything's purely additive *and* main's schema
   matches prod, the build will apply it cleanly.
2. If there's ANY drop/rename in the diff (yours or pending from earlier), it won't apply via
   the build. Two options:
   - **(a)** Apply manually first: pull the prod `DATABASE_URL`, run
     `DATABASE_URL=… DIRECT_URL=… npx prisma db push --accept-data-loss` from your machine.
     Verify before merging.
   - **(b)** Switch this PR to proper Prisma migrations (`prisma migrate dev` locally to
     generate the SQL, commit the migration file, the build runs `migrate deploy`). Heavier
     setup but reproducible. Recommended once schema changes are frequent.

In emergencies (prod broken because a schema-using route is crashing), option (a) is the
fastest fix — it took ~10 seconds during the PR #189 incident.

---

## 3. Environment Variables

> Since the July 2026 migration (§23), production env lives in the **VPS `.env`** (loaded by Docker
> Compose), **not** Vercel. `DATABASE_URL`/`DIRECT_URL` both point at the compose-internal Postgres
> (`…@db:5432/foundry?sslmode=disable`). The **VPS `.env`** is the source of truth for live values;
> `docs/fasthosts-secrets-recovery.md` documents where each secret comes from (no live values). The
> block below is the original per-var reference (Neon URL examples are historical).

For local dev, create `.env.local`:

```bash
# Neon PostgreSQL — two URLs required (Vercel connection pooling)
DATABASE_URL="postgresql://[USER]:[PASSWORD]@ep-[NAME]-pooler.[REGION].aws.neon.tech/[DBNAME]?sslmode=require"
DIRECT_URL="postgresql://[USER]:[PASSWORD]@ep-[NAME].[REGION].aws.neon.tech/[DBNAME]?sslmode=require"

# AI — Anthropic is default, others optional (configurable per workspace in Settings)
ANTHROPIC_API_KEY=""
OPENAI_API_KEY=""      # optional
GEMINI_API_KEY=""      # optional

# API auth — gates all /api/ routes (except /api/health)
API_KEY=""             # never NEXT_PUBLIC_API_KEY: no longer accepted (§353). Unset = only sessions/workspace keys work

# GitHub — required for Pulse repo scans. Read only: Pulse never writes to a repo (§470)
GITHUB_TOKEN=""        # PAT with repo + metadata read permissions

HEADLESS_BROWSER_LIMIT="" # optional: how many browsers may run at once in one process. Default 6 (§500)

# Encryption — used by the client onboarding flow to encrypt bank details
# at rest (AES-256-GCM via src/lib/encryption.ts). Generate with:
#   openssl rand -base64 32
ENCRYPTION_KEY=""      # 32-byte base64 secret
```

> **Care analytics tokens are NOT env vars.** Each Care client's product-analytics API
> token is stored per-connection (on the `AccountConnection.scraperConfig`), set in the
> Care **Connectors** tab via the "Analytics API" connector — see §15.

---

## 4. Module Map

The sidebar uses different labels from the URL routes — mapping below.

> **Use the canonical route in anything new.** Four modules have both a canonical short path and a
> legacy one, and `MODULE_PATHS` in **`src/server/auth/module-gate.ts`** is the source of truth — it
> labels them exactly that way (it moved out of `src/middleware.ts` in July 2026 so it could be
> unit-tested; see §33). Both resolve, so the legacy paths are safe in old links, but new code, new nav
> entries and new deep links use the canonical column.
>
> | Canonical | Legacy (still resolves) |
> |---|---|
> | `/app/portal` | `/app/clients(/[slug])` → `next.config.ts` redirect (§371) |
> | `/app/care` | `/app/support/**` → query-translating `redirect()` page stubs (§42.16) |
> | `/app/staff` | `/app/code` and `/app/codeclear/**` → `next.config.ts` redirects (§371), except `/app/codeclear/archived`, a page stub (§87.1) |
> | `/app/docs` | `/app/proposals/**` → `next.config.ts` redirects (§371) |
>
> **Legacy /app paths are `next.config.ts` redirects** (`LEGACY_APP_REDIRECTS`, §371): temporary
> (307), query string carried across, run before the middleware so only the new page is gated.
> A `redirect()` page stub stays only where config can't do the same thing: `/app/support/**`
> (translates its query), `/app/codeclear/archived` (its target has its own query),
> `/app/messages/[id]` (a live notification link, id → `?open=`). `MODULE_PATHS` keeps the legacy
> prefixes on purpose. `src/__tests__/legacy-app-redirects.test.ts` fails if an old path stops
> landing on a real page in one hop, or lands somewhere less gated.
>
> Note the **server module name is a third thing again** and doesn't match either: Portal →
> `clients`, Care → `support`, Code → `codeclear`, Docs → `proposals`. The `Server module` column
> below is the one to trust for imports.

| Sidebar label | Route | Server module | Description |
|---|---|---|---|
| **Foundry HQ** | `/app` | — | Dashboard overview. `/app/projects/[slug]` hangs off it (project detail; `app-shell.tsx` deliberately highlights HQ for it) |
| **Pulse** | `/app/pulse` | `src/server/pulse*.ts` + `pulse-agents/` | AI project validation — the checks in `checks-registry.ts`, grouped into issues with plain-words guidance (`src/lib/pulse-issues.ts`), a site and its code in one scan (`pulse-lite/combined-scan.ts`), an optional AI code review that never touches the score (`src/server/pulse-review/`), continuous monitors. A scan's **Handover** tab maps the product and says what to work on (`src/lib/pulse-map/`), **To do** on the Pulse home does it across projects (`src/lib/pulse-work.ts`), findings carry **ready-made fixes** (`src/lib/pulse-fix-kit/`) and pictures (`src/server/pulse-evidence/`), Pulse measures speed itself (`src/server/pulse-speed/`), and **journeys** walk a real task on a schedule (`src/server/pulse-journeys/`). See §475, §476 and §477. Also hosts the optional **Study** research tool (no longer a top-level module — see §26) |
| **Provenance** (lab) | `/app/provenance` | `src/server/provenance/` | Attestation layer — strikes a **Countermark** from a completed Pulse scan: a frozen, digest-and-seal-verified certificate of what a piece of software was found to be, what could **not** be established, and how long the mark is valid for. Public certificate at `/countermark/[token]` (no auth, noindex). **No sidebar item** — entry point is Settings → Labs (§4a) while it's an experiment. Gated by the **admin-only `provenance` feature perm** (default-off, NOT a module id — see §38); issuing/revoking is the separate high-risk `provenance.issue`. See §38 + `docs/provenance.md` |
| **Platform** | `/app/platform` | `src/server/platform/` | Gitwork's console of every business on Foundry: add a business, see what each one has (§270–§274). **No sidebar item since §276** — reached from **Settings → Labs**, where the row shows only to platform admins (`User.isPlatformAdmin` or the seed list in `src/server/platform/admin.ts`). The gate is the page itself (`notFound()` on a live `isPlatformAdminUserId` read) and `requirePlatformAdmin` on every `/api/platform` route; a workspace Super Admin is not enough. In `UNGATED_APP_PREFIXES` so no external role reaches it. **Demo Co** (§366): a demo business made, opened and reset from its console (`src/server/platform/demo-workspace.ts`); every demo seed route writes there, never into Gitwork. The same panel finds what the old seeds left in other businesses, by exact seed fingerprints, and removes it after a preview (§367, `demo-cleanup.ts`). **Suspend / Lift** (§368): a business's overview suspends it with a reason (platform admins only see it), audit-logged; `Workspace.suspendedAt` then refuses it everywhere the workspace gate runs and its members see one "This business is suspended" page. Gitwork can never be suspended; Demo Co needs an extra tick. **Export and delete** (§369): a business's Data section downloads everything it holds as a zip and deletes it (typed slug; never Gitwork or Demo Co; only once suspended and after an export from the last 24 hours), with the tables worked out from the schema in `src/server/platform/workspace-scope.ts` |
| **Staff** (was Code) | `/app/staff` · Developers `/app/staff/developers` · Hiring `/app/staff/hiring/**` (legacy `/app/code`, `/app/codeclear/**` redirect) | `src/server/codeclear*.ts` | People, developers, and Hiring (overview, pipeline, DevSignal). See §87.1 for the path map. ⚠️ `/app/staff/hiring/devsignal` must stay ahead of `/app/staff` in `MODULE_PATHS`, or admin-only DevSignal regates onto the staff-inherited `codeclear` module |
| **Studio** | `/app/studio` | `src/server/studio-templates.ts` · `studio-brand.ts` · `studio-drive.ts` (drawing is client-side; `/api/studio/webfont` serves a client's brand font same-origin for export) | Brand asset studio — four modes (`studio-root.tsx`): **Canvas** (`canvas/`), **Social** (`templates/`), **App Screenshots** (`screenshots/`) and **App Icons** (`icons/`), each exported client-side (html-to-image + fflate). **Canvas** is the free-form, Canva-style editor (the default mode): templates to start, then direct on-canvas drag / rotation-aware resize / rotate / inline-text edit of free layers (text · image · shape), undo/redo, snapping; its transform maths is pure + unit-tested in `canvas/geometry.ts`. Pulls a selected client's design system — real fonts (embedded via the webfont route), logos and palette — as the brand baseline (`brand.tsx`, `src/lib/studio-fonts.ts`, `src/lib/contrast.ts`). **Back in the sidebar since Dec 2026** (module permission id `studio`; Admin/Super-Admin by default, grantable). Its extra tools are separate **Settings → Labs** entries: **Demo builder** (`/app/studio/demo`, `demo-builder.tsx`) and **Costing** (`/app/studio/costing`, `costing/`, Super-Admin-gated at the page like Money). The `/app/studio` prefix gate covers all three. **Save to Drive** (§408) sends what Download makes to the client's Drive folder, in `Creatives / Social` (or `Social` at its top, made when missing), with the person's own Google sign-in; shown only when the client has a Drive folder linked. **Over MCP** (§407): `src/server/mcp/studio-tools.ts`, the brand built on the server from `studio/brand-core.ts` |
| **Docs** | `/app/docs` · Press `/app/docs/press(/[id])` | `src/server/proposals.ts` · `documents.ts` · `document-analytics.ts` · `documents-load.ts` · `documents/child-writes.ts` | **Two** editors behind one library — it was three until Grid was parked (§247). **Blocks** — the registry-driven section builder (proposals + SLA/SOW/MSA/NDA/CO/DSA): costing, timeline, markdown rich text, split-screen live preview, tokenised public share (`/docs/[token]`), e-sign, comments, versions, AI authoring, **link tracking + analytics** (`/app/docs/analytics`). **Press** — Word-compatible `.docx`, a `DocumentType` whose content is a file rather than sections, on the `DECK` precedent, saved through `/api/documents/[id]/file`. **Business suite** (§337, Admin and Super Admin only) — 24 Press templates (invoices, quotes, contracts, letters, delivery documents) written from the workspace identity and the client record: `src/lib/press-suite.ts` + `src/server/documents/press-suite/`. A shared Press document opens read-only at `/docs/[token]` with per-page and link-click tracking; the per-page view is Admin+ (§338). **New Document opens the Press gallery (§341)**: a blank Press document or a deck for everyone, the suite for Admin+; **Blocks documents can no longer be created from the UI**, but existing ones still open. Bank details and payment terms for invoices live in Settings → Documents → Bank details, Super Admin, encrypted on `Workspace.billingDetails` (§340). **Insert → Signature** writes DocuSeal text tags into a Press document and the toolbar's **Sign** sends the .docx itself through DocuSeal (`/api/documents/[id]/press-sign`); **Insert → House** blocks and **Check** follow the Gitwork design system (§344). ⚠️ **`GRID` is still a `DocumentType` and `Document.gridDoc` is still a column**, deliberately: the editor, Univer and the wrapper are gone, but the shape stays so Grid can come back without a migration. Nothing reads or writes `gridDoc` today. `/app/proposals/*` are redirect stubs (see §16) |
| **Portal** | `/app/portal` (legacy `/app/clients`) | `src/server/clients.ts` · `meetings.ts` | Client management + detail pages, incl. **Scribe** AI meeting notes per-client (no sidebar item — see §14). **Facts and decisions** (§374): a card on the client page listing what was agreed and learned, pulled by the `client-facts` cron (`src/server/client-facts/`) from the client's meetings and request threads, one light-tier call per source; read by Dispatch's `client_facts` and the MCP's `get_client_facts`, priced lines only for those who can see money. **Client work** (`/app/portal/client-work`, `src/server/client-work.ts`, §482): what's late, stuck or waiting across every client the caller can open; from Portal's header and ⌘K. Recordings from the **Foundry OS** phone arrive as private, client-less `FOUNDRY_OS` meetings through `/api/os/v1` (`src/server/os/`, `docs/foundry-os.md`, §230). `/app/clients(/[slug])` are redirect stubs — they were a live, degraded second copy missing the tasks/wiki/design-system children |
| **Care** | `/app/care` (legacy `/app/support` → redirect stub) | `src/server/support.ts` | Client support ops: one UI since Nov 2026 (§42.16, §149). ⚠️ **Screens hidden since Dec 2026 (§277)**: `CARE_UI_VISIBLE` in `src/lib/care-links.ts` is `false`, so `/app/care` redirects to HQ and every entry point is gone; connectors, API and MCP tools still run, and so does `support-sync` (the client wiki's Support page and the monthly client report read what it brings in). `care-digest` and `embed-conversations` are paused while it is hidden (§362) and resume when the flag flips back. Every `/app/support/**` path is a redirect stub. Conversations · Reports · Automation · Channels & settings per client. Operator runbook: `docs/care.md` |
| **Analytics** | `/app/analytics` | `src/server/analytics/` | Delivery, output & AI usage. Super Admin — gated by the page itself (`notFound()` on a live DB role read), not by `MODULE_PATHS`. **No sidebar item since Aug 2026** — a card in HQ's header (§282) |
| **Money** | `/app/money` | `src/server/money.ts` · `money-deals.ts` · `src/lib/money-press.ts` | Revenue under contract, still to bill, won, pipeline, recorded deals (§141). Press quotes are deals and Press invoices are a separate Billing card, never revenue (§363). **Super Admins + `clients.viewFinancials` only**, checked by the page (404) and `/api/money` (403); in `UNGATED_APP_PREFIXES` because Siân holds the permission without Portal. **No sidebar item** — a card in HQ's header (§282) |
| **Starters** | `/app/starters` | `src/server/starters*.ts` | Prompt→production library. **Everyone inside the business opens, copies and downloads (§289)**; guests never. Adding, editing, duplicating and deleting is the grantable `starters.manage` (Settings → Roles), and always a Super Admin: `canUseStarters` / `canEditStarters` in `effective-user.ts`, with `/app/starters/new` and `/recipes` checked in `middleware.ts`. The Curator stays Super Admin (`canManageStarters`). **No sidebar item since Aug 2026** — a card in HQ's header (§282) |
| **My work** | `/app/my-work` | `src/server/my-work.ts` | Each person's own to-dos and lists, **private to their owner** (§282): `MyWorkItem` / `MyWorkList`, never a `Task`, so nothing client-facing can carry them. Every query is scoped to `userId` + `workspaceId`; guests and "view as" are refused; a test fails if any other file reads the tables. Unsorted (was Inbox, §372) · Today · Upcoming · lists, as List, Board or Calendar (behind an icon switch, §290); options as chips on an opened item; quick add (`src/lib/my-work/quick-add.ts`), repeats, "Make it a client task", and the person's assigned client tasks shown alongside (read only). **No AI ever reads it** (§291: Dispatch's `my_todos` is gone, and a test fails if anything but its own routes and Slack `/desk` imports `src/server/my-work.ts`); Slack `/desk` adds to it, and it replaced the Desk clipboard (§283). Commitments accepted from Needs you land here (§365). **Foundry for Mac's to-do list is My work (§370)**: its `/api/backstage/commitments*` routes keep their contract and read and write My work through the Mac functions in `my-work.ts` (`src/lib/my-work/mac-todo.ts` translates; Mac-only fields live on `extras`), and the old Commitments to-dos move in once, on first read. Those routes are the only other importers the privacy test allows. **No sidebar item**: a card in HQ's header, the Desk drawer and ⌘K. In `INTERNAL_ONLY_PREFIXES` |
| **Social** | `/app/social` | `src/server/social.ts` · `social-writer.ts` · `src/lib/social/` | Each person's own LinkedIn planner (§444): posts written from the facts on their profile, each with one image or a carousel (up to 10 pages), to copy, download or open in LinkedIn. **Foundry never posts anything.** Drafts live in the browser until saved; a saved post is its words, and the images are drawn in the browser from them (`src/components/social/draw.ts`), never stored. Your own planner, or any colleague's for a Super Admin only (`plannerOwner`, §473); everyone on the team can write with AI, up to a daily limit without `ai.generate` (§471). The next post sits at the top with a guide for posting it, there's a calendar, and a post due shows in Needs you, to its owner only (§451). The writer reads only the profile's facts: never My work, meetings or client facts. ⚠️ The repo is public: people's posts and facts go in the database, not in code. **No sidebar item**: a card in HQ's header and ⌘K. In `INTERNAL_ONLY_PREFIXES` |
| **Recordings** | `/app/recordings` | `src/server/recordings.ts` · `recordings-ask.ts` · `src/server/os/` | Your own phone recordings, from Foundry OS or the Foundry apps (§449, §491): the audio for 30 days, transcript with speakers you can name (§465), summary, decisions, action items. Private to the recorder, Super Admins included, until they file one under a client. No "view as" |
| **Handbook** | `/app/handbook` | `src/server/handbook*.ts` | How the business works, written down. Everyone inside reads what's published (`canReadHandbook`); drafts, archived articles and every write are Admin+ (`canManageHandbook`, enforced in `/api/handbook`). Built-in articles: text in `handbook-bodies.ts`, titles in `handbook-catalog.ts`; after editing one, bump `HANDBOOK_SEED_VERSION` and run `npm run handbook:shipped`. One edited in the app keeps its text (§488) |
| **Templates** | `/app/templates` | `src/server/proposals.ts` | Document templates. Linked from the Docs workspace; gated on `proposals` since July 2026 |
| **Study** (tool) | `/app/study` | `src/server/study*.ts` + `study-agents/` | AI user research — multi-agent persona interviews, synthesis, reports. **No sidebar item** — surfaced as an optional tool inside Pulse (see §26). Routes/API/models unchanged at `/app/study` · `/api/study` |
| **Monitors** | `/app/monitors` | `src/server/wiki-monitor-board.ts` (`loadMonitorBoard`) | Every client's uptime monitors and open incidents on one page. The monitors themselves still live in each client's wiki. Gated by the `monitors` module perm: Staff + Admin by default, granted per developer. Internal-only (no guests). See §108 |
| **Backstage** | `/app/backstage` | `src/server/backstage.ts` + `backstage-holidays.ts` | Internal Gitwork ops umbrella — v1 covers staff leave booking + expenses tracking + staffing alerts on HQ. Future tools slot in as `/app/backstage/<slug>`. **Commitments** (`/app/backstage/commitments`, `src/server/commitments.ts`) finds promises and suggests them; since §370 its to-dos are My work, so the page shows a count and Open My work, not a second list |
| **Settings** | `/app/settings` | — | AI provider config, rate card, workspace branding. `/app/settings` itself redirects to `/app/settings/account` (next.config.ts) |
| **Dispatch** (feature) | `/app/dispatch` · `/knowledge` · `/library` · `/tuning` | `src/server/dispatch/` · `src/lib/dispatch/page.ts` | Dispatch's own page (§371): **Settings** (the switch, AI spend and budget, Slack health), **Knowledge base** (§244), **Library** (§245), **Tuning** (Tune Dispatch, §304–§325; `?view=tests` opens on Test questions). Was a Settings row (§250); the old `/app/settings/dispatch|knowledge|library|tuning` URLs redirect here with their query. **Super Admins only**, checked by the page on a live DB role read, as the Settings row was; gated on Portal in `MODULE_PATHS` and the workspace-module map (Dispatch reads the client book; `/api/dispatch` is Portal's too, §355). **No sidebar item**: reached from the Settings rail's Dispatch row (now a link out), the AI spend card, a cog in the Dispatch panel's header and ⌘K. The assistant itself is still the panel every page opens; there is no full-page chat. **One brain (§375)**: the Foundry OS phone assistant reads and writes the same `DispatchMemory` rows, and Dispatch, the MCP and the phone share one `search_knowledge` (`src/server/knowledge/ask.ts`); `search_project` is retired |
| **Proof** | `/app/proof` | `src/server/proof.ts` | Document sign-off workflow — currently **hidden from nav** (commented out in app-shell.tsx) |
| **Rate Card** | `/app/settings` (tab) | `src/server/rate-card.ts` | People rates used in proposal costing |

**Public pages (outside /app):**

> **The agency marketing pages are gone (July 2026).** `/products`, `/products/[slug]`,
> `/pricing`, `/company` and `/customers` duplicated gitwork.co.uk — which is the site that
> links *here* — and were removed along with the whole of `src/components/marketing/`, their
> only consumer. They 308 to gitwork.co.uk, except `/pricing`, which is Foundry's own pricing page
> again since §422 (its redirect was removed in §426: a redirect hides any page at the same path,
> and `src/__tests__/redirects-shadow.test.ts` now fails if one does). `/design-system` went too:
> a stale, indexable HTML mirror of `DESIGN.md` with zero inbound links.

| Route | Description |
|---|---|
| `/` | **307 → `/portal/login`.** A platform landing page briefly lived here to win the ~49 SEO/AEO/Trust checks that parse `/`'s HTML, but the portal login is the intended front door, so it was reverted. Because a scan FOLLOWS the redirect, `/portal/login` is the page that gets graded — which is why it carries a footer, `<main>`, Organization/WebSite JSON-LD and the company/VAT disclosure. Put scan-facing scaffolding THERE, not here |
| `/legal` · `/privacy` · `/terms` · `/cookies` · `/security` | **308 → the gitwork.co.uk equivalent** (`next.config.ts`). One set of company policies, owned where the rest of the public content is owned — Foundry hosted its own briefly in July 2026 and they were removed pending legal review. The login footer links these relatively and should keep doing so, but **the trap this note used to describe is gone (Aug 2026)**: `privacy_policy`/`terms_of_service` no longer demand a literal `href="/privacy"` with the closing quote. They now match the path segment anywhere inside an href, so a locale prefix (`/gb/privacy`), a trailing slash, an absolute URL, a query/fragment and non-English paths all count. The old exact match falsely accused **every internationalised site** of having no privacy policy — it was Pulse's top finding on stripe.com, which links `href="/gb/privacy"`. The 65-point hard cap also no longer exists: score v3 (`score-breakdown.ts`) caps only on `target_content_accessible`. See `pulse-checks/__tests__/legal-link-detection.test.ts`. |
| `/production-ready` | **THE public marketing page (§251)** — Gitwork's production-readiness audit, with the free scanner inline. Static, and the only page in the sitemap at priority 1. All copy lives in `src/app/production-ready/content.ts`, which also generates `/production-ready.md` (Markdown twin), the page's JSON-LD, `/llms.txt` and `/llms-full.txt`. Nothing on it may be invented: a test fails on testimonials, ratings or unsourced numbers. `/production-ready/book` 307s to the configured booking URL |
| `/foundry/legal/<slug>` · `/foundry/legal/privacy-choices` · `/foundry/legal/privacy-request` | **Foundry's own** legal pages (§425), separate from the agency's at gitwork.co.uk (the five redirects above stay). Markdown in `docs/legal/*.md`, rendered at build time; the list is `LEGAL_DOCUMENTS` in `src/lib/legal.ts`, and a Draft banner shows until `LEGAL_REVIEWED` is true. ⚠️ `.dockerignore` excludes `docs/`, with `!docs/legal/*.md` let back in: drop that line and the image build fails. `docs/legal/internal/` is never published. In the sitemap |
| `/pulse-overview` | **308 → `/production-ready` since §370** (`next.config.ts`; anything under it too). It was an internal Pulse pitch page, noindex since §251, saying what `/production-ready` says. The page is deleted. `'self'` stays in `/embed/pulse`'s `frame-ancestors` for the other same-origin previews (`/app/pulse/embed`, `/demo/pulse-embed`) |
| `/embed/pulse` | Embeddable scanner widget. **External contract** — allow-listed for gitwork.co.uk in `next.config.ts` and the only route exempt from the baseline security headers. Do not touch without checking the live embed |
| `/api-docs` | REST API reference. Linked in-app from Settings → API |
| `/report/[token]` · `/docs/[token]` · `/sign/[token]` · `/onboarding/[token]` · `/timeline/[token]` · `/brand/[token]` · `/wiki/[slug]` · `/vet/[token]` · `/connect/[token]` (a client connecting their Jira, §193) | Client & candidate deliverables — the URL token is the credential. All noindex, all disallowed in `robots.ts` |
| `/demo/**` | The white-labelled sales demo (37 pages; the hub lists the main ones). Public by design, noindex, **fully mock** — no demo page imports Prisma or any server module |
| `/edge` | Corsair Xeneon kiosk board. Session-gated, chrome-free, dark-forced. Entry point now lives in **Settings → Labs** (§4a) rather than a top-level route, per the rule below |
| `/guidelines` | The Gitwork brand guidelines as a 16:9 deck (§91). Session-gated like `/deck`, forced light, reached from Settings → Labs |
| `/deck` | Deck slide editor shell (static, `public/deck/index.html`, rewritten in `next.config.ts`). Session-gated. **Do not move it** — four vendored files test `location.pathname.startsWith('/deck')` and a Next rewrite does not change `location.pathname`; `foundry-doc.ts` uses that test to select DOCUMENT MODE, so `/app/deck?doc=` would boot an empty file-mode deck and stop saving |
| `/canvas` | Canvas artwork tools shell (static, `public/canvas/index.html`, rewritten in `next.config.ts`). Session-gated like `/deck`. Built from `Git-Dann/canvas` — see §63. Reached from Settings → Labs |
| `/app/pulse/[scanId]/report` | Printable Pulse report (in-app) |

### 4a. Where a surface belongs

`/app/<name>` is for a **main product** — its own sidebar item and module permission.
Anything else gets an entry point, not a namespace:

- **A feature that needs a whole page** (My work, Money, Dispatch's settings, §371) → its own
  `/app/<name>` with **no sidebar item**, reached from where people already look for it (an HQ
  card, a Settings rail row that links out, ⌘K), and a gate decided on purpose in `MODULE_PATHS`
  or the allow-lists.

- **A feature of a product** → surfaced inside that product. Decks are made in Docs
  (+ New → Deck); Study sits inside Pulse; Scribe is a panel on the client detail page.
- **An experiment or internal-only surface** → **Settings → Labs**
  (`src/components/settings/labs-panel.tsx`, Super Admin). `/edge` is the first entry. The
  Platform console is there too (§276), in a group only platform admins see: the Settings rail
  was already at its 15-row cap, and a Labs entry needs no new route or section.
- **A second internal tool** → under Backstage, never a new top-level item (§10).

---

## 5. Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16, App Router, React 19, TypeScript |
| Styling | Tailwind CSS v4 (CSS-first, no tailwind.config.js) |
| Database | Self-hosted **PostgreSQL** (Docker container, pgvector) · Prisma ORM. *Was Neon — migrated July 2026, §23; Neon kept for rollback* |
| AI | Anthropic SDK (`@anthropic-ai/sdk`) + OpenAI-compatible SDK for multi-provider |
| Data fetching | TanStack React Query v5 — hooks in `src/hooks/`. Failed reads retry once, failed writes never do unless the hook says why (§463) |
| Validation | Zod — all schemas in `src/server/validators.ts` |
| Drag & drop | @dnd-kit/core + @dnd-kit/sortable |
| PDF | pdf-lib |
| Deploy | **Docker Compose on a Fasthosts VPS** (§23). *Was Vercel — kept live read-only for rollback* |

---

## 6. File Structure

```
src/
  app/
    page.tsx                      ← PUBLIC: Marketing homepage (Foundry design, Gitwork logo)
    layout.tsx                    ← Root layout (fonts, metadata, providers)
    globals.css                   ← Global styles (Tailwind v4, @layer base/components/utilities)
    (app)/app/                    ← All platform app routes (wrapped in AppShell sidebar)
      page.tsx                    ← Foundry HQ dashboard
      pulse/                      ← Pulse pages
      staff/                      ← Staff pages (was codeclear/: one stub left, the rest are next.config redirects, §371)
      docs/                       ← Docs pages (proposals/ is gone: next.config redirects, §371)
      docs/press/                 ← Press (.docx) editor (§194; Grid parked, §247)
      portal/                     ← Portal / Client pages (clients/ is gone: next.config redirects, §371)
      care/                       ← Care pages (support/ is redirect stubs only, §149)
      study/                      ← Study pages
      proof/                      ← Proof pages (built, nav hidden)
      settings/                   ← Settings page (Dispatch's tabs moved to dispatch/, §371)
      dispatch/                   ← Dispatch's page: settings, knowledge base, library, tuning (§371)
    api/                          ← REST API routes (all gated by middleware)
      pulse/scans/                ← Pulse scan CRUD + run/stream/cancel/share
      pulse/monitors/             ← GitHub monitors CRUD
      study/studies/              ← Study CRUD + plan/run/stream
      support/clients/            ← Care client/ticket/conversation CRUD
      codeclear/candidates/       ← CodeClear candidate CRUD + GitHub analysis
      proposals/                  ← Proposal CRUD + costing/timeline/export
      documents/[id]/file/        ← GET/PUT the Press bytes (§194; Press-only since §247)
      proof/                      ← Proof document CRUD + analyse
      clients/                    ← Client CRUD
      rate-card/                  ← Rate card CRUD
      settings/                   ← AI integrations + model settings
      report/[token]/             ← Public shareable report
      badge/pulse/[token]/        ← Public Pulse-score badge SVG (same shareToken; §38)
      webhooks/github/            ← GitHub webhook for Pulse monitors
      dev/seed-demo/              ← Dev: seed Pulse demo data (into Demo Co, §366; bodies in src/server/demo-seeds/)
      dev/seed-study-demo/        ← Dev: seed Study demo data (into Demo Co, §366)
      health/                     ← GET /api/health (public, no auth)
    report/[token]/               ← PUBLIC: shareable scan report
    api-docs/                     ← PUBLIC: REST API reference

  server/                         ← Server-side business logic (imported by API routes)
    bootstrap.ts                  ← ensureBaseRecords() — creates default User/Workspace
    validators.ts                 ← All Zod input schemas
    pulse.ts                      ← Pulse CRUD, getPulseScan, scan management
    pulse-scan.ts                 ← Core scan engine (150+ checks, ~3200 lines — DO NOT split yet)
    pulse-ai.ts                   ← AI model routing, getMockAnalysis fallback
    pulse-agents/
      orchestrator.ts             ← Coordinates scan phases
      browser-agent.ts            ← Headless browser / rendered HTML checks
      code-agent.ts               ← GitHub repo analysis
      deploy-agent.ts             ← Deployment / infra checks
      monitor.ts                  ← GitHub webhook monitors, triggerMonitorScan
    study.ts                      ← Study CRUD + runStudy pipeline (uses after() for async)
    study-agents/
      researcher.ts               ← Research plan generation + follow-up questions
      persona.ts                  ← AI persona interview conductor
      synthesizer.ts              ← Turn/session/final report synthesis
      types.ts                    ← Shared agent types (AiConfig etc.)
    dispatch/                     ← Dispatch: the Slack-resident coordinator (§36)
      access.ts                   ← PURE who may ask, about which client, and where it's posted (answers AS THE ASKER; docs/dispatch.md)
      resolve.ts                  ← PURE question → subject (client/person/workspace) resolution
      evidence.ts                 ← Deterministic bounded evidence pack + deriveBlindSpots (no AI)
      answer.ts                   ← Pure no-AI floor + ONE cached light-tier phrasing call
      respond.ts                  ← Orchestrator: gates → resolve → gather → answer
      config.ts / types.ts        ← resolveDispatchConfig + DISPATCH_DEFAULTS
      assistant/                  ← The assistant (§154): loop.ts (tool loop, Haiku 5.5 / Sonnet 5.5 per chat §157, cached prefix), scope.ts (permission wall),
                                     tools.ts (read + propose_* tools), tools-code.ts (GitHub), tools-design.ts (Figma + page
                                     screenshots), actions.ts (confirm executor), slack.ts, redact.ts, budget.ts, purge.ts (§156),
                                     memory.ts (each person's memories, shared with the Foundry OS phone since §375)
    knowledge/                    ← The knowledge layer (§364): sources.ts (Foundry's records), slack.ts + drive.ts (§373: client Slack channels, wiki-shown Drive folders), store.ts (writes), index.ts (the knowledge-index cron), embed.ts (OpenAI or Gemini, §373), search.ts (words + pgvector),
                                     ask.ts (findInKnowledge: the one scoped search Dispatch, the MCP and the Foundry OS phone all call, §375)
    client-facts/                 ← A client's facts and decisions (§374): sources.ts (one loader per source type), extract.ts (the client-facts cron), read.ts
    slack/
      events.ts                   ← Events API handler (loop guard, dedupe, Slack Connect refused, asker → Foundry member)
    support.ts                    ← Care/Support CRUD (clients, tickets, convos, workflow rules)
    codeclear.ts                  ← Candidate management + default payloads
    codeclear-analysis.ts         ← GitHub code analysis runner
    proposals.ts                  ← Proposal CRUD + all default section payloads
    proof.ts                      ← Proof document workflow
    clients.ts                    ← Client CRUD
    meetings.ts                   ← Scribe: ingest/summarise Gemini notes → Meeting records, attribute to client, search
    google-drive-notes.ts         ← Scribe: locate + read Google Meet "Notes by Gemini" docs via the Drive API
    google-auth.ts                ← Per-user Google OAuth client (Calendar/Gmail/Drive) + googleClientForRefreshToken (cron)
    ai-provider.ts                ← Shared AI provider resolver (Anthropic/OpenAI/Gemini/Local) + completeText/parseJsonObject
    rate-card.ts                  ← Rate card people CRUD

  components/
    app-shell.tsx                 ← Sidebar layout (uses /foundry-logo.png — already in public/)
    app-overview.tsx              ← Foundry HQ dashboard component
    pulse/                        ← Pulse UI (overview, scan list, scan results, shared)
    study/                        ← Study UI (list, wizard, detail, report)
    care/                         ← Care UI (home, cockpit, reports, automation, connectors)
    proposals/                    ← Proposal builder (20+ components)
    docs-suite/                   ← The Press wrapper, the products strip, and
                                    docs-suite.css — the Foundry skin for both (§194)
    codeclear/                    ← CodeClear UI
    clients/                      ← Client UI
    proof/                        ← Proof workspace
    settings-panel.tsx            ← Settings page (AI providers, rate card, workspace)
    marketing/
      codeclear-site-demo.tsx     ← Public-facing CodeClear demo widget (used on homepage)
    ui/                           ← Shared primitives (button, tooltip, image-picker)
    providers/                    ← React Query provider, app providers

  hooks/                          ← TanStack React Query hooks
    use-pulse.ts                  ← Pulse scan + monitor hooks
    use-study.ts                  ← Study hooks
    use-support.ts                ← Care/support hooks
    use-codeclear.ts              ← CodeClear hooks
    use-proposals.ts              ← Proposal hooks
    use-proof.ts / use-proof-brief.ts
    use-proposals.ts

  lib/
    prisma.ts                     ← Prisma client singleton (import from here, not direct)
    api.ts                        ← All fetch() helpers for API routes
    api-response.ts               ← apiOk() / apiError() / fromError() helpers
    local-settings.ts             ← localStorage settings via useLocalSettings() hook
    format.ts                     ← cn() class merger + other formatters
    github.ts                     ← GitHub API helpers (used by Pulse agents)
    default-template.ts           ← Default proposal template + section payloads
    proof.ts                      ← Proof-related utilities
    proposal-workflow.ts          ← Proposal state machine helpers
    clients.ts                    ← Client helper utilities

  types/                          ← TypeScript type definitions
    pulse.ts                      ← Pulse scan types
    support.ts                    ← Care/support types
    codeclear.ts                  ← CodeClear types
    proposal.ts                   ← Proposal types
    client.ts                     ← Client types
    rate-card.ts                  ← Rate card types
    proof-brief.ts                ← Proof brief types

  config/
    study-personas.ts             ← 8 built-in research personas (demographics, goals, prompts)

  middleware.ts                   ← CORS + API_KEY auth + gitwork_api_session cookie

public/
  gitwork-logo-home-page.png      ← Gitwork logo used on the marketing homepage
  foundry-logo.png                ← Foundry logo used in the app sidebar
  gitwork-header.png              ← Hero image on marketing homepage

prisma/
  schema.prisma                   ← Full schema (70+ models, 40+ enums)
```

---

## 7. Prisma Schema — Model Summary

Core domains:

| Domain | Key models |
|---|---|
| Platform | `User`, `Workspace`, `WorkspaceMember`, `WorkspaceClient` |
| Proposals/Docs | `Document`, `DocumentSection`, `DocumentTemplate`, `Asset`, `CTA`, `Link`, `TimelinePhase`, `CostLineItem`, `Export`. `DocumentType` carries `PRESS` and `GRID` alongside `DECK`; their content lives on `Document.pressDoc` (`Bytes` — the .docx itself) and `Document.gridDoc` (`Json` — the workbook snapshot), not in `DocumentSection` (§194). `GRID`/`gridDoc` are **kept but dormant** since §247 — no code reads or writes them |
| Docs sharing/tracking | `DocumentView` (+ `visitorId`/`sessionId`/geo/device/`durationMs`), `DocumentViewEvent` (per-section dwell), `DocumentComment`, `DocumentVersion`, `EditorPresence`, `DocumentAiSession`, `SignatureRequest`/`SignatureSigner`/`SignatureEvent`. `Document` carries `shareToken`/`isShared`/`sharedAt`/`firstViewedAt`/`acceptedAt`/`declinedAt`; `DocumentStatus` adds `ACCEPTED`/`DECLINED` |
| Proof | `ProofDocument` |
| Clients | `WorkspaceClient`, `ActivityLog` |
| Projects | `Project` (a piece of work for a client: dates, the accepted document it came from, budget derived from it; §150). `Task` / `ClientRelease` / `FeatureBlock` carry a loose `projectId` |
| CodeClear | `Candidate`, `Placement`, `Note`, `GitHubAnalysisRun`, `CodeClearScore`, `CodeClearScoreDraft` |
| Pulse | `PulseScan`, `PulseScanCheck`, `PulseMonitor` |
| Study | `Study`, `StudyResearchPlan`, `StudyPlanQuestion`, `StudySession`, `StudyReport` |
| Care/Support | `SupportClient`, `SupportClientMembership`, `SupportConversation`, `SupportMessage`, `SupportTicket`, `SupportWorkflowRule`, `SupportAuditLog`, `DraftSupportAction`, `AccountConnection`, `ChannelToken` |
| Backstage | `LeaveRequest`, `Expense` (plus `WorkspaceMember.countryCode/annualLeaveDays`, `Workspace.defaultAnnualLeaveDays/expenseCategories`) |
| Tasks | `Task`, `TaskComment`, `DailyUpdate`, `ClientAssignment` (user↔client link backing `seeAllClients`) |
| Scribe | `Meeting`, `MeetingActionItem` (client-scoped Google Meet notes; `MeetingNoteStatus` enum) |
| Rate Card | `RateCardPerson` |
| Identity | `CustomerIdentity` |

---

## 8. Code Conventions

**API routes**
- Always use `apiOk(data)`, `apiError(message, status)`, `fromError(error)` from `src/lib/api-response.ts`
- Validate request bodies with Zod schemas from `src/server/validators.ts`
- Route params come as `Promise<{...}>` — always `await params`

**Server modules**
- One file per domain at `src/server/{domain}.ts`
- Agents go in `src/server/{domain}-agents/{agent}.ts` — never at root level

**Database**
- `prisma` from `@/lib/prisma`; a script or test makes its own with `createPrismaClient` (§495), never `new PrismaClient()`
- Need the shape of the schema at runtime? `SCHEMA_MODELS` (`src/generated/schema-models.ts`), not `Prisma.dmmf`

**Auth**
- All `/api/` routes except `/api/health` are gated by `API_KEY` env var
- Browser traffic is authorised by the NextAuth session (the old `gitwork_api_session` cookie carrying `API_KEY` was removed, §88)
- External API calls use `Authorization: Bearer <key>`: a workspace key from Settings → API, or the env `API_KEY` (Gitwork only)
- **The workspace gate (§368)**: a suspended business is refused everything, a business read-only for billing is refused writes. `requireAuthedUser` runs it for every route; **any other way in (MCP, Slack, Dispatch, a new webhook or agent route) must call `assertWorkspaceUsable` / `workspaceRefusal` from `src/server/workspaces/gate.ts` itself**, and scheduled work skips a suspended business (`forEachWorkspace`, `ACTIVE_WORKSPACE`). Gitwork is never refused. `workspace-gate-entry-points.test.ts` lists the entry points
- **Seat limits (§368)**: any path that makes someone an active member calls `assertSeatAvailable` (`src/server/billing/seats.ts`) first, counting with `countActiveSeats`, the same count Settings → Billing shows

**CSS / Tailwind v4**
- No `tailwind.config.js` — config is CSS-first in `globals.css`
- Anchor reset MUST be inside `@layer base { a { color: inherit; ... } }` — unlayered CSS
  overrides `text-{color}` utilities in Tailwind v4 (cascade layer priority)
- Use `cn()` from `src/lib/format.ts` for conditional classnames

**Images**
- Use `next/image` (`<Image>`) for all static assets in `public/`
- Raw `<img>` only for dynamic/user-uploaded images (e.g. avatars) — always add
  `{/* eslint-disable-next-line @next/next/no-img-element */}` above

**AI providers**
- Never hardcode a model name — always resolve via workspace settings
- **A business's model is `modelFor(provider, saved)`** (§494), never `saved ?? DEFAULT_MODELS.X`: it swaps
  a model the provider has shut down. When a provider announces a date, add it to `SHUT_DOWN` there
- **Call Claude through `askClaude`** (`src/server/ai-call.ts`), and spread `chatCap(...)` into an OpenAI-style
  call: each model takes different fields, and a wrong one is a 400. Never read `content[0]`
- Follow the pattern in existing Pulse/Study route handlers: resolve `aiConfig` from
  `workspace.aiProvider` + `workspace.*ApiKey` + `workspace.*Model`
- `getModelForTask()` in `src/server/pulse-ai.ts` is the canonical resolver
- **The assistants go through `src/server/assistant-model/`** (§397): Dispatch and the phone
  assistant call `assistantModel(chooseAssistantProvider(ws)).step(...)`, never an SDK directly.
  Chats are stored in Anthropic's block shape whichever provider answers; OpenAI and Gemini are
  translated on the way out and back. Anthropic always wins when the business has its key
- **Every AI call checks the AI budget's hard stop** (§376): `assertAiBudget(workspaceId)` from
  `src/server/ai-budget-gate.ts` before anything a person asked for (402 via `fromError`),
  `skipForAiBudget` in scheduled work, and always pass `usageContext` to `completeText` (that is
  how it knows whose budget to check). `ai-budget-gate-coverage.test.ts` fails on an unchecked call

**Pulse checks & categories — SINGLE SOURCE OF TRUTH (mandatory)**
- **Categories live in ONE place: `src/server/pulse-checks/categories.ts`** (`CATEGORIES` +
  `CATEGORY_META`). Everything derives from it — the settings-panel category list
  (`CHECK_CATEGORIES`), scoring/priority weights (`WEIGHTED_CATEGORIES`), both report
  `DOMAIN_DEFS`, and the framework counts (`pulse-framework.ts` reads the registry). Do **not**
  hand-maintain any of those derived lists, and never re-introduce a duplicate category list.
- **`PulseScanCheckInput.category` is the typed union `CheckCategory`** — a check that emits a
  raw/typo'd category is a **compile error**. Always tag checks with `CATEGORIES.<X>`, never a
  string literal. This applies in `pulse-checks/*`, `pulse-agents/*`, and `pulse-scan.ts`.
- **To ADD A CHECK:** emit it with `category: CATEGORIES.<X>`, add its `{ key, category,
  label }` row to `src/server/checks-registry.ts`, a relevance rule to `check-relevance-data.ts` and
  its plain-words guidance to `src/server/pulse-checks/guidance/` (§475; `nice-to-have.ts` if it is
  never more than an improvement), then run **`npm run pulse:catalogue`** to record
  the new key. The registry is the catalogue the Settings → Checks panel + per-workspace
  `PulseCheckConfig` overrides + framework counts are built from.
- **To ADD A CATEGORY:** add one entry to `CATEGORIES` + one row to `CATEGORY_META` (pick a
  domain + weight + blurb). Nothing else needs editing.
- ⚠️ **To REMOVE A CHECK: you don't — you retire it.** A `checkKey` is a **public identifier**,
  not an internal name: it keys every historical `PulseScanCheck` row *and* every
  `PulseCheckConfig` row a workspace has set (`@@unique([workspaceId, checkKey])`). Deleting or
  renaming one orphans a customer's own enable/label/severity decisions and makes the matching
  rows in their stored scans unreadable — silently, because nothing recomputes an old scan. Add a
  `RETIRED_CHECKS` entry in **`src/server/pulse-checks/catalogue-compat.ts`** naming the successor
  and the relationship (`SUPERSEDED_BY` · `MERGED_INTO` · `SPLIT_INTO` · `ALIAS_OF` ·
  `WITHDRAWN`), *then* run `npm run pulse:catalogue`. The key stays readable; only its
  implementation goes.
- **Enforced by two tests** (`npm test`), which cover opposite directions and neither is
  sufficient alone:
  - `pulse-checks/__tests__/categories.reconcile.test.ts` — every **emitted** `checkKey` is in the
    registry, every category has metadata + exactly one domain, no duplicate keys.
  - `pulse-checks/__tests__/catalogue-compat.test.ts` — every **registered** key is backed by an
    implementation (so the Settings panel can't advertise a control that never runs), every key in
    `catalogue-baseline.json` is still registered or explicitly retired, and every retirement names
    a live successor. Baseline out of date? `npm run pulse:catalogue`.

  If either fails, the catalogue drifted — fix the source, not the test.
- Runtime stats are already automatic: all scan-results UI derives pass/warn/fail, category
  cards, score and priority live from the persisted `scan.checks` — nothing to wire per check.

**Starters catalog — prompt depth standard (mandatory)**
- Every prompt/skill/kit committed to `CORE_BUILT_INS` (`src/server/starters-catalog.ts`) or
  `PROMPT_STARTERS` (`src/data/prompt-starters.json`) must hit the depth bar Dan set in July 2026
  by sharing his own hand-written "Proposal Builder" prompt as the baseline — a lightweight
  "Anthropic best-practices" pass (light XML tagging, no real substance) is **not sufficient** and
  has already been rejected once. A shallow `promptText` is a defect, not a stylistic choice.
- **The 5-part structure every text/reasoning prompt's `promptText` must contain:**
  1. `<role>` — a specific expert persona, not "a helpful assistant."
  2. A **reference/domain-knowledge section** (tag name can vary — `<reference_data>`,
     `<domain_knowledge>`, whatever fits) — a real, substantive framework, checklist, or table a
     genuine expert would use (named frameworks, industry-standard checklists, real
     numbers/ranges). Never vague paragraphs, never fabricated fake "our own data."
  3. A **house_rules section** — 5-9 explicit, numbered, specific heuristics, each with a real
     reason, not a generic virtue ("be helpful").
  4. A **structured input template** — 5-8 labeled fill-in-the-blank fields, not one generic
     bracket.
  5. A **detailed output spec** — numbered deliverable sections (4-8), each described precisely,
     with mode-switching guidance where relevant.
- **Image-generation prompts get the medium-appropriate equivalent, not the business template
  forced on top:** a tight role/framing line if useful; real camera/lens/lighting/composition
  technique and actual platform parameters (Midjourney `--ar`/`--v`/`--style raw`/`--no`; Google
  Imagen/Nano Banana's Shot-type→Subject→Setting→Lighting→Camera→Lens template; Ideogram/gpt-image
  notes on text-rendering reliability) in place of `<reference_data>`/`<house_rules>`; the "input
  template" is the actual structured shot-construction fields; the "output spec" is simply the
  final ready-to-paste prompt plus a one-line platform note. Depth here means technical precision,
  not sheer word count — don't pad an image prompt into an unusable wall of prose.
- **Deliberately exempt:** the 10 `claude-design-2-0`-tagged entries (a sequential Daybreak-brand
  tutorial) and any future entry that is genuinely one step in a fixed sequence, not a standalone
  prompt — forcing the full structure onto a sequential-tutorial fragment breaks its intended
  nature. Don't invent new exemptions casually; this one was a deliberate, discussed call.
- Only `promptText` is in scope for a depth pass — `name`/`summary`/`description`/`type`/`tags`/
  `whatYouGet`/`install`/`techStack`/`_buildRef` are a separate concern and shouldn't be touched
  just because `promptText` is being deepened.
- Precedent / reference material: PR #420 (July 2026) deep-rewrote all 33 `CORE_BUILT_INS` +
  143 of 155 `PROMPT_STARTERS` to this bar in two phases — read a few of those entries as the
  concrete standard before writing a new one from scratch.

**Logos**
- Marketing homepage (`src/app/page.tsx`): uses `/gitwork-logo-home-page.png`
- App sidebar (`src/components/app-shell.tsx`): uses `/foundry-logo.png`

**Local settings**
- Account + workspace branding lives in `localStorage` via `useLocalSettings()` hook
- No server-side user accounts yet — auth is coming (see upcoming work)

---

## 9. Development Commands

```bash
npm run dev          # Start local dev server (localhost:3000)
npm run build        # prisma generate → prisma db push → next build
                     #   ⚠️ pushes schema to whatever DATABASE_URL points at — never run in CI
npm run db:generate  # prisma generate only
npm run db:push      # push schema changes to the database
npm run db:migrate   # create a named migration
npm run lint         # ESLint
npm test             # vitest (unit tests)

# Quality gate — run before every PR (§31, docs/build-checklist.md)
npm run verify       # db:generate → tsc --noEmit → lint → test → audit:ui   (no DB needed)
npm run audit:ui     # static field/layout/AI-cost standards audit (add -- --self-test first)
npm run audit:clipping <url>   # runtime clipping audit, needs a reachable page
npm run deck:verify  # Deck's own regression gate (see §30)
```

---

## 10. Upcoming Work (Next Sessions)

### Care vector store
- Add pgvector extension to Neon for semantic search
- Enable `CREATE EXTENSION vector` on the Neon database
- Add vector embedding column to `SupportConversation` and/or `SupportMessage`
- Use Anthropic embeddings API or OpenAI text-embedding-3-small
- Enable semantic search across client conversation history in Care module

### Other LLMs for Dispatch and the phone assistant (built Dec 2026, §397)
- Done: Dispatch (chat, small talk, drafts) and the Foundry OS assistant answer on OpenAI or Gemini
  when a business has no Anthropic key (`src/server/assistant-model/`). Still to do:
- Try it live with a real OpenAI key and a real Gemini key, one question each that uses a tool,
  before telling a business it works (no key was to hand when it was built)
- Done (§490): Dispatch's library reads scans and pictures on whichever of the three keys a business
  has. Try a scanned PDF on a real OpenAI key and a real Gemini key too
- Groq and a local model are left out on purpose; revisit if a business asks

### Backstage v2 ideas (post-MVP)
- Per-leave-type allowances (separate sick allowance, etc.) — single annual pool today
- Multi-currency FX conversion for expenses — currently amount + currency stored verbatim
- Leave-balance carryover year-to-year
- APNs push notifications for new leave/expense submissions — schema (`DeviceToken`) supports it, trigger points exist in `src/server/backstage.ts`
- Object-storage migration for receipts — `bytea` is fine while volume is low
- Additional internal tools under `/app/backstage/<slug>` (finance, inventory, vendor admin) — Backstage was named as an umbrella; v1 is single-page only

### Umbrella pattern for internal tools
- Backstage is the convention: ONE sidebar item, ONE module entry, sub-tools added as tabs or `/app/backstage/<slug>` routes when they arrive
- Do not add a second top-level "internal" sidebar item — slot it under Backstage instead

---

## 11. Known Issues / Tech Debt

> Audited July 2026. Rows that were **fixed or simply wrong** have been removed rather than
> left to mislead: the `MODULE_PATHS` row (fixed long ago, and it contradicted §13.4 in this
> same file), the "Library/Templates nav hidden" row (Templates is linked from the Docs
> workspace and now gated), and the `any`-usage count, which was ~135 and is actually **26**.

| Issue | File | Notes |
|---|---|---|
| ~~Cron scheduling has drifted~~ | `deploy/crontab` | **Fixed Nov 2026 (§132):** the repo owns the VPS crontab and every deploy installs it; `vercel.json` has no crons. Every cron route is scheduled. |
| `pulse-scan.ts` is 4000+ lines | `src/server/pulse-scan.ts` | Works fine — don't split without a clear plan. Future task. |
| 26 `any` type usages | various | Not breaking. Gradual cleanup is a future task. |
| Proof is built but hidden | `src/components/app-shell.tsx` | Nav item commented out. Now gated on `proposals`. `src/server/proof.ts` hands out absolute `/app/proof?…` share URLs, so any relocation needs a query-preserving stub. |
| `locals-settings` uses localStorage | `src/lib/local-settings.ts` | Account/workspace settings client-only — pre-auth artifact. |
| Backstage receipts in Postgres `bytea` | `prisma/schema.prisma` (`Expense.receiptImage/Thumb`) | Fine for now. Migrate to object storage once volume exceeds ~100 expenses or any receipt routinely > 1MB. Lifecycle: full image dropped on review, ~20KB thumb retained for audit. |
| `Document.documentNumber` is unique across every business | `prisma/schema.prisma` | Numbers are counted per business, so they collide across businesses. `createWithDocumentNumber` (`src/server/documents.ts`) retries past a taken number as a stopgap (§430). Real fix: `@@unique([workspaceId, documentNumber])`, applied by hand first because it drops a constraint (§2). |
| Deleting a route is invisible to the gate | — | `npm run verify` and `next build` cannot see a removed API route: `audit:ui` walks `src/` dynamically, no test references `api/dev` or `api/cron`, and the "101 static pages" line in `checks.yml` is a comment, not an assertion. **Grep for callers by hand before deleting a route.** |

---

## 32. Chat / session naming convention — REQUIRED for every Gitwork session

**Every chat or Claude Code session started by anyone at Gitwork must be titled to this
convention.** It is how work is tracked, triaged and monitored across the team — an untagged or
free-form chat title is effectively invisible in the session list, so this is not cosmetic.

### The format

```
<Name> {{Tag}}
```

The name first, then a single space, then the tag **verbatim including the double braces**. Three
tags exist. Do not invent a fourth.

| Tag | Means | Current members |
|---|---|---|
| `{{Product}}` | A top-level module — its own sidebar item and route | **Pulse · Care · Docs · Code · Studio · Portal · Provenance · Monitors** |
| `{{Feat}}` | A feature inside, or spanning, the products | **Dispatch · Deck · Canvas · Starters · Wiki · DevSignal · RoundUp · Demo · On Your Desk · Settings · MCP · Calendar · Dashboard · Handbooks · Analytics · Notifications · Launchpad · CRM · Sheets · Multi-tenant · Brand Guidelines · AI search · Commitments · Money · Gitwork OS · Integrations · Foundry OS · My work · Social Planner · Mobile App** |
| `{{Agent}}` | A scheduled / background agent | **Curator · Foreman** |

Examples: `Pulse {{Product}}` · `On Your Desk {{Feat}}` · `Foreman {{Agent}}`.

### Rules

1. **`{{Feat}}` is spelled `{{Feat}}`** — never `{{Feature}}`, `{{feat}}` or `{{FEAT}}`. The tags
   are matched literally.
2. **Use the established name exactly** as it appears above — `On Your Desk`, not `Desk`;
   `DevSignal`, not `Dev Signal`; `RoundUp`, not `Round Up`.
3. **New workstream not on the list?** Use its real name plus the tag that fits what it is
   (module → `{{Product}}`, feature → `{{Feat}}`, scheduled agent → `{{Agent}}`), and add it to
   the table above in the same PR so the registry stays the source of truth.
4. **Standing intake threads are the only untagged exception** — the long-lived, cross-cutting
   ones: `SOUNDING BOARD`, `SUGGESTIONS`, and named feedback threads such as
   `Developer feedback: bugs and improvements`. Everything else gets a tag.
5. **One workstream per chat.** The convention only buys visibility if a chat titled
   `Care {{Product}}` is actually about Care. Spin up a new correctly-named chat rather than
   letting one drift across three modules.

### Registry vs. the module map — known drift (do not silently "fix" either)

The `{{Product}}` list above is **Dan's tracking taxonomy**, and it is deliberately recorded here
as given. It does not currently line up 1:1 with the §4 module map, and that's worth knowing
before you reconcile anything:

- **`Studio`** — resolved (July 2026, Dan confirmed it's real and belongs): it now has a §4 row.
  Live at `/app/studio`, in the sidebar, module permission id `studio`, client-side only.
- **`Study`, `Backstage` and `Proof`** have §4 rows but no entry in this taxonomy. Study was
  demoted to an admin-only tool inside Pulse (§26) and Proof is nav-hidden (§11), so their absence
  is probably intentional; Backstage's is less clear.
- **`Dispatch` and `RoundUp`** are tracked as `{{Feat}}` but have no module/route in the codebase
  yet — they are in-flight workstreams, which is exactly what the taxonomy is for. It tracks
  **work**, not only shipped surfaces.

Ask before reconciling the two lists in either direction — deciding whether `Backstage` needs a
tracking tag is Dan's call, still open.

---

## Change history — the index

Every `§N` in this codebase resolves here. The bodies live under `docs/history/`, one file a
month, numbers unchanged: a section is cited from the code that it explains, so renumbering
would break the one thing an index exists to preserve.

⚠️ **Nine numbers are used twice** (§38, §39, §58, §60, §61, §62, §116, §158, §481), from the months they were written in.
Both are listed below, with their titles, so a citation that is already ambiguous can at least
be resolved by reading. Do not renumber either one.

### May 2026 — [`docs/history/2026-05-may.md`](docs/history/2026-05-may.md)

- **§12** — Recent Changes (May 2026)

### June 2026 — [`docs/history/2026-06-june.md`](docs/history/2026-06-june.md)

- **§13** — Recent Changes (June 2026)
- **§14** — Scribe (AI meeting notes)
- **§15** — Care analytics connectors (multi-client reporting)
- **§16** — Customisable onboarding (forms ported onto the Docs pattern)
- **§17** — Docs audit: security, link tracking, builder
- **§18** — Pulse: shared lite-scan core, decoupled AI, public embed widget
- **§19** — Portal: dev count + gated client cost & working days
- **§20** — Portal: per-client retainer (used / allowance)

### July 2026 — [`docs/history/2026-07-july.md`](docs/history/2026-07-july.md)

- **§21** — Docs → Google Drive backup (native Google Docs)
- **§22** — "On Your Desk" (persistent internal drawer)
- **§23** — Migrated off Vercel/Neon to a Fasthosts VPS
- **§26** — Study demoted from a top-level module to an admin-only Pulse tool
- **§27** — "The Monday Brief" (daily editorial digest, peeks from the Desk)
- **§28** — The Curator (weekly library-maintenance agent)
- **§29** — Foreman (daily delivery-risk watchdog on the Desk)
- **§30** — Deck (the slide editor, forked from bento/slides)
- **§31** — The build gate: CI on PRs + a static UI-standards audit
- **§33** — Backend cleanup: the /app gate defaults to deny, Care clears unread
- **§34** — Pulse learns to read a native iOS repo
- **§35** — Secrets sync from CI, and the token that was never set
- **§36** — Dispatch (the Slack-resident coordinator)
- **§37** — Pulse: the scan dropdown gets check families behind it
- **§38** — Provenance: the attestation layer (new product) ⚠️ *(one of two §38)*
- **§39** — Badges: "Foundry Approved" + an embeddable Pulse score ⚠️ *(one of two §39)*
- **§38** — Pulse reads the source of a WEB repo (the blind spot at the centre) ⚠️ *(one of two §38)*
- **§39** — Pillars, a real benchmark, and cleanliness that measures code ⚠️ *(one of two §39)*

### August 2026 — [`docs/history/2026-08-august.md`](docs/history/2026-08-august.md)

- **§40** — Client intake API, and the sidebar is products only
- **§41** — The Docs architecture review (Routes A–C) + the renderer's ceiling
- **§42** — Care tells you whether a reply was actually sent
- **§43** — Launchpad (what we need FROM the client)
- **§44** — A second door to the free scanner, and the scanner told the truth about six real sites

### September 2026 — [`docs/history/2026-09-september.md`](docs/history/2026-09-september.md)

- **§45** — Course requests: a forgiving search, and 200px of the table was unreachable on a phone
- **§46** — The standup review dialog resized with its content
- **§47** — Requests became a tracker, and the client's sheet follows the board
- **§48** — Insights: charts and diagrams in a client's wiki
- **§49** — Delivery and Support: two client-portal pages over data we already held
- **§50** — Incident: every client's wiki 500'd, and `tsc` could not have caught it
- **§51** — Two controls nobody could reach
- **§52** — The recorded debt, cleared
- **§53** — Incident: 389 "Untitled Course" rows on a client's wiki
- **§54** — The gate could not pass, and the iOS app could not authenticate
- **§55** — Messages: one recipient field, and the audit the feature never had

### October 2026 — [`docs/history/2026-10-october.md`](docs/history/2026-10-october.md)

- **§56** — An iOS link is reported as an iOS app
- **§57** — User management: archive, not delete, and the hole that made it urgent
- **§58** — Pulse shows only the checks that apply to the product ⚠️ *(one of two §58)*
- **§59** — CRM: a lead pipeline that moves itself
- **§58** — Estimates: how long with 1, 2, 3… developers ⚠️ *(one of two §58)*
- **§60** — Incident: Wedge's course requests stopped, for the third time ⚠️ *(one of two §60)*
- **§60** — Pulse: choose what the free scan shows in full ⚠️ *(one of two §60)*
- **§61** — Pulse audit: what it says when it cannot look ⚠️ *(one of two §61)*
- **§62** — Pulse: every finding from 170 real scans checked against the live site ⚠️ *(one of two §62)*
- **§61** — The daily Slack updates report subtasks and ongoing work ⚠️ *(one of two §61)*
- **§62** — Undated phases get an estimated bar, drawn as one ⚠️ *(one of two §62)*
- **§63** — Canvas: artwork tools at `/canvas`, beside Deck
- **§64** — Settings rail halved, Labs as a grid, Deck in Labs
- **§65** — Wiki: Metrics, Meetings and Platforms
- **§66** — The wiki dashboard is arrangeable, per person
- **§67** — Plan-first tasks: pick up the plan before adding to it
- **§68** — Big Wedge user analytics, and platforms the client can open
- **§69** — Requests: a proper conversation, and @mentions to Slack
- **§70** — Wiki follow-ups: replies, a real XSS, Launchpad, course requests
- **§71** — Wiki follow-ups, round two
- **§72** — Comparison tables in the wiki
- **§73** — Sheets: a client-editable spreadsheet linked to the task board
- **§74** — Big Wedge revenue on Metrics, and "so far this month"
- **§75** — The wiki sidebar is grouped
- **§76** — Wiki: one Docs row, EMPTY markers, a phone picker, numbering
- **§77** — Wiki Settings, simplified, with copy-paste sign-in details
- **§78** — Uptime monitors alert, and say when they've stopped
- **§79** — One changelog ping per version; Metrics gets a headline row
- **§80** — Pulse measures code health from a full checkout
- **§81** — A shareable "What Pulse checks" page
- **§82** — The platform families checked against 18 real projects
- **§83** — Code portfolio, import graph, OSV library audit, framework benchmarks
- **§84** — Pulse checks bolstered; projects, history and compare
- **§85** — A client's Google Drive folder in Portal and the wiki
- **§86** — Foundry for other businesses: the baseline and Phase 0
- **§87** — Code becomes Staff (Phase 1, web)
- **§88** — Phase 2 begins in shadow mode
- **§89** — A client's own board columns, and a one-line plan strip
- **§90** — A Halloween theme
- **§91** — Brand guidelines at /guidelines (Labs)
- **§92** — ⌘K command menu, and the EasyUI tracker
- **§93** — Undo toasts (EasyUI, vendored)
- **§94** — People & HR, Phase 1a: profiles, personal details, suppliers
- **§95** — Roles and permissions, tidied
- **§96** — Staff: grouped cards, org chart, HR reminders, a fuller profile
- **§97** — HR documents, with Google Drive copies
- **§98** — Backstage → Me
- **§99** — A Staff tour for HR, and a Monday HR digest
- **§100** — One page per developer
- **§101** — A motion library, Lottie bats and a spider that drops
- **§102** — Staff: a real org chart, leads' clients, and a steadier toolbar
- **§103** — Clients approve releases from their own Changelog
- **§104** — Every client's monitors on the Gitwork wiki
- **§105** — Live figures stay live: Metrics and the monitor board
- **§106** — Monitors: expiry, heartbeats, maintenance
- **§107** — Monitors: request headers, a second location, incidents

### November 2026 — [`docs/history/2026-11-november.md`](docs/history/2026-11-november.md)

- **§108** — Monitors is its own page
- **§109** — Seasonal themes are a workspace setting
- **§110** — MCP access re-checked on every call
- **§111** — Pulse → AI search (stage 1: Google positions + AI visits)
- **§112** — Code Handover: compare versions
- **§113** — Who is a developer is a fact on their Staff record
- **§114** — Code Handover: edit, uploads, file viewer
- **§115** — Commitments: the promises you've made, in one list
- **§116** — People & office: Staff + Backstage only, for Siân ⚠️ *(one of two §116)*
- **§116** — A scan with no AI write-up says so plainly, once ⚠️ *(one of two §116)*
- **§118** — Who counts as Gitwork, and leave that doesn't use allowance
- **§117** — Uptime alerts only for what's on fire
- **§119** — The free scan's score errs low
- **§120** — A clearer "who's off" Slack post
- **§121** — Two Staff records for one person: "Same person as…"
- **§122** — Clients stay signed in for 30 days, renewed as they use it
- **§123** — Releases: the version a task ships in
- **§124** — Product cards, linked dev tasks, default board columns
- **§125** — Importing a client's plan from their planning tool
- **§126** — The client's Board: move, add and sign off cards in their wiki
- **§127** — Sheets is retired: its rows become Board cards
- **§128** — The Board's Schedule replaces the calendar
- **§129** — A refreshed Portal client page, and a Slack digest that says why
- **§130** — HQ: a today band, tidier tiles, quick actions, motion
- **§131** — The demo follows the theme, so dark mode can be checked
- **§132** — The repo owns the VPS crontab
- **§133** — A client's default dashboard (wiki Decision E)
- **§134** — A client's bug or feedback goes to Requests (wiki Decision B)
- **§135** — Client write routes check the caller can work on that client
- **§136** — Every wiki page opens on the same header
- **§137** — Wiki motion: cards stagger in, figures count up
- **§138** — The wiki page-actions standard
- **§139** — Public profiles, and a Staff audit
- **§140** — The wiki got fast: course requests load on their own
- **§141** — Needs you, and Money
- **§142** — The client timeline, the weekly update, and ⌘K across records
- **§143** — Deploys check themselves, and can be undone
- **§144** — The platform tells us when it needs a look
- **§145** — Every scheduled job ran an empty script for two days
- **§146** — The course backend logged in at the wrong server
- **§147** — Updates: the weekly email, published to the client's wiki
- **§148** — Phase 0: restore test, staging, browser smoke tests
- **§149** — Care has one UI
- **§150** — Projects, and budget vs actual
- **§151** — Needs you becomes an inbox
- **§152** — One animated theme switch everywhere
- **§153** — Code Handover: Live and Master, venue variants, a lock, and a history
- **§154** — Dispatch becomes an assistant
- **§155** — Board: sign-off without a reload, and a Timeline that shows what's late
- **§156** — Dispatch reads code and designs, watches the budget
- **§157** — Dispatch answers with Haiku unless it needs Sonnet
- **§158** — Dispatch's first live test, and what it changed ⚠️ *(one of two §158)*
- **§158** — Releases numbered by the changelog ⚠️ *(one of two §158)*
- **§159** — The AI budget reads Anthropic's own billing, and sits in the sidebar
- **§160** — Dispatch names tasks by title, says when nothing is yours, and where it works in Slack
- **§161** — Dispatch opens on a brief, not an empty chat
- **§162** — Releases numbered by the changelog (the same section as the second §158 above, renumbered in its own file)
- **§163** — The Portal Timeline card, glanceable; Studies off the client page
- **§164** — Dispatch talks to you, not to one client at a time
- **§165** — Dispatch counts clients like Portal, and talks like a person
- **§166** — Teammate and "everything" questions get Dispatch, and an "Explain it simply" button
- **§167** — Dispatch chats about anything, and there's no canned "which client?"
- **§168** — A client's new Slack channel comes with its team, and Dispatch knows the room
- **§169** — Dispatch knows who's who
- **§170** — Gitwork OS: a Mac in the browser that sells Gitwork
- **§171** — Tables sort, one way everywhere
- **§172** — Dispatch reads the Slack conversation, and you can reply without @Foundry
- **§173** — Dispatch sees your calendar, checks its links, and remembers you
- **§174** — Dispatch talks in your timezone
- **§175** — No empty panel: Dispatch loads properly, and a stale tab says so

### December 2026 — [`docs/history/2026-12-december.md`](docs/history/2026-12-december.md)

- **§176** — A client's DESIGN.md: the brand's rules for people and LLMs
- **§177** — The MCP's `list_tasks` includes archived tasks, rather than returning only them
- **§178** — The client moves a release's dates on their Board Timeline
- **§179** — A release can be hidden from the Board Timeline
- **§180** — Pages: free-text pages in a client's wiki
- **§181** — Docs no longer shows stray backslashes, or italics inside a word
- **§182** — Dispatch and the MCP read Pages
- **§183** — The Timeline popover: no Cancel, and Hide off the edge
- **§184** — Pages: New FAQ, and questions that fold open
- **§185** — `/clients/<slug>` forwards to Portal
- **§186** — The MCP can run the task board
- **§187** — The timeline opens on Week, with a column per day
- **§188** — The MCP switches on the rest of a client's wiki, and adds to the Changelog
- **§189** — Launchpad can be removed from a wiki again
- **§190** — Platform cards get their marks, colour and a padlock; the details dialog fits; solid avatars
- **§191** — Resolved incidents are a short history, not a wall of cards
- **§192** — The wiki team shows the same photos as Portal, and the status dot is a dot
- **§193** — Integrations, starting with a client's own Jira (phase 1: the live mirror)
- **§194** — Docs: the audit fixes, and three editors behind one library (Blocks · Press · Grid)
- **§195** — Call notes are organised: series, call types, owners and a speaker-labelled transcript
- **§196** — Call notes use the house look: profile cards, client logos, one-click actions
- **§197** — Share a call to the client's wiki from Portal
- **§198** — Call notes, tidied: lighter actions, no hovers, a call card with some life in it
- **§199** — Press and Grid could not be created at all
- **§200** — "Who's doing what" as proper cards
- **§201** — Press starts as a Gitwork document, not a blank page
- **§202** — No side stroke bends round a corner, anywhere: the guard test scans all of `src/`
- **§203** — The timeline's bottom edge is no longer cut off
- **§204** — A client has one dev count: Off Bench people are listed, not counted
- **§205** — Requests and the Plan: Board + Timeline are one page, the hand-off shows both ways, Course requests is a tab
- **§206** — The footer's page number, and two Docs cards that did nothing
- **§207** — Plan comes first, and opens on its Timeline
- **§208** — Grid opened into nothing, and a spreadsheet had seven blocks
- **§209** — Press embeds Gitwork's fonts
- **§210** — The three Docs cards say what they do, and the template summary stops hiding
- **§211** — The MCP can share, export and check a document, not only write one
- **§212** — Deleting a document: one rule, two callers, and a contract you can't delete
- **§213** — Press gets three front covers, and the MCP can make one
- **§214** — The Plan is one Timeline the client can edit, and the Changelog feeds it
- **§215** — The Press cover, edge to edge, in the house's own type
- **§216** — The editor was redefining Foundry's own design tokens
- **§217** — The Plan's Add new, and suggestions that aren't the browser's
- **§218** — Scribe finds a client's calls by its people and its name, not only its domain
- **§219** — Dispatch reads the client's own guide in Drive first
- **§220** — MCP can put clients right: archived clients, meetings, teams, placements
- **§221** — The document cards, rebuilt, and the library that showed nothing on a phone
- **§222** — The Press cover, rebuilt again: one section, a picture, and the font it asks for
- **§223** — One Gemini notes doc, one meeting
- **§224** — A cover can be put on a document that already exists
- **§225** — The editor is ours: the Press editor forked into the repo
- **§226** — Grid gets its chrome, and the Comments button that could never work
- **§227** — The deploy failed on the one path nothing builds
- **§228** — The watchdog was inventing outages, and Grid could not be opened locally
- **§229** — Grid mounts in its own root, so StrictMode can stay on
- **§230** — Foundry OS, step 1: the phone signs in and uploads its recordings
- **§231** — Foundry OS: transcription, analysis, the assistant and remote agents
- **§232** — Foundry OS: push to the phone without Google (UnifiedPush)
- **§233** — Approved cards still to do stay on the Timeline, and dark menus are dark
- **§234** — Go ahead before review, Approve once the work is ready
- **§235** — Completed: a client can mark a card done from any column
- **§236** — Three bits of Press and Docs polish
- **§237** — A Timeline bar's hover card shows where the pointer is
- **§238** — The MCP can write a Press document and a Grid, and `export_document` stops promising a file
- **§239** — A request carries its release, and shows on the Timeline under it
- **§240** — A pasted wiki link previews the page it opens on
- **§241** — The MCP reaches every page of a client's wiki
- **§242** — The Foundry OS assistant gets the whole wiki too
- **§243** — Dispatch for admins reaches all of Foundry
- **§244** — Dispatch's knowledge base: all of Drive and Slack, and a page to see it
- **§245** — The library: files Dispatch can read, and Gmail
- **§246** — Safe dependency updates, and CI tests on production's Postgres
- **§247** — Grid is parked: Univer, the wrapper and ~280MB of dependencies come out
- **§248** — The WASM converter and the dead on-device AI come out, and the webpack hook with them
- **§249** — The editor could call Anthropic straight from the browser; it can't now
- **§250** — Settings: Dispatch gets its own row, and sections stop floating in boxes
- **§251** — Settings, page by page: the right control for each choice, and a rail you can scan
- **§252** — Settings shows what Foundry runs on, and what's out of date
- **§253** — /production-ready is the marketing page: an audit to book, for search and for AI answers
- **§254** — A missing optional feature took the whole editor down
- **§255** — The inherited AI comes out: 17,924 lines nobody could reach
- **§256** — Pulse looks for site-wide files at the root, whatever page it scans
- **§270** — Foundry is safe for a second business
- **§271** — Branding for every business
- **§272** — Billing and a public sign-up
- **§273** — Each business connects its own Slack, Google and GitHub
- **§274** — A new business is shown round
- **§275** — HQ shows less at once: four figures, Needs you, and one tabbed panel
- **§276** — Platform moves from the sidebar into Settings → Labs
- **§277** — Care's screens are hidden; its connections keep running
- **§278** — Portal's Add client, Add lead and onboarding-link dialogs use the house Modal
- **§279** — Docs: your own, shared with you, or everyone, and cards that scale
- **§280** — A card's screenshot opens over the whole window
- **§281** — The design system page: the jump nav stays put, the brand's fonts load, and logos go in from the Logo section
- **§282** — My work: your own to-dos, and HQ's top becomes one header
- **§283** — My work: Board, Calendar, repeats, and the Desk clipboard folded in
- **§284** — Back to the Dashboard from Money, the Desk's empty half, and adding on a calendar day
- **§285** — The bell has tabs, and only what's for you counts
- **§286** — HQ's five places share one header, drawn once
- **§287** — Settings: your profile banner, Appearance in pictures, and a calmer People & access
- **§288** — The knowledge base opens on its diagram, and the Library stops looking risky
- **§289** — Starters for everyone, and a Roles page you can read
- **§290** — My work, calm: one list first, everything else when you want it
- **§291** — My work never goes to an AI: Dispatch stops reading it
- **§292** — Studio Canvas: templates saved in Foundry, a Logo tool, Figma-style guides, a tidier rail
- **§293** — Studio Canvas: several layers at once, copy and paste, zoom, safe areas
- **§294** — Studio Canvas: one design in every size, and pictures you can crop and adjust
- **§295** — Studio Canvas: carousels
- **§296** — Studio: App Screenshots and App Icons designs saved in Foundry
- **§297** — Studio App Icons: home screen, small sizes, safe zone, compare, and four more platforms
- **§298** — Studio App Screenshots: edit on the preview, a panorama background, store checks
- **§299** — Studio App Screenshots: headlines in every store language
- **§300** — Studio Canvas: brand checks, and templates that pass them at every size
- **§301** — Studio: clearer rail tabs, tighter icon previews, a sectioned icon rail, and a spotlight
- **§302** — Draft with Dispatch on a task, and a task drawer you can read
- **§303** — Dispatch's library takes links: sources of truth, tied to a client, with a weight
- **§304** — Tune Dispatch: answers are rated, and Super Admins fix what went wrong at the source
- **§305** — Tune Dispatch: rating from Slack, two queues, Vocabulary, Answer rules, Approved answers and Test questions behind a Publish
- **§306** — Dispatch reviews reach Super Admins in Needs you, and Slack in numbers
- **§307** — Tune Dispatch shows which approved answers get used
- **§308** — Tune Dispatch, reviewed: phrases match, counts agree, publishes queue
- **§309** — The Settings rail stays put
- **§310** — Tune Dispatch: Preview what the draft tells Dispatch
- **§311** — Tune Dispatch: discard a draft
- **§312** — Tune Dispatch: the publish dialog lists what changes
- **§313** — Tune Dispatch: paste a list of terms
- **§314** — Tune Dispatch: run the tests from the publish dialog
- **§315** — Tune Dispatch: make a test from an approved answer
- **§316** — Tune Dispatch: find a term or an approved answer
- **§317** — Tune Dispatch: History says what each version changed
- **§318** — Tune Dispatch: copy the vocabulary as a list
- **§319** — Tune Dispatch: find a test question
- **§320** — Tune Dispatch: run only the tests that failed
- **§321** — Tune Dispatch: approved answers nobody is using
- **§322** — Tune Dispatch: a name two terms share is flagged
- **§323** — Tune Dispatch: a test that could never pass is refused
- **§324** — Tune Dispatch: two approved answers to one question are flagged
- **§325** — Tune Dispatch: your own rules can be edited, and aren't doubled
- **§326** — Studio Canvas: flip a layer
- **§327** — Studio Canvas: hide a layer
- **§328** — Studio Canvas: YouTube, Pinterest and Facebook sizes
- **§329** — Studio Canvas: make a selection the same size
- **§330** — Studio Canvas: copy and paste a style
- **§331** — Studio Canvas: fill or fit the canvas
- **§332** — Studio Canvas: a thirds grid
- **§333** — Studio Canvas: forward and back from the keyboard
- **§334** — Studio Canvas: a highlight behind text
- **§335** — Studio Canvas: the keyboard shortcuts in one place
- **§336** — Studio Canvas: the inspector, shorter again
- **§337** — Docs: the business suite, Press templates for the documents a business runs on
- **§338** — Press documents can be shared, and every page and link click is tracked
- **§339** — Studio: icon buttons show a label when you point at them
- **§340** — Press: bank details in Settings, priced lines, invoice a quote, next invoice
- **§341** — Docs: New Document is the Press gallery, Blocks can no longer be started, the footer's page number sits right
- **§342** — Press: open a .docx, mark invoices paid, and an invoice's next steps (reminder, receipt, credit note, email it)
- **§343** — The New Document gallery: a title, a search, and what you used last
- **§344** — Press: signatures through DocuSeal, house blocks, a style check, and templates that are their own
- **§345** — MCP tools for Dispatch and Press
- **§346** — Dispatch: Admins can ask about the whole company, not one client
- **§347** — Press: a shorter Insert menu, in groups
- **§348** — Studio: colours can be see-through, and the shape buttons look like their shapes
- **§349** — A see-through gradient stop really is see-through
- **§350** — A client's Slack channels are named for the client, without "client-"
- **§351** — Edit client in sections, and Slack channels you can search
- **§352** — DocuSeal refuses to sign, and its webhook refuses events, until production is set up
- **§353** — Nine fixes from the platform review: backups, fail-closed API, outbound addresses, GitHub per business, stuck jobs, silent 500s, sign-in throttle
- **§354** — The demo stays in the demo, names no real client, and matches the live app
- **§355** — One business can't assign, notify or reach past its own boundary
- **§356** — Team: a client's leads and developers as an org chart and profile cards
- **§357** — Dispatch finds by words, reads the client timeline, and can stop at the budget
- **§358** — Assign developers from Portal and Pipeline; deleted records stay deleted; Team as tiles
- **§359** — Staff → People: group by client, filter by client and login, place people from their card
- **§360** — Team tiles stay small, and a chart with no lines wraps
- **§361** — A second lead on the Team chart, developers in Edit client, and an Add list that isn't cut off
- **§362** — Two Care crons pause while Care is hidden, and the Desk's mail tab is called Mail
- **§363** — Money reads Press: quotes are deals, invoices are billing
- **§364** — The knowledge layer: one search over what Foundry holds, by words and by meaning
- **§365** — One inbox: Needs you takes the Desk's lists, Commitments land in My work, the Desk is Today and Meetings
- **§366** — Demo Co: a demo business inside the real app, and demo seeds stay out of Gitwork's workspace
- **§367** — Demo data names nobody real, old demo records can be cleared, and the Docs demo shows Press
- **§368** — No side doors: one workspace gate for every way in, seat limits enforced, and a business can be suspended
- **§369** — Isolation tests that prove writes, and a business can be exported and deleted
- **§370** — Credit notes come off Billing, Care's embedding column is in the schema, /pulse-overview goes, and the Mac's to-dos are My work
- **§371** — Dispatch gets its own page, and the old /app addresses are config redirects
- **§372** — Other businesses' email gets its own sender, My work's Inbox is Unsorted, two dead tables go
- **§373** — The knowledge layer reads client Slack channels and Drive folders, and embeds with OpenAI or Gemini
- **§374** — Facts and decisions: a client's fact sheet, pulled from meetings and requests
- **§375** — One assistant brain: the phone shares Dispatch's memory and search, and search_project is retired
- **§376** — The AI budget's hard stop covers every AI call, and every provider's spend counts
- **§377** — The pre-deploy snapshot reaches the database by its container name
- **§378** — The deploy stops using `docker exec`, which doesn't work on the VPS
- **§379** — Roles are the business's own: rename them, add them, and switch products off
- **§380** — HR gets its own dashboard, and a business decides who HR looks after
- **§381** — Each role has its own dashboard, set on Settings → Roles
- **§382** — Everyone can arrange their own dashboard, and a Super Admin can lock a block on
- **§383** — The Roles page, simplified: one row per role, one row of tabs, HR's setting in a line
- **§384** — The Team page is the chart, and a profile opens as a proper card
- **§385** — `/wiki/<client>` takes the team to that client's wiki
- **§386** — The Team chart doesn't light up as a whole, and every profile is the same size
- **§387** — Who HR looks after names the employees
- **§388** — A profile on the Team page never scrolls, the chart sits centred, and Off Bench people show
- **§389** — A role's access, editing a role, and Developers on a client, in two columns
- **§390** — Invoices in a client's wiki, from a Drive folder: Admins and HR inside, ticked client users outside
- **§391** — The Staff org chart follows Settings → Roles
- **§392** — A dashboard is arranged in two columns
- **§393** — A wide wiki card keeps its title on top, and uses the width
- **§394** — Portal, tidied: client cards with Board and Wiki, a toolbar for the list, a quieter client page, and a summary board that isn't all out of date
- **§395** — Dispatch writes each client a Friday summary of what was finished, and client cards show only figures that are set
- **§396** — Client cards get a touch of the client's colour, and "need a look" comes off Portal
- **§397** — Dispatch and the phone assistant answer on OpenAI or Gemini when there's no Anthropic key
- **§399** — Every wiki page has a link that opens on it, for the team and the client alike
- **§400** — A client switch comes first, so Dispatch never counts the wrong client's board
- **§401** — Backstage's cards fit the space they have, a person's facts come from their own record, and Admins' profiles drop Achievements and Activity
- **§402** — HR runs employee records without the developer-hiring permission
- **§403** — HR documents keep their earlier versions
- **§404** — The team calendar takes the full width, and a day's details fly over it
- **§405** — Leave, the team calendar and HR's records over MCP; Handover comes off Backstage
- **§406** — Every Backstage and HR action over MCP
- **§407** — Studio over MCP
- **§408** — Studio saves to the client's Drive, in Creatives / Social
- **§409** — Docs over MCP is Press-first
- **§410** — Leave-request emails only for Gitwork staff, with a link that works
- **§411** — Expense emails only for Gitwork staff, and overlapping avatars drawn the house way
- **§412** — A stretch of leave is one bar on the team calendar
- **§423** — Documents carry the business's brand all the way through
- **§420** — Businesses: a page each, support with consent, help requests, and delete with 30 days to change your mind
- **§421** — Payments: every invoice and payment in one place, and the controls to change them
- **§425** — Foundry's own legal pages, cookie consent, and people's data rights
- **§424** — Connecting a business's services in one click, and an easier first week
- **§422** — Buying Foundry: a pricing page, pay-then-create sign-up, licence codes, and upgrading from inside the app
- **§426** — Ready for the marketplaces: Slack, Claude, ChatGPT and Google Workspace
- **§427** — A business's document cover carries its own name, and the listings get their screenshots
- **§428** — The rest of the security review: client scope, money fields, sign-in limits, and side doors
- **§429** — A Care email connector's mail servers must be public addresses
- **§430** — A quality pass: forty-odd correctness fixes, CodeQL and Dependabot, and a README that describes Foundry
- **§431** — `/api/me`: the iOS app reads who you are with its own token
- **§432** — A proposal Dispatch makes can be changed before it's confirmed (`edits` on the confirm call, for the iOS review sheet)
- **§433** — A task on the Plan's Timeline opens a card: who's on it, and its acceptance criteria
- **§434** — A client's bank summary only reaches people who can see money, and the client detail blanks money unless asked
- **§435** — Deploys wait for CI, the route guard checks what it trusts, and the rest of the quality pass's list
- **§436** — Every MCP tool asserts authority, reaches a gate the test has read, or says why it needs none
- **§437** — Production, CI and the engines move to Node 26 together, and the component tests run on it
- **§438** — The content security policy reports what it would block, and scripts are narrowed to what the app loads
- **§439** — A task on the wiki Timeline's Gantt opens its card too
- **§440** — The public timeline share and RoundUp open a task's card too
- **§441** — A permission-gated element no longer breaks hydration when the account loads first
- **§442** — The iOS app opens a client's wiki on the web already signed in
- **§443** — The Foundry OS phone sends its own transcript, and `GET today` feeds its home screen
- **§444** — Social: a LinkedIn planner for each person, with images and carousels
- **§445** — Integrations: any tool, matched to the board, and an AI that reads links
- **§446** — Social: a post that names someone not in the facts is rewritten, then flagged
- **§466** — Pages check who's asking themselves, like the API does
- **§447** — Jira is two-way: a change made in Foundry is made in Jira
- **§463** — A failed write is sent once, not twice
- **§448** — Integrations: releases, timelines and epics come across, and any platform can be linked

- **§449** — Recordings: your phone's voice notes on the web, and filing one under a client
- **§464** — Foundry and the Wedge data hub: the console reads it, and Wedge's notes go to it nightly
- **§450** — Client cards show people's account photos
- **§451** — Social: the next post up front, a guide for posting it, and a calendar
- **§452** — Six more tools are two-way: Linear, GitHub, GitLab, Trello, Asana and ClickUp
- **§453** — Notion, Airtable and monday.com are two-way too
- **§480** — Integrations: changes arrive in seconds, and are sent within a minute
- **§481** — Integrations: say which column is which ⚠️ *(one of two §481)*
- **§482** — Client work: what's late, stuck or waiting, across every client
- **§483** — Integrations: comments, both ways
- **§484** — Integrations: who's on it, both ways
- **§465** — Recordings: hear them on the web, and say who's speaking; tasks and calendar for the phone
- **§456** — The who's-off Slack post knows bank holidays, and leaves out people who have left
- **§462** — Staff and Backstage, reviewed: actions that did more than asked, or failed quietly
- **§454** — What leaves for a client is only what they were given: documents, wiki links and Monday's Slack plan
- **§455** — Portal and onboarding, reviewed: bank details that were wiped, defaults that never saved, and clients that vanished
- **§457** — The client wiki, reviewed: forms that dropped typing, and edits that deleted notes
- **§458** — Tasks, reviewed: blocked work that never showed, and a day-early "overdue"
- **§459** — HQ, My work, Money and the shared pickers, reviewed
- **§460** — Docs and Press, reviewed: edits that could be lost, and the wrong document restored
- **§461** — Dispatch, reviewed: questions it misread in Slack, and chats that stopped working
- **§467** — Sign-in, billing, roles and MCP, reviewed: locked documents that could change, and permissions that came back
- **§468** — Pulse, monitors and scheduled work, reviewed: outages nobody was told about, and re-scans that weren't comparable
- **§469** — Studio, Settings, Starters and Handbook, reviewed: access saves that wiped clients, and edits undone by a deploy
- **§470** — Pulse never writes to a repo, and green and amber words can be read
- **§471** — Social is for the whole team: AI writing for everyone, and three questions to start
- **§473** — Social: posts that differ, no promises the facts don't make, and planners only Super Admins can open
- **§472** — Profiles: a photo picker that doesn't freeze, skills for everyone, and one profile
- **§481** — A client's notes card takes any call, and voice notes, not only Google Meet ⚠️ *(one of two §481)*
- **§475** — Pulse says what to fix first, reads a site and its code in one scan, and stops accusing healthy ones
- **§476** — Pulse: a handover for whoever picks the product up, a to-do list across projects, ready-made fixes, a speed lab, pictures of each problem, journeys and a deploy gate
- **§477** — Pulse: what the other tools had that it did not: every file read for keys, who can call each route, details sent before Submit, a cookie table, and things only a person can confirm
- **§478** — Six rules settled: leave, wiki documents, the who's-off post, Press on client pages, Withdraw, and client days
- **§485** — Everyone on a client's team can play the recordings filed there
- **§486** — The dashboard, reviewed: failures drawn as "all clear", Slack posts that didn't ask, and dead cards taken out
- **§487** — Staff and Hiring, reviewed: anyone could open a developer's details from /apply, and "current" meant five different things
- **§488** — The Handbook: every article rewritten with checked figures, nine new ones, and the page fixed
- **§489** — The who's-off post reads bookings either side of a bank holiday as one break
- **§490** — Dispatch's library reads scans and pictures on an OpenAI or Gemini key, not only Anthropic's
- **§491** — The Foundry apps can record: uploads on the ordinary sign-in, and questions about a recording
- **§492** — Recordings: a silent one says so, and bookmarks reach Foundry
- **§493** — Pulse's browser tests pass every time on a Mac, and a very busy page no longer stops the typing check
- **§494** — AI models that still answer, and a saved one that has gone is swapped
- **§495** — Prisma 7
- **§496** — The database image is pinned
- **§497** — Every model that has been shut down is swapped, not only the ones Foundry used
- **§498** — Next.js 16, built with Turbopack
- **§499** — Pulse's typing check types a field again when a pop-up swallowed letters
- **§500** — Pulse: a stricter score, leaked keys first, handovers for apps and Laravel, advice in the project's language, and guests kept out of the team's decisions
