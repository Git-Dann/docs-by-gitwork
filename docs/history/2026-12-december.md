# December 2026

Foundry by Gitwork — what changed, and what it cost to learn. Split out of `CLAUDE.md`
so the rules stay small enough to read. The section numbers continue November's, because the
code cites them. `CLAUDE.md` indexes every section here.

---

## 176. Recent Changes (December 2026) — A client's DESIGN.md: the brand's rules for people and LLMs

Dan, 1 Dec, on Campfire's Design System page: "we need … a strict design.md file for campfire.
This must be the golden rule set that they can use for their llms and building."

- **`buildDesignMd(tokens)`** (`src/lib/design-system/design-md.ts`, tested) writes it from the
  client's own design tokens, so it can't drift from the page. Pure and deterministic like
  `guidelines-content.ts`: every value is quoted from the tokens, and a group the tokens don't
  carry is left out, never invented.
- **Written for an LLM to obey:** a "how to use this file" preamble (MUST/NEVER, "stop and ask"
  rather than invent a value), numbered golden rules (palette only, named fonts and sizes only,
  spacing scale, radii, shadows, button variants, WCAG 2.2 AA, logo, UK English when the brand
  voice says so), then the tables (colour, ramps, gradients, type scale, spacing, radius,
  shadows, buttons, inputs, badges, alerts, empty states, logo), do/don't, the `:root` CSS
  variables, "Still to confirm" for any token group imported at LOW/MEDIUM confidence, and a
  ship checklist.
- **Where it is:** a **DESIGN.md** button beside Download on every client's Design System page
  (and **Copy DESIGN.md** in its ⋯ menu, to paste into an assistant), a **↓ DESIGN.md** button on
  the shared brand page and the client's wiki view, and `DESIGN.md` at the root of the
  "Download" ZIP, named in its README.
- Tests: `design-md.test.ts` (values quoted, rules phrased as constraints, low-confidence groups
  flagged, a `|` in a value can't break a table row, empty groups omitted with no `undefined`,
  deterministic, and the ZIP carries it).

---

## 177. The MCP's `list_tasks` includes archived tasks, rather than returning only them

Found while filling in Campfire's wiki: `list_tasks(client: "campfire", includeArchived: true)`
returned **0 tasks** on a client with a full board. The tool says it "returns active tasks by
default; pass includeArchived to include archived", but the handler passed the flag through as
`listTasks({ archived: true })`, which is the Archived tab's **only-archived** filter. So asking
for more got you less, and a client with nothing archived looked empty.

- **`listTasks` takes `includeArchived`** (`src/server/tasks.ts`), which drops the `archivedAt`
  filter so active and archived come back together. `archived: true` still means archived only,
  so the board's Archived tab and `GET /api/tasks?archived=true` are unchanged.
- **The MCP handler passes `includeArchived`** (`src/server/mcp/handler.ts`), matching its
  description.
- Test: `list-tasks-archived.test.ts` covers all three: the default (active only), `archived`
  (archived only) and `includeArchived` (both, and it wins over `archived`).

---

## 178. The client moves a release's dates on their Board Timeline

Big Wedge plan their own releases, and Luke asked to be able to move them. Until now only the team
could: the calendar button beside each release on the Timeline only appeared on the internal wiki,
so a slipped release sat red on the client's link until someone at Gitwork moved it.

- **The client gets the same calendar button on their link** (`wiki-board-section.tsx` passes
  `onEditDates` for `audience === "client"` on a public target). Their form has **dates only**
  (`datesOnly`): the changelog number stays the team's, as do the version, name and document.
- **A new hardened route**, `PATCH /api/wiki/[token]/board/releases/[releaseId]`, has the same
  shape as the key-dates route: `resolveBoardWriter`, `assertBoardWriteRate`, and a `.strict()`
  `boardReleaseDatesSchema` that refuses any field except `startDate`/`endDate`.
- **`updateReleaseDatesForBoard`** (`src/server/wiki-board-release-dates.ts`) scopes the release
  to the writer's client in the WHERE, so another client's release is a 404. It checks the end
  against the start *after* merging with the stored dates, so moving only the end can't put it
  before the start. It runs under the board's per-wiki lock and pays into the Schedule's date
  quota (`"keyDate"`, now worded "date changes": 60 an hour, 300 a day).
- **The team is told** (`tasks.client_request` to the client's team, grouped per release), with
  the old and new dates. Saving the same dates tells nobody.
- A Forge re-import never writes release dates (it only backfills `externalRef`/`docUrl`), so a
  date the client sets stays.

Tests: `src/server/__tests__/wiki-board-release-dates.test.ts` (scope, quota, lock, notification,
schema). The cross-client case was checked by removing `clientId` from the WHERE: it failed, then
passed once restored.

---

## 179. A release can be hidden from the Board Timeline

Luke (Big Wedge) wanted to remove old releases from the Timeline. Deleting a release is the team's
call and loses its history, so he can **hide** it instead: the Timeline stays clean and nothing is
lost.

- **`ClientRelease.timelineHiddenAt`** (additive). A hidden release, and its cards, are off the
  Timeline for everyone looking at the client's Board, the team included. The cards stay on the
  Board, the Table and the Schedule.
- **"Show hidden (n)"** appears beside Show approved and Show completed whenever something is
  hidden, and brings those releases back (dimmed, with an eye-slash). A hidden release doesn't count
  towards "behind schedule" or "completed".
- **Hide and Show on timeline** sit in the release's calendar popover (§178), so whoever can move a
  release's dates can hide it: the client on their link (`PATCH /api/wiki/[token]/board/releases/
  [releaseId]` with `{ hidden }`), the team through `/api/releases/[id]` with `{ timelineHidden }`.
  Hiding twice keeps the first time it was hidden. A client hiding or showing one tells the team,
  grouped per release.
- **Fixed while here:** `releaseUpdateSchema` had no `changelogVersion`, so zod stripped it and the
  Timeline popover's "Changelog version" field (§162) has never saved for the team. It's in the
  schema now, with a test.
