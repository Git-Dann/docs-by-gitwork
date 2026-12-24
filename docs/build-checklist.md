# Build checklist — run this before you open a PR

> The standing quality bar for anyone building in Foundry. It exists so a change ships correct the
> first time and nobody has to find the same four classes of defect by hand again.
>
> Related: [`docs/mobile-playbook.md`](mobile-playbook.md) is the *how* for responsive work —
> read it before touching layout. This file is the *gate*.

---

## 1. The one command

```bash
npm run verify
```

> ⚠️ **`verify` now runs `audit:ui --self-test` before `audit:ui`, because CI does and it
> previously did not.** That gap shipped a red PR with a green local run: a new audit rule was
> added without its self-test fixture, `npm run verify` passed locally, and CI failed on the
> separate self-test step. Local green must mean CI green, or the gate is theatre.

That runs, in order: `prisma generate` → `tsc --noEmit` → `eslint` → `vitest` →
`audit:dependencies` → `audit:ui --self-test` → `audit:ui`.
It needs no database, no secrets and no running server, so it works on a fresh clone
(`npm install` first).

⚠️ **One blind spot, from vendoring the editor (§225/§229).** `npm audit` reads the lockfile, so
the vendored workspaces' own dependencies **are** still audited — they are real lockfile entries
(`vendor/docx-editor/packages/*`, nested deps included). What is no longer audited is an advisory
against **`@casualoffice/docs` itself**: Foundry no longer depends on it from the registry, so if
one is published for `1.4.2`, nothing here will say so. The vendored tree is pinned at that
version (`vendor/docx-editor/packages/react/package.json`); check it by hand when reviewing
advisories, the same way you would any other first-party code.

**`audit:dependencies` gates the two trees at different levels (October 2026):** production
dependencies fail at **high**, dev-only dependencies at **critical**. A single `--audit-level=high`
over everything had become unpassable: `braces` (via `eslint-config-next` → `fast-glob` →
`micromatch`) carries a high stack-exhaustion advisory affecting **every** published version, so
there is no upgrade, and npm's only "fix" is downgrading `eslint-config-next` to 14. It is lint
tooling, never in the runtime image, and only reachable through attacker-supplied glob patterns. A
gate that cannot pass stops being run. When you see a high advisory, fix it with
`npm audit fix --package-lock-only` first (patch bumps within the existing ranges); only reach for
the split if the advisory is dev-only **and** has no fixed version.

A **`pre-push` hook** (`.husky/pre-push`) runs it automatically when you push to `main`, and refuses
the push if it fails. It deliberately does **not** fire on a feature-branch push: there, CI reports
on the PR *before* you merge, so a local gate would only slow you down. On `main` the deploy waits
for CI to pass (§435), so a failure never reaches production, but the hook still keeps a broken
commit off `main`, where everyone else would pull it.
`git push --no-verify` bypasses it — on `main`, don't, unless you've just run `verify` yourself.

**CI runs the same chain plus a real `next build`** on every PR via
`.github/workflows/checks.yml`. If you're changing anything structural (a server/client boundary,
a route, `generateStaticParams`), run the build locally too — `tsc` won't catch those:

```bash
npx next build
```

Use `npx next build`, **not** `npm run build`: the npm script runs `prisma db push` first and would
mutate whatever database `DATABASE_URL` points at. For the same reason CI never calls the npm
script. (`next build` itself needs no database — it compiles and prerenders all 101 static pages
without one.)

In CI that build runs as `next build --no-lint` with `NEXT_SKIP_BUILD_CHECKS=1`, which skips Next's
own typecheck: `tsc` and ESLint have already run as their own steps, and doing them twice in one
runner shut it down (Dec 2026). The Docker build that deploys skips them for the same reason (it ran
out of memory there too), so **`npm run verify` and CI are the typecheck and lint gate**; a plain
local `npx next build` still runs both.

---

## 2. What the UI audit checks, and why each rule exists

