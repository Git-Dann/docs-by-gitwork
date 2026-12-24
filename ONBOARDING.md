# Building in Foundry — handover

**For: Syed & Harry.** Welcome. This is the short version — everything here is enforced by
tooling, so following it is faster than not.

> **This is a living document.** If you change the workflow, a gate, a canonical route, the module
> map, or you fix (or learn) one of the traps in §4 — update this file in the same PR. Keep it
> short: it earns its place by being readable in one sitting, so it is deliberately *not* a summary
> of `CLAUDE.md`. See the rule at the top of `CLAUDE.md`.

Foundry is Gitwork's agency platform: one public marketing page, `/production-ready` (the
production-readiness audit; `/` goes to the portal login), and the internal app at
`/app` (proposals, clients, dev hiring, AI project validation, support). Next.js 15 · React 19 ·
TypeScript · Tailwind v4 · Prisma · Postgres.

---

## 1. Before you change anything — read these four

Non-negotiable, and there is **no exemption for a small change**. "It's a one-liner", "it's just
copy", "it's only a class name" — most of the defects in this codebase's history arrived in exactly
those disguises.

| File | What it governs |
|---|---|
| `CLAUDE.md` | Project guide, conventions, module map, and an index of the change history |
| `docs/history/` | The change history itself — one file a month. `CLAUDE.md` indexes every `§N` |
| `DESIGN.md` | The design system — tokens, type, components, spacing, radius |
| `docs/build-checklist.md` | The quality gate: `npm run verify` and what it checks |
| `docs/mobile-playbook.md` | **Mandatory** for any layout / responsive / spacing work |

You don't have to memorise them — a session-start hook prints the rules into every Claude Code
session in this repo, so you'll see them whether you want to or not.

## 2. Name your chat

Every Gitwork chat/session is titled `<Name> {{Tag}}`, tag verbatim with the braces:

- `{{Product}}` — Pulse · Care · Docs · Code · Studio · Portal
- `{{Feat}}` — Deck · Canvas · Starters · Wiki · DevSignal · Dispatch · RoundUp · Demo · On Your Desk ·
  Settings · MCP · Calendar · Dashboard · Handbooks · Analytics · Notifications
- `{{Agent}}` — Curator · Foreman

e.g. `Care {{Product}}`, `On Your Desk {{Feat}}`, `Foreman {{Agent}}`.

It's `{{Feat}}` — never `{{Feature}}`. One workstream per chat. This is how Dan tracks and
monitors work across the team, so an untagged chat is effectively invisible. Full spec:
`CLAUDE.md` §32.

## 3. The loop for every change

**`main` is production.** Anything that lands on `main` — merged *or* committed directly —
deploys to the Fasthosts VPS once CI (**Checks**) passes on it: about 12 minutes of checks, then
about 6 to deploy. A commit whose checks fail is never deployed (§435). There are **no per-PR preview URLs**
(Vercel built some until it was retired in Nov 2026). Check a branch locally: the dev server and
the `/demo/**` pages. When a change needs real infrastructure, Actions → **Deploy to staging** puts
any branch on its own staging copy (`docs/staging.md`); it only runs when you ask.

**A deploy is only green once the new release is healthy.** After the restart it must answer
`/api/health?deep=1` with its own commit and a reachable database within two minutes; if not, the
image that was running is put back and the run fails. To undo a release that passed but is wrong:
Actions → **VPS ops** → task `rollback` (`previous`, or a full commit sha). Then revert or fix the
commit, because the next push to `main` deploys over the rollback.

**A new scheduled job needs two lines.** Add it to `deploy/crontab` and give it a longest allowed
gap in `CRON_MAX_GAP` (`src/lib/cron-watch.ts`); a test fails without both. Gitwork's admins are
told when a job stops, and the box's `run-cron.sh` now comes from `deploy/run-cron.sh`.
**A file `deploy.yml` ships to the box must be in its sparse checkout** — `run-cron.sh` wasn't, and
every job ran an empty script for two days (§145). A test now checks.

**Secrets go in GitHub, not on the box.** The deploy syncs a managed allow-list of Actions secrets
into the VPS `.env` on every run, so adding or rotating one needs no SSH — set it in repo →
Settings → Secrets and variables → Actions, then re-run the deploy (it accepts
`workflow_dispatch`, so no code push is needed). ⚠️ GitHub rejects any secret name starting with
`GITHUB_`, so the app's GitHub PAT is the Actions secret **`FOUNDRY_GITHUB_TOKEN`** and is written
to the VPS as `GITHUB_TOKEN`. Add a new managed secret by adding one `upsert_env` line in
`.github/workflows/deploy.yml`. Anything set only by hand on the box can silently go missing —
`GITHUB_TOKEN` was absent in prod for months and every Pulse repo scan quietly read nothing.

Two accepted paths:

```bash
# Features and anything non-trivial → branch + PR
git checkout -b feature/your-thing
npm run verify                 # builds the vendored editor, then tsc + lint + tests + audit:ui — no database needed
# open a PR → CI runs the exact same thing → squash-merge

# Small fixes → straight to main, with a Conventional Commit message
npm run verify                 # ← do NOT skip this; nothing else will catch you
git commit -m "fix: …" && git push
```

**A `pre-push` hook runs `verify` for you when — and only when — you push to `main`.** Pushing a
feature branch is unaffected and stays instant, because CI reports on the PR before you merge. If
the gate fails, the push is refused.

Why the hook still matters: since §435 a failing check stops the deploy, but the commit is
already on `main`, so everyone pulls it and the next push has to fix it first. The hook catches
it before it lands. `git push --no-verify` bypasses it; on `main`, don't, unless you've just run
`verify` yourself. To deploy without waiting for CI (a rotated secret, an emergency), run
**Build, Push & Deploy** by hand from Actions.

Run `npm install` on a fresh clone or the hook can't run and will refuse the push. Then run
`npm run db:generate`: since Prisma 7 the install no longer does it (§495). `verify` does it for you.

Report what `verify` actually printed. Never call something verified that you didn't run.

**Working on the multi-tenant programme (`docs/multi-tenant-roadmap.md`)?** Also run
`npm run test:baseline` against a local dev server. It fails if any page that worked before has
broken or lost content. See `docs/build-checklist.md` §4a.

**Touching an API route?** CI's `isolation` job calls every route as one business with another
business's ids, and fails if anything new crosses. A new write route needs a realistic body in
`tests/isolation/bodies.ts`, or the job fails (§369). Run it locally with `./scripts/isolation-db.sh`
then `npm run test:isolation` (§4b). Both local test databases need pgvector installed first
(`postgresql-16-pgvector`, §364).

**Touching an `/app` page?** CI's `smoke` job signs in as a seeded Super Admin and opens the main
`/app` pages at 390 and 1440px: each must answer 200, log no console error, render its header and
not scroll sideways. Run it locally with `./scripts/smoke-db.sh`, `npx next build`, then
`AUTH_SECRET=smoke npm run test:smoke` (§4c). It proves pages open, not that every feature works.

**CodeQL and Dependabot (§430).** Every PR also gets a CodeQL security scan; its findings land in
the repo's Security tab and don't block the merge, so dismiss a false positive there. Dependabot
opens one grouped PR a week for minor and patch updates (majors are planned by hand); treat it like
any other PR — CI must pass and someone merges it. The PR template's checklist is the short form of
this section.

## 4. Ten traps that have actually bitten people here

1. **Never run `npm run build`** against a real `DATABASE_URL` — it does a `prisma db push` and
   will mutate the database. Use `npx next build`.
2. **Don't hand-roll form fields.** Use `app-input` / `app-select` / `app-textarea` from
   `globals.css`. A bare `<select>` gets the native OS chevron with no reserved padding, so long
   values render *underneath the arrow*. This has shipped three separate times; `npm run audit:ui`
   now catches it. For a date, use `<DatePicker>` / `<DateRangePicker>`
   (`src/components/ui/date-picker.tsx`), not `<input type="date">` — same `YYYY-MM-DD` value.
3. **The mobile breakpoint is `lg` (1024px), not `md`.** "Mobile" here means phones *and* portrait
   tablets. Check base (<640), the 640–1023 band, and `lg+`.
4. **Never hardcode a model id.** Resolve via `resolveAiConfig(workspace)`; fallbacks live only in
   `DEFAULT_MODELS` (`src/server/ai-provider.ts`). We pay per token, so prefer `completeText()` —
   it handles prompt caching, the cheap Haiku tier, and cost tracking for you. Same rule for
   Gitwork's own company number / VAT / registered office: `src/lib/gitwork.ts` only. Both have a
   test that fails naming any file that pastes a copy back out.
   The pinned models are Dispatch's (`DISPATCH_MODELS`, same file: Haiku 5.5 for most chats, Sonnet 5.5 for code and design), and its system prompt must
   stay identical for everyone: per-person text goes in the first user message, or the cache
   that keeps it cheap stops working (§154).