`npm run audit:ui` (`scripts/audit-ui-standards.mjs`) reads **source**, so it covers the
auth-gated `/app` screens that the runtime clipping audit can't reach. Every rule below is a
defect that has actually shipped here at least once.

| Rule | Fires when | Why it matters |
|---|---|---|
| `SELECT-CHEVRON` | a `<select>` has none of `app-select` / `app-select-compact` / `app-input` / `app-select-chevron` | A native `<select>` paints the OS chevron **inside** the box with no reserved padding, so a long value runs underneath it. This is the Deck bug in `CLAUDE.md` §30, and it recurred twice more in `starters` and `Care`. |
| `SELECT-PAD` | `app-select-chevron` with less than 24px right padding | That helper draws the arrow from 7px to 20px in from the right edge. Below `pr-6` the value sits under the chevron. |
| `TEXTAREA-PAD` | a `<textarea>` with horizontal padding but no vertical padding | A textarea is multi-line: with `px-3` alone the first line is flush against the top border. |
| `INPUT-PAD` | a text input that draws its own border but has no horizontal padding | Text flush against the border — the most common "padding in the text boxes" complaint. |
| `FIXED-WIDTH` | an unprefixed `w-[≥380px]` / `min-w-[≥380px]` with no cap, scroller, or desktop-only guard | Applies at every width, so it pushes a 390px phone sideways (`PAGE-X` in the mobile playbook). |
| `TABLE-SCROLL` | a table that **cannot shrink** (px `min-w`, fixed-px `<col>`, nowrap cells) with no scrollable ancestor | Tables scroll, they don't reflow. Note `overflow-hidden` is not a scroller — it clips the overflow away unreachably. |
| `MODEL-LITERAL` | a real model id hardcoded in `src/server/**` or `src/app/api/**` | `DEFAULT_MODELS` in `ai-provider.ts` is the single source of truth. A duplicated `?? "claude-sonnet-5"` keeps the old default when that table is bumped, so a workspace silently pays for the wrong model. |
| `WEAK-PRIVILEGE` | a value from `requireAuthedUserOrDefault` is then used to prove a role (`isAtLeast(x.role`, `assertSuperAdmin(x`, …) | That helper falls back to the **default workspace owner**, who is a Super Admin — so the check *passes* for an identity-less caller instead of returning 401. Its own docstring forbids this use. Use `requireAuthedUser` (throws 401 with no identity), then assert. Found live in `api/dev/sync-bigwedge-status`, July 2026. |
| `ROBOTS-DISALLOW-ALL` | a `MetadataRoute.Robots` file containing a bare `disallow: "/"` | De-indexes the whole origin, and flips Pulse's `aeo_ai_crawlers_allowed` from PASS to WARN because every AI crawler counts as fully blocked. Use path-scoped entries and keep `allow: "/"` as the base rule. One character between "tidy crawl rules" and "invisible to search". |
| `UNDEFINED-CLASS` | An `app-*` / `widget-*` / `button-*` class in a `className` that `globals.css` never defines. **The one UI defect nothing else can catch** — `tsc`, `eslint` and `vitest` never look inside class strings, and `audit:clipping` needs a reachable page. DESIGN.md documented `button-primary` while the implementation was `app-button app-button-primary`, so every button in the Provenance register shipped with no background, border or padding, and icons stacked above their labels. Scoped to our own prefixes, so Tailwind utilities are never flagged. |
| *(vitest)* `design-md-classes` | The **doc direction** of the same guard: every `app-*` / `widget-*` class DESIGN.md names must exist in `globals.css`. `UNDEFINED-CLASS` stops you *using* a class that isn't there; this stops the spec *telling* you to. DESIGN.md had drifted to seven fictional class names, and one component comment proved a second build had hit the trap and worked around it silently. Names deliberately cited as absent live in a justified `DELIBERATELY_ABSENT` map, with a second test that fails if one of them ever gets implemented. |

**Run the self-test before trusting a clean report.** The rules are heuristics over source, and a
clean pass from a rule that has stopped firing is worse than no rule:

```bash
npm run audit:ui -- --self-test    # asserts each rule fires on the defect AND stays quiet on the fix
npm run audit:ui -- --rule=SELECT-CHEVRON
npm run audit:ui -- --warn-only    # report without failing the exit code
```

### When the audit is wrong

These are heuristics, and a false positive means the *rule* needs narrowing — not that the finding
should be silenced at the call site. Every exclusion in the script carries a comment saying why
(`ai-pricing.ts` is a rate card; `pulse-checks/` sniffs model names in scanned HTML; the starters
catalog uses `claude-*` slugs as tags). Add to those lists with a reason, and add a self-test case
proving the rule still fires on the real defect.

---

## 3. What the audit cannot see — still on you

The static audit and the clipping audit between them catch "unreachable" and "unpadded". They do
**not** catch "looks wrong". Two real examples from `CLAUDE.md` §30 that no detector found:

- A split control whose two halves disagreed on their corner radius, so the seam read as a cropped
  edge. Nothing was clipped; a screenshot caught it.
- A native `<select>` at 110px wide whose value ran under the chevron. Recoverable, so the clipping
  audit stayed quiet by design.

So for any visual change:

1. **Blast-radius check first** — is the thing you're editing a shared primitive
   (`widget-card`, `widget-header`, `app-table`, `<Modal>`, a field class in `globals.css`)? Grep
   every caller. See `docs/mobile-playbook.md` §2.
2. **Both ends of the split** — the desktop ↔ mobile break is at `lg` (1024px), not `md`. Check
   base (<640), the 640–1023 tablet band, and `lg+`. Unprefixed utilities apply at *all* widths.
3. **Run the clipping audit on anything reachable** —
   `npm run audit:clipping http://localhost:3000/<path>`, self-test it first. Repeat it with
   `--theme=dark` (or open a `/demo` page with `?theme=dark`): the demo follows the theme, so
   dark mode can be checked like light (CLAUDE.md §131). Public pages
   (`/`, `/production-ready`, `/api-docs`, `/context`, `/embed/*`, `/docs/[token]`,
   `/timeline/[token]`, `/report/[token]`, `/login`) can be driven headlessly; Chromium is
   preinstalled.
4. **Deck** has its own gate: `npm run deck:verify` (and rebuild + commit `public/deck/index.html`
   if you touched `vendor/bento`).

### Measuring contrast on a rendered page — two traps that silently give you nonsense

Any new coloured chip, badge or label needs its contrast **measured**, not eyeballed: the August
2026 `/login` incident was dark ink on a dark surface at **1.04:1**, and nothing in the gate looks
at colour. Measure it in headless Chromium against CSS **built from your own tree**, and know
these two, because both return a confident wrong number:

1. **Tailwind v4 emits `oklch()`, and Chrome leaves it in oklch form in computed style.** Parsing
   the numbers out of `getComputedStyle(el).color` therefore reads L / C / H as if they were
   R / G / B — a real reading was `fg=0,0,277`, with a channel above 255, scored against an equally
   bogus background as "1.03:1 FAIL". **Resolve every colour through a 1x1 `<canvas>`**
   (`ctx.fillStyle = css; ctx.fillRect(0,0,1,1); getImageData(...)`), which always hands back sRGB
   bytes whatever the source notation.
2. **The dark-mode remap uses translucent overlays.** `[data-theme="dark"] .bg-indigo-50` becomes
   `rgba(96,165,250,0.12)`, so treating the declared background as opaque scored a perfectly
   readable chip at **1.17:1**. **Composite every alpha layer down to the first opaque ancestor**
   before computing the ratio — and do the same for the foreground, which can also be translucent.

Judge against **AA 4.5:1**: a 10px uppercase chip is *not* "large text" (that needs 18.66px bold or
24px normal), so the 3:1 allowance does not apply to the mono labels used all over this UI. Check
**both** themes — a pairing that passes on cream can fail on navy and vice versa, since only some
colour families are remapped (`bg-indigo-*` is, `bg-violet-*` is not; neutral / slate / zinc / gray
are not remapped at all).

---

## 4. Verification honesty