5. **Tables scroll, they don't reflow.** Wrap wide ones in `overflow-x-auto` — and a `grid` with
   fixed `px` columns counts as a table. Note `overflow-hidden` is *not* a scroller: it clips the
   content away where nobody can reach it, and because the page then never scrolls sideways
   nothing flags it. **`.widget-card` — the base card under nearly every panel — is
   `overflow: hidden`**, so this is the default outcome, not an edge case: a course-request table
   lost 249px of itself on a phone, including the entire status control. Put the header row inside
   the *same* scroller as the rows, or they desync the moment anyone scrolls.
6. **A new page under `/app` needs a gate, explicitly.** Add a `MODULE_PATHS` entry (or a row in
   `UNGATED_APP_PREFIXES` if it's open to every member) in `src/server/auth/module-gate.ts`. Miss
   both and non-admins get redirected to `/app` — a unit test will tell you. This replaced the old
   default, which was to let *any* signed-in member reach an unlisted page; that's how three pages
   ended up ungated. **If the page belongs to a module, also put its path in that module's entry
   in `src/lib/workspace-modules.ts`** — the switch for which modules a *business* has, checked
   before any role (a business without Pulse is refused Pulse even as its own Super Admin). A test
   fails if a gated path has no module there. A business can also switch a product off itself, in
   Settings → People & access → Features (`Workspace.disabledModules`, §379): any `select` that
   feeds `resolveWorkspaceModules` must read `disabledModules` too, or a switched-off product shows.
   **Role names belong to the business, too (§379).** `STAFF` may be called "HR" and a business can
   add roles of its own (`WorkspaceMember.customRole`), so print a role with
   `useWorkspaceRoles().labelFor(role, customRole)`, never `roleLabel()` or a hard-coded "Staff".
   **Who HR looks after is a setting (§380).** Never test `isAtLeast(role, "ADMIN")` to decide
   whose leave or HR records someone sees: use `looksAfterEveryone` / `staffOnlyView` in
   `src/server/backstage-people.ts`, which also read `Workspace.hrCoversEveryone`.
   **HQ is drawn from a layout (§381).** A new HQ card is a block in `src/lib/hq-layout.ts`
   (or a tile in `src/lib/hq-tiles.ts`) plus a `case` in `app-overview.tsx`'s `draw`, never a
   branch of its own: a Super Admin arranges each role's dashboard on Settings → Roles, and
   each person can rearrange their own (§382, `resolveLayout` keeps the role's locked blocks on).
7. **The renderer is the limit — not the editor — and there are TWO of them.** Text fields store
   Markdown, and anything the renderer can't draw prints **verbatim on the client's document**.
   `renderLines` (`src/lib/markdown.tsx`) draws bold, italic, code, links and bulleted / numbered /
   nested lists — **no headings**. The block-level `<Markdown>` component in the same file *does*
   draw `#`/`##`/`###`, provided a heading is alone in its block. So check which one your surface
   uses before writing Markdown into it: Docs fields use `renderLines`, which is why the editor's
   schema (`src/lib/sections/markdown-doc.ts`) is clamped to match and why adding a heading
   extension would ship a literal `## Scope of work` to a client; Launchpad's legal drafts use
   `<Markdown>` and can head their clauses. Teach the renderer first, in the same change.
   `markdown-doc.test.ts` is the tripwire.
8. **`null` from `getEffectiveUserOrNull` means "trusted API-key caller", and `assertCan(null)`
   passes.** That is right for a server-to-server integration and was catastrophic everywhere
   else: a removed member arrived *with* an identity but no membership, that became `null`, and
   ~180 routes treated them as a full-access caller. So: **a refused identity is a
   `RevokedAccessError`, never `null`**, and only a genuine no-identity `UnauthorizedError` maps to
   `null`. Never write `catch { return null }` around user resolution — it also turns a database
   blip into full access. And to take someone out, **archive, never delete**: deleting the
   membership is what created the hole. `revoked-access.test.ts` runs the real code.

9. **The Press editor is vendored SOURCE, and its build output is gitignored** (§225). On a
   fresh clone nothing resolves `@casualoffice/docs` until you run **`npm run build:editor`** —
   `npm install` is not enough, and the failure is a wall of `Cannot find module` from `tsc` and
   from your IDE, which reads like a broken checkout. `npm run verify` and `npm run build` do it
   for you (which is why `verify` now takes a few minutes longer); anything that calls `npx tsc`
   or `npx next build` *directly* does not — that is exactly how CI went red on the PR that
   vendored it. The source is `vendor/docx-editor/`, wired in as npm workspaces: **fix the editor
   there, not around it from Foundry.** Several of the workarounds that used to live in
   `src/components/docs-suite/` were deleted when they became one-line changes upstream.

10. **Gitwork is one business on the platform, not the platform** (§270). Anything that is really
    Gitwork's (a client slug like `wedge`, a stock template, an env key or token, Gitwork's roster
    or email domains) must ask `isGitworkWorkspace` (`src/server/workspaces/home.ts`) and give
    any other business its own, or nothing. A slug or a global lookup alone hands Gitwork's data
    to whoever has a matching row. `/api/dev/**` needs a platform admin; a sweep test checks.
    **A new way in that doesn't go through `requireAuthedUser`** (a webhook, an agent route, an
    MCP or Slack path) must call `assertWorkspaceUsable` itself, or a suspended or unpaid business
    walks straight past billing (§368); a new path that adds a member calls `assertSeatAvailable`.
    `workspace-gate-entry-points.test.ts` lists both, so add yours to it.

## 5. Verifying honestly

Every `/app` page is behind Google OAuth, so **you cannot screenshot the gated screens** with real
data to check your own work (the smoke suite only proves they open, and staging is on request).
Two consequences:

- If a change only got a typecheck and a careful read, **say exactly that.** Then hand over a
  precise capture list: the page, 2–3 viewports, the specific elements to look at.
- Public pages *can* be driven headlessly — `/`, `/production-ready`,
  `/api-docs`, `/context`, `/login`, `/embed/*`, and the tokenised `/docs/`, `/timeline/`,
  `/report/` pages. Run `npm run audit:clipping <url>` against them. It needs `npm i --no-save playwright-core` plus a
  Chromium; in a Claude Code web session one is already installed, locally you may need
  `npx playwright install chromium`.
- **`/production-ready` is how you verify the public scanner.** It renders the real
  `PublicScanner` component inline (the same one `/embed/pulse` serves in an iframe), so it is
  the one place you can screenshot that component with no auth and no database.
- **`/demo/**` is your way in to a gated screen.** The 16 sales demos render the *real* components
  on mock data and are public, so `/demo/care`, `/demo/docs`, `/demo/portal` … are drivable. Layout
  work on an `/app` screen should be verified through its demo before you call it done.
- **Demo Co is the other demo: a real workspace (§366).** Platform → Demo workspace makes it, and
  the business switcher opens it. Every demo seed route (`/api/dev/seed-*-demo`, the block
  gallery) writes there, never into Gitwork's workspace, so seeded data won't appear where you are.
- **A state behind a click needs its own harness.** `audit:clipping <url>` only sees the page as it
  first loads, so anything two clicks deep is unaudited. `scripts/audit-clipping.mjs` exports
  `AUDIT` for exactly this: drive the page with playwright, then
  `page.evaluate(`(${AUDIT.toString()})()`)` in each state.

Both audits have a `--self-test`. Run it before trusting a clean report:

```bash
npm run audit:ui -- --self-test
npm run audit:clipping -- --self-test
```

## 6. Finding your way around