**Only `main` deploys to production** (the Fasthosts VPS, `CLAUDE.md` §23).

**Staging exists, on request** ([`docs/staging.md`](staging.md), §148): Actions → "Deploy to
staging" puts any branch, tag or commit on `staging.foundry.gitwork.co.uk`, on its own database,
health-checked. It never runs by itself and never touches production. Use it when a change needs
real infrastructure; it is not a gate.

**There are no per-PR previews.** Vercel built one per PR until Nov 2026; it was retired (its
builds ran out of memory, it was backed by the stale Neon rollback database, and nothing served
production from it). Verify a branch locally instead:

- **Public routes:** run the dev server and `npm run audit:clipping http://localhost:<port>/<route>`,
  or drive the `/demo/**` pages, which carry real components over fixtures.
- **`/app` pages:** the smoke suite (§4c) signs in for real against a seeded database. For the
  detail of one screen, use the `/demo/**` equivalents, or the `renderToStaticMarkup` +
  compiled-CSS technique (`CLAUDE.md` §39.1).
- **Some public paths have real side effects.** `POST /api/public/pulse/scan` permanently burns
  that email's one free scan, writes a `PulseLead`, and emails the admins. Reachable is not free.
- Never call something "verified" that wasn't actually exercised. `npm run verify` output is the
  evidence; paste it. If a change only got a typecheck and a reasoned read, say exactly that, and
  hand over a precise capture list — the page, the 2–3 viewports, the specific elements — never
  "please check everything".

### 4a. The baseline: proving nothing broke (`npm run test:baseline`)

Added for the multi-tenant work (`docs/multi-tenant-roadmap.md`), where the rule is that Gitwork
sees **no change** unless the change is deliberate. `scripts/baseline.mjs` visits every `/demo`
page (following their links, so new demo pages join automatically) plus the public pages, at 390,
768 and 1440px. It compares them against `tests/baseline/snapshot.json`:

- **STATUS, CRASH, BLANK, PAGE-X:** the page answers, throws nothing, renders real content and
  doesn't scroll sideways. Console noise from having no local database or secrets is ignored;
  anything else in the console fails.
- **CONTENT:** every title, `h1`/`h2` and widget header recorded at baseline must still be there.
  Numbers are folded, so dates and counts don't make it flaky. New content is fine; missing
  content fails.
- **CLIPPING:** the clipping audit (§3a of the mobile playbook) may not find *more* than it did at
  baseline.
- **GATE:** `/app` and `/deck` still redirect to sign-in, `/api` still refuses an unauthenticated
  call, and `/api/health` still answers.

Run it against a dev server started with any `API_KEY` and `AUTH_SECRET`. Without them the gates
see local-mode behaviour, not production's.

```bash
API_KEY=x AUTH_SECRET=y npx next dev -p 3100
```

```bash
npm run test:baseline
```

**A deliberate change is recorded with `npm run test:baseline -- --update` in the same PR**, so the
diff of `snapshot.json` shows the reviewer exactly what moved. `--update` refuses to record a run
with a status, crash or gate failure, because a baseline that starts broken proves nothing.

Not in CI (no browser there). **Run it before any PR that touches a page**, not only the
multi-tenant ones — nothing else runs it, so the snapshot drifts silently. The first full run
after it had been left alone reported 23 problems across 62 pages, of which 15 were deliberate
changes from six different PRs and the rest were a real client-facing defect (the A4 cover was
cut off on a phone) that had been ratcheted in rather than fixed.

⚠️ **Do not pipe it.** A shell pipeline's exit status is the LAST command's, so
`npm run test:baseline | tail -40` reports `tail`'s success and the failures scroll past as
ordinary output. Redirect instead, and read the code:

```bash
npm run test:baseline > /tmp/baseline.txt 2>&1; echo "EXIT: $?"
```

⚠️ **And an exit code is not evidence that the work happened.** The same mistake in its general
form: a step that exits 0 has not necessarily *done* anything. **An empty script is executable,
exits 0 and prints nothing** — which is exactly how a 0-byte `run-cron.sh` passed the deploy's
smoke test and stopped every scheduled job for two days (§145), while a stale log and a
`cmp`-match of empty against empty made it look healthy. Assert on the **output the step is
supposed to produce**, not on `$?`: the smoke test now requires the runner's own
`jobs HTTP 2xx` line. When a check and the thing it checks can both be empty, it is not a check.

⚠️ **`CHROMIUM_PATH` may be needed.** The script looks for `<root>/chromium` and
`<root>/chromium-*/chrome-linux{,64}/chrome` under `PLAYWRIGHT_BROWSERS_PATH` (default
`/opt/pw-browsers`). Where the install does not match, point at the binary:

```bash
CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npm run test:baseline
```

⚠️ **`--update` rewrites every page, and cannot be scoped** — it refuses `--only`. So everything
else has to be green first, and the diff includes any page the crawler has newly discovered.

### 4b. Two businesses can't see each other's data (`npm run test:isolation`)

The gate before any other business can sign in (`docs/multi-tenant-roadmap.md`, Phase 2).
`tests/isolation/` seeds two businesses into a throwaway Postgres:
- **A** uses the Gitwork slug.
- **B** is a second business.

Every text field carries a marker (`ISO-A-…`, `ISO-B-…`).

It then calls **every API route handler** as a Super Admin of one business, with the other
business's ids in the path, in both directions:
- **Reads:** every route.
- **Writes:** PATCH/PUT/POST/DELETE, on every route whose path names the other business's row,
  with a realistic body from `tests/isolation/bodies.ts` (JSON, an image upload or the Press
  `.docx`) whose own ids also point at the other business (§369). Fixture ids are cuid-shaped so
  those bodies pass validation. **A new write route needs an entry there.**

Each call gets a verdict:

| Verdict | Meaning |
|---|---|
| `LEAK` | The response contains the other business's marker. |
| `WROTE` | The other business's rows changed. The rows are read back after every write. |
| `refused` | 401, 403 or 404. |
| `rejected` | Another 4xx. **This proves nothing**: the route refused the body before deciding whose row it was. On a write it fails the suite (`UNPROVEN_WRITE_CEILING = 0`); give the route a body in `bodies.ts`. A GET can still end here. |
| `isolated` | 2xx with nothing of the other business in it. |
| `error` | 5xx or a throw. **This proves nothing either**, and on a write it fails the suite too. |
| `uncovered` | The suite couldn't fill a path segment. Map it in `harness.ts` (`fill` / `ID_BY_PARENT`). The count can only go down (`UNCOVERED_CEILING`). |

What is real and what is stubbed:
- **The real code runs:** identity, the access checks and every Prisma query. Identity arrives
  through the mobile headers the middleware forwards.
- **Stubbed:** `auth()`, `next/headers`, `next/cache`, `after()` (dropped) and outbound `fetch`
  (blocked). First-time setup keeps only its lookup ("the Gitwork workspace" = A).

`tests/isolation/known-leaks.json` records the crossings that exist today, because today's code
still serves the Gitwork workspace to everyone. The suite fails when:
- a route crosses that is **not** on the list. Fix the route; never add it to the list.
- a listed crossing **no longer happens**. Rerun with `ISOLATION_UPDATE=1` and commit the smaller
  file.

**The list is the Phase 2.2b worklist, and an empty list is the gate.** The full result of the
last run is in `tests/isolation/.report.md` (gitignored).

Both local databases need **pgvector** since §364 (`KnowledgeChunk.embedding` is a `vector`
column, and the scripts create the extension before the schema push). Install it once:

```bash
sudo apt-get install -y postgresql-16-pgvector
```

```bash
./scripts/isolation-db.sh
```

```bash
npm run test:isolation
```

The script starts the local PostgreSQL 16 cluster, recreates `foundry_isolation` and applies the
schema. It refuses any database with another name. CI runs the same suite in its own `isolation`
job against a Postgres service on production's image (`pgvector/pgvector:0.8.7-pg17-bookworm`, §246). One run takes about 100 seconds.