- `src/app/(app)/app/**` — the internal app routes · `src/components/**` — UI by module
- `src/server/{domain}.ts` — business logic, one file per domain; agents in `{domain}-agents/`
- `src/hooks/**` — React Query hooks · `src/lib/api.ts` — fetch helpers
- `prisma/schema.prisma` — the schema (70+ models)
- `CLAUDE.md` §4 has the sidebar-label → route → server-module map. **One thing to internalise:** a
  module is known by up to three different names. Four of them also have a legacy route that still
  resolves — use the canonical one in anything new:

  | Sidebar | Canonical route | Legacy route | Server module |
  |---|---|---|---|
  | Portal | `/app/portal` | `/app/clients` | `clients` |
  | Care | `/app/care` | `/app/support` | `support` |
  | Staff (was Code) | `/app/staff` | `/app/code`, `/app/codeclear/**` (Developers `/app/staff/developers`, Hiring `/app/staff/hiring/**`) | `codeclear` |
  | Docs | `/app/docs` | `/app/proposals` | `proposals` |

  `MODULE_PATHS` in **`src/server/auth/module-gate.ts`** is the source of truth for which is
  canonical, and for which permission gates each route. **Moving a page? Redirect its old path in
  `next.config.ts`** (`LEGACY_APP_REDIRECTS`, §371), not with a page that only calls `redirect()`:
  the config carries the query string across and renders nothing, and
  `src/__tests__/legacy-app-redirects.test.ts` fails if an old path stops landing. A page stub is
  only for a redirect config can't express (Care's `/app/support/**` translates its query).

  **Dispatch's settings live at `/app/dispatch`** (§371), not in Settings: its switch and AI
  spend, knowledge base, library and Tune Dispatch, Super Admins only. Link there with
  `dispatchHref()` from `src/lib/dispatch/page.ts`.

  **Docs holds two editors, not one** (§194): **Blocks** (`/app/docs/[id]`, the section builder)
  and **Press** (`/app/docs/press/[id]`, Word-compatible `.docx`). They share one library and one
  permission — but only Blocks stores its content as `DocumentSection` rows; Press keeps a file on
  the `Document` itself and saves through `/api/documents/[id]/file`. If you are writing something
  that walks a document's sections, decide what it should do with the one that has none.
  **New documents are Press only** (§341): "+ New Document" opens the Press template gallery
  (`NewDocumentGallery`). No UI creates a Blocks document any more; the ones that exist still open,
  edit, share and sign. Don't add a new way in to Blocks.
  **Never build a document URL by hand** — call `documentHref()` from `src/lib/document-href.ts`,
  or a Press document lands in Blocks, which shows an empty block list over a .docx it cannot see
  (§238). There was a third editor, **Grid**, until §247. `GRID` and `Document.gridDoc` still
  exist so it can come back without a migration, but nothing reads or writes them — don't build
  on them.

  **The sidebar is not the full list of surfaces.** It holds the products (Foundry HQ ·
  Pulse · Staff · Docs · Portal · Monitors · Backstage · Studio) plus Handbook (Care's screens are hidden for now, §277), and everything else has an
  entry point instead — the labs in **Settings → Labs** (and, for platform admins
  only, the Platform console of every business), Analytics, Starters, Money and My work
  as cards in **HQ's header** (Money only for Super Admins and `clients.viewFinancials`; My work and Starters for everyone inside, My work private to each person, §282, §289), Settings and view-as in the **profile flyout**. Adding
  a surface? CLAUDE.md §4a decides where it goes; a new sidebar item is almost never the answer.

**Picking up a client's product?** Its newest Pulse scan has a **Handover** tab (how to run it, what to
open first, every page, route and setting), and **Pulse → To do** lists the serious open findings across
every project. The Handbook's "Using Pulse" is the two-minute guide.

**Schema changes:** the deploy runs `prisma db push` *without* `--accept-data-loss`, and Prisma's
safety check is all-or-nothing per push — so if your diff drops anything, **the whole sync is
skipped including the additive parts**, and the live DB silently never gets your new column. Read
`CLAUDE.md` §2 before touching `schema.prisma`. Every deploy snapshots the database into
`backups/pre-deploy` on the VPS before the push (newest three kept); a deploy that can't take one
stops with the old release running (§353).

**A 500 from `fromError` is now logged and alerted** (§353), and a Prisma error's text is replaced
with a generic line. Throw an error with a `status` for anything the person should read.

## 7. When in doubt

**Connecting a desktop MCP client?** Use a Streamable HTTP server URL, then authenticate.
Desktop callbacks use HTTP loopback addresses; Foundry supports `127.0.0.1`, `[::1]`
and `localhost` through its existing DCR + PKCE flow. See [MCP desktop auth](docs/mcp-desktop-auth.md)
for setup and the old `invalid_client_metadata` registration error.

Ask Dan (dan@gitwork.co.uk). Two things worth asking about rather than guessing: anything that
changes the database schema, and anything that changes shared CSS in `globals.css` or a shared
primitive (`widget-card`, `widget-header`, `app-table`, `<Modal>`) — a change there is never local,
so grep every caller first.