Scheduled jobs have their own file, `tests/isolation/crons.test.ts`. It checks that the docs backup
never borrows another business's Google account.

`tests/isolation/writes.test.ts` is the stronger check for the main writes (tasks, clients,
documents and the Press file, comments, wiki pages and Pages, meetings, My work, Needs you,
monitors, releases, requests, the Dispatch library). Each case attacks in both directions, reads
the target rows straight from the database to prove they didn't change, then sends the same body
as the owner, which must work: so a refusal can't come from a broken body (§369).

`tests/isolation/business-data.test.ts` exports one business and deletes it, and counts every
table before and after to prove the other business is untouched (§369).

**Not covered:** the middleware's module gate (the suite calls handlers directly), webhooks, and
anything an `after()` would have done.

### 4c. The signed-in app opens in a browser (`npm run test:smoke`)

`/app` is behind sign-in, so before this nothing loaded a real `/app` page before it reached
production: unit tests render components, the baseline only covers `/demo`. `scripts/smoke.mjs`
signs in as a seeded Super Admin and opens the main pages at **390px and 1440px**:

`/app` · `/app/portal` · a client page · `/app/pulse` · `/app/docs` · `/app/care` · `/app/monitors` ·
`/app/staff` · `/app/backstage` · `/app/money`

Each must answer 200 and stay on its own URL, throw no uncaught error and log no console error,
not show Next's "Application error", render its page header, and not scroll sideways.

- **Data:** `scripts/smoke-db.sh` (re)creates `foundry_smoke` (it refuses any other name), applies
  the schema and seeds the isolation suite's two businesses (`tests/smoke/seed.ts`).
- **Sign-in:** the test mints an Auth.js session cookie itself, with the server's own
  `AUTH_SECRET`. The token holds the seeded user's id and the session version; the app's own jwt
  callback reads the role, permissions and workspace from the database. ⚠️ **Never add a test-only
  sign-in route or bypass to the app** for this.
- **Adding a page:** add it to `PAGES` in `scripts/smoke.mjs`. A console line can only be ignored
  if it is the browser's own noise (`IGNORED_CONSOLE`), never an error from the app.

```bash
./scripts/smoke-db.sh
npx next build                                   # once; never `npm run build`
AUTH_SECRET=smoke npm run test:smoke             # starts next start on :3200, runs, stops it
# or, against a dev server already running on the seeded database:
SMOKE_URL=http://localhost:3200 AUTH_SECRET=<its secret> npm run test:smoke
```

Needs `playwright-core` (`npm i --no-save playwright-core`; not a repo dependency) and a Chromium
(`CHROMIUM_PATH`, else `/opt/pw-browsers` or the system Chrome). CI runs it in its own `smoke` job:
a production build against a pgvector Postgres service, the system Chrome, about two minutes
for the suite itself after the build.

**Not covered:** clicking through a page, dialogs, the other `/app` pages, dark mode and other
widths. It proves the pages open, not that every feature on them works.

---

## 5. AI cost discipline

Foundry pays per token, so this is a correctness concern, not a preference:

- **Never hardcode a model.** Resolve through `resolveAiConfig(workspace)`; fallbacks come from
  `DEFAULT_MODELS`. Enforced by `MODEL-LITERAL`.
- **Prefer `completeText()`** from `src/server/ai-provider.ts` for new calls — it marks the system
  prompt with `cache_control: ephemeral`, routes `tier: "light"` to Haiku, and records usage via
  `recordAiUsage` for the cost dashboard. A raw `new Anthropic()` call site gets none of that for
  free.
- **Cache the response, not just the prompt.** Anthropic prompt caching only applies above a
  ~1024-token system prompt, so for short prompts the win is a *response* cache — the
  `AiResponseCache` / `getCachedAiResponse` pattern, keyed on a hash of the inputs (see
  `proof/analyse`, the Curator, the Foreman).
- **Expensive agent passes default OFF** and skip entirely when there is nothing to review — the
  Curator's consolidation and the Foreman's narrative are the reference implementations.
