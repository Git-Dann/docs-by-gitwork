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

---

## 180. Pages: free-text pages in a client's wiki

A home for anything that doesn't fit another section: FAQs, descriptions, sources of truth, who to
ask. **The team and the client both write them**, any number per wiki, in a WYSIWYG editor.

- **Model:** `WikiTextPage` (title, Markdown `content`, `orderKey`, `teamOnly`, who created and
  last saved it, soft `archivedAt`) and `ClientWiki.pagesEnabled`. Additive. The section id is
  `pages`; on the DTO it is `freePages`, because `WikiDTO.pages` is already the wiki's doc pages.
  The six existing doc pages (IA, Dev guide, …) are **not** converted: Dan chose "new Pages only for
  now".
- **Stored as Markdown**, so the client's wiki, search, the MCP and Dispatch read a Page like any
  other wiki page. `src/lib/wiki-pages/markdown-page.ts` is the editor seam (TipTap 3.29.2 +
  prosemirror-markdown), the wiki's sibling of Docs' `markdown-doc.ts`, under the same rule: ⚠️ **the
  editor may express only what `renderWikiMarkdown` draws.** So: headings 1–3, bold/italic/code/links,
  nested bullet and numbered lists, quotes (one `> ` line per paragraph), code blocks, rules and
  tables (one paragraph per cell; the first row is always the header). No strikethrough,
  underline or images, because the renderer has none. A page written by hand or through the MCP
  round-trips unchanged (`src/lib/__tests__/wiki-page-markdown.test.ts`).
- **Fixed in the renderer:** a `\|` inside a table cell now stays in the cell (GFM's escape). The
  renderer used to split on it, so a cell containing a pipe broke its row.
- **The wiki renderer reads backslash escapes** (`renderInline`'s new `backslashEscapes`, on for the
  wiki only). The editor escapes text that would otherwise read as Markdown (`2 \* 3`, `\[draft\]`,
  a line starting `- `), and without this the client saw the backslashes. Found by checking the
  editor in `/demo/wiki`. ⚠️ Docs' serializer (`src/lib/sections/markdown-doc.ts`) escapes the same
  way and its renderer doesn't read escapes, so the same stray backslash is likely there too: not
  changed here.
- A table's blank body rows aren't saved (the editor inserts a table with a spare one).
- **Who may do what.** The team on the internal wiki (`/api/clients/[slug]/wiki/text-pages/**`,
  DEVELOPER+ in client scope; switching the section on or off and restoring are "manage"). The
  client on their link (`/api/wiki/[token]/text-pages/**`, `resolveTextPagesWriter`): a signed-in
  wiki user writes as the client, staff as the team, anyone else gets a 401. A per-section link
  only works if it's this section's. Every query is scoped to the wiki in its WHERE.
- **Team-only pages:** only the team can set it. The client's copy never carries one (`forPublic`
  and `listTextPages("client")`), and opening, saving or deleting one is a 404 to them. The client's
  schemas reject the field outright.
- **Two people on one page:** a save carries the `updatedAt` it was made from and lands only if
  that's still current (checked in the same `updateMany`). Otherwise it's a 409 that says so, rather
  than overwriting the other person's words.
- **Deleting is soft.** A client's delete (or new page) tells the client's team, grouped per client.
  The team's Pages view has a "Deleted pages" list with Restore. A client's writes are capped at 240
  an hour per wiki; a wiki holds up to 100 pages.
- **Visible to the client once switched on, even empty:** they write here too, so an empty section
  is an invitation, not a broken link (unlike the read-only sections' "enabled AND content" rule).
- **Also fixed:** the per-section share route kept its own copy of the shareable sections (13 of
  them), so the Access toggle for Comparisons, Board, Updates, Metrics and the rest 400'd. It now
  validates against `SHAREABLE_SECTIONS` in `server/wiki.ts`, and the wiring test pins that.
- The MCP can switch the section on (`enable_wiki_section` → `pages`). Dispatch and the MCP read
  Pages from §182.

Tests: `src/server/__tests__/wiki-text-pages.test.ts` (scope, team-only 404, 403 on the client
setting `teamOnly`, the 409 stale save, soft delete + restore, the hourly cap) plus the section
wiring, visibility, dashboard and page-actions tests.

---

## 181. Docs no longer shows stray backslashes, or italics inside a word

Found while building Pages (§180): typed text that *looks* like Markdown came out wrong on the
client's document.

- **The backslashes.** Docs' rich text field serializes with prosemirror-markdown, which escapes
  typed text that would otherwise read as Markdown: `2 * 3` is stored as `2 \* 3`, `[draft]` as
  `\[draft\]`, a line starting `- ` as `\- …`, a backtick as `` \` ``. The editor reads those escapes
  back (markdown-it), but the renderers didn't, so the preview, the share page, every text field and
  the Drive copy showed `2 \* 3`. `renderInline` (`src/lib/markdown.tsx`) now reads a backslash
  before ASCII punctuation as that character, as CommonMark does. **It's the default**, so every
  surface drawing this Markdown agrees with the editor that wrote it. The HTML export
  (`src/server/document-to-html.ts`), which keeps its own copy of the inline rules, does the same.
  A code span keeps its backslashes.
- **Italics inside a word.** The renderers drew `MY_VAR_NAME` as MY*VAR*NAME. The editor never
  writes `_` for italics, and CommonMark only reads `_x_` as emphasis at a word's edge, so now the
  renderers do too: `an _emphasised_ word` is still italic, an identifier is text. (The wiki already
  left `_` alone entirely.)
- Nothing stored changes. A hand-written `\*` now shows as `*`, which is what the editor already
  showed when the page was opened. Checked first: no starter prompt contains a backslash before
  punctuation.

Tests: `src/lib/__tests__/markdown-doc.test.ts` puts typed text through the editor's serializer and
then the document preview, a text field and the HTML export, and checks each shows exactly what was
typed and reopens unchanged.

---

## 182. Dispatch and the MCP read Pages

Pages (§180) are where FAQs and sources of truth now live, so the assistants that answer questions
about a client read them too.

- **Dispatch.** `search_project` searches the client's live Pages (title and text) alongside tasks,
  meetings, wiki pages and documents. `get_wiki_page` opens a Page by the id it returned, falling
  back from the doc pages. Every query is scoped to the asker's client and leaves deleted pages
  out. A team-only Page is labelled as such in both, with a note not to quote it to the client.
- **The MCP.** `list_wiki` lists the Pages (id, title, team-only, last updated and by whom, a
  preview), and a new read-only **`get_text_page`** returns one as Markdown, by id or by title. If
  no page matches, it says which pages exist. Added to the Settings catalogue and `mcp-smoke.ts` (61
  tools).
- Read only, as asked: neither can write a Page. The MCP can still switch the section on
  (`enable_wiki_section` → `pages`).

Tests: `src/server/dispatch/assistant/__tests__/text-pages.test.ts` (search and open, scoping, the
team-only note, not found); the MCP catalogue parity test covers the new tool.

## 183. The Timeline popover: no Cancel, and Hide off the edge

Feedback on the release dates popover (§178, §179): "Hide" sat flush against the panel's left edge
as a borderless text button, and Cancel added nothing, since clicking outside the popover or Esc
already closes it.

- **Cancel is gone.** The row is now Hide on the left and **Save dates** on the right.
- **Hide is an outlined secondary button with an eye-slash icon**, so its edge lines up with the
  fields above it instead of the text running to the panel's edge. "Show on timeline" uses the same
  button when the release is already hidden.

## 184. Pages: New FAQ, and questions that fold open

Asked after Pages shipped (§180): "How do I add an FAQ?" There was no FAQ type, and there still
isn't: an FAQ is a Page laid out as questions and answers. **New FAQ** (beside New page, and
"Start an FAQ" on an empty Pages) creates a page called "FAQs" from `FAQ_TEMPLATE`
(`src/lib/wiki-pages/faq-template.ts`): a topic as an H2, each question an H3, the answer under it.
The two example questions explain how to use the page, so they're written over rather than kept.
Both the team and the client have it.

**Questions fold open.** On a Page's read view, an H2 or H3 heading that ends in "?" becomes an
accordion row (a native `<details>`, closed to start), and its answer is everything under it down to
the next heading of the same or a higher level (`splitQuestions` in
`src/lib/wiki-pages/faq-accordion.ts`). It's a reading of the text, not a setting, so an FAQ
written by hand, from the template or through the MCP folds the same way. Headings without a "?",
and anything in a code block, render exactly as before. The stored Markdown is unchanged.

Tests: `src/lib/__tests__/faq-template.test.ts` (the server accepts the template, the editor opens
and saves it unchanged, it's laid out as topics and questions) and
`src/lib/__tests__/faq-accordion.test.ts` (what counts as a question, where an answer ends, code
blocks and H1/H4 left alone, the template's questions fold).

## 185. `/clients/<slug>` forwards to Portal

Someone typed `foundry.gitwork.co.uk/clients/campfire` and got a 404. That path never existed: client
pages are `/app/portal/<slug>`, and the legacy `/app/clients/<slug>` already forwards there (§4).
Nothing in the codebase builds the bare `/clients/` link, so it was a guess, but an easy one.
`next.config.ts` now sends `/clients` and `/clients/*` to `/app/portal` and `/app/portal/*` (307,
not 308, so browsers don't cache it and the path stays free). The target is still behind sign-in.

## 186. The MCP can run the task board

Asked for "MCP tools for everything we need in tasks: categories, dates, assignees, adding,
editing, deleting". The MCP could already list, open, create, update and comment on tasks, and
list and create releases. What the app does that it couldn't is now there, in `handler.ts`, each
calling the same server function as the app's own route (so the same client scope, re-checked on
every call, §110):

- **Categories** (the Timeline's CATEGORIES rows; `FeatureBlock` in the schema):
  `list_task_categories`, `create_task_category`, `update_task_category` (rename, description,
  dates, colour; `''` clears) and `delete_task_category` (its tasks stay, uncategorised). They
  take the category's name or id. `create_task` and `update_task` gain `category` by name too, so
  nobody has to look up a cuid. A name that matches nothing, or two categories, is an error that
  lists them, never a guess.
- **Tasks:** `delete_task` (for good; the description points at `archived` instead),
  `move_task` (to a status or one of the client's own board columns by name, top or bottom; the
  column decides the status, and a column that disagrees with the status passed is refused), and
  `bulk_update_tasks` (status, priority, assignees, due date, category, release or archive across
  up to 200 tasks; a category or release across two clients is refused before anything is
  written).
- **`update_task`** gains `archived`, `blockedReason`, `label` and `project` (name or id), and
  `''` now clears the due date, label, project and block. **`create_task`** gains `parentTaskId`
  (a subtask, which inherits the parent's assignees), `label` and `project`.
- **Releases:** `update_release` (version, name, dates, and `hidden` for the Board Timeline,
  §179) and `delete_release` (its tasks stay, out of any release).

Left out on purpose: editing or deleting a comment (the app can't either), attachments (binary
over MCP), and changing a board's columns (a board-settings change, not a task one).

The catalogue (`mcp-tools-catalog.tsx`) and `scripts/mcp-smoke.ts` list the nine new tools (70
in all). Tests: `src/server/mcp/__tests__/task-tools.test.ts`.

## 187. The timeline opens on Week, with a column per day

Asked: "I would also like the default to be Week, a new one where we can see the days." The
project timeline (`src/components/tasks/gantt-chart.tsx`, used by the wiki Timeline, RoundUp, the
public timeline, the client's Tasks board and HQ) gains a **Week** zoom between Fit and Month, and
it's now the default everywhere the chart is used (`initialScale = "week"`).

- **A column per day**, 44px wide, labelled "Tue 2", under month bands ("Dec 2026") in place of the
  quarter bands. Today's label is red, weekends are shaded, and a faint rule marks each Monday,
  all drawn behind the bars.
- **The today line sits in the middle of today's column** in Week, so it reads as a day rather than
  the boundary between two. The other zooms keep it where it was.
- **It opens on this week's Monday**, so the days already done this week are on screen.
  Everything else is a scroll away, and Fit still shows the whole project.

## 188. The MCP switches on the rest of a client's wiki, and adds to the Changelog

Asked while setting up Campfire's wiki: "add launchpad, requests and changelog toggles to the MCP
too". `enable_wiki_section` could switch on Meetings and Pages but not Launchpad, Requests or the
Changelog, so those had to be clicked in.

- **`enable_wiki_section`** now also takes `launchpad`, `requests` (the `intake` section),
  `updates`, `resources` (the `documents` section), `monitors` and `code-handover`, each through the
  same server function as the app's own toggle. That is everything "+ Add new" switches on.
- **The Changelog has no switch**: it appears once it has an entry. So there's a new tool,
  **`add_changelog_entry`** (platform, version, title, optional notes, release date and status),
  through the app's own `addChangelogEntry`. A pending entry asks the client to approve it and posts
  to their Slack, exactly as the app does. Same rank rule as the route: Developer or above, for a
  client you can see.
- Fixed while here: a test claimed `enable_wiki_section` refuses `pages`. It has accepted `pages`
  since §182, and the test passed only because the unmocked toggle threw. It now uses a section that
  doesn't exist.

Tests: `src/server/mcp/__tests__/wiki-section-tools.test.ts`.

## 189. Launchpad can be removed from a wiki again

"Can't delete launchpad": an added Launchpad had no delete control in the wiki sidebar. Its delete
handler and the `confirmDeletePage` guard both knew about it, but it was missing from the
`deletableSections` list that decides whether a row shows the trash icon, so there was no way to
remove it from the UI. It's in the list now, with a wiring test for it. Removing it keeps the
client's answers, as before.

## 190. Platform cards get their marks, colour and a padlock; the details dialog fits; solid avatars

Three bits of feedback on Campfire's wiki.

- **"Add some colour and iconography to platform cards, same as Portal."** Each wiki Platforms card
  now leads with the same `PlatformMark` Portal uses: the brand's own logo where the URL is a known
  service (GitHub, Vercel, the App Store…), otherwise an icon for the type. The mark is read from the
  live URL, else staging, else the repository, so a repo-only platform shows GitHub. Generic marks
  now have a colour by type (`MarkTone` in `src/lib/platform-icons.tsx`): web app blue, API/backend
  violet, mobile green, admin amber, analytics teal, Fire TV/Amazon orange. Portal and the design
  cards get the same colours, since it's one component.
- **"These don't look like house pop-ups."** The platform details dialog had the fixed 80vh height
  meant for dialogs whose content changes while open, so a platform with one link floated in an
  empty box above a redundant Close button. It now sizes to its content (capped at 85vh, scrolls
  beyond), drops the footer (✕, Esc and a click outside close it), and opens on the platform's mark
  and name under a `01 // PLATFORM` header.
- **Opacity.** The wiki masthead's team stack drew initials on a 22% blue tint, so where the discs
  overlap, the photo beside one showed through it. The same blue is now a solid fill (`#192E57`),
  and the "+N" disc likewise.
- **A padlock where we hold the logins.** A card shows a padlock, and its dialog says "Gitwork holds
  the sign-in details", when the platform has at least one login in Portal. The wiki loader reads
  `_count: { logins }` and nothing else from them, so the page learns a yes/no and never a username
  or password (the §77 rule that logins stay in Portal stands; the test that pins the select now
  also pins the count).

## 191. Resolved incidents are a short history, not a wall of cards

Feedback on a client's Monitors section: every resolved incident was a full card, with "Not
acknowledged", a "Post update" button and its whole update log, so two short outages from November
took up most of the page. "When resolved, shorten or move… a small timeline, but this is too much."

`IncidentList` (`src/components/clients/wiki/monitor-incidents.tsx`, used by a client's Monitors
manager and by their status board) now splits the list with `splitIncidents`
(`src/lib/monitor-incidents.ts`):

- **Open incidents** keep the full card, first, under "Incidents · N open": acknowledge, post an
  update, the update log.
- **Resolved incidents** are one line each on a thin rail: a green dot, the title, the day and how
  long it lasted, newest first. No acknowledge or "Post update", because it's over. The row is a
  native `<details>`, so its update log is one click away.
- **Only the latest five** resolved show; "Show all N" reveals the rest. With nothing open, the
  section leads with the quiet "Recent incidents" list alone.

The all-clients boards (`/app/monitors`, the Gitwork wiki) already list open incidents only and are
unchanged. The demo client gains five older resolved incidents so the history shows there.

Tests: `src/lib/__tests__/monitor-incidents.test.ts` (the split, order and cap) and
`src/components/clients/wiki/__tests__/monitor-incident-list.test.tsx` (renders the real list: one
card, five rows without controls, Show all, the history-only case).

## 192. The wiki team shows the same photos as Portal, and the status dot is a dot

Two things on Campfire, from one screenshot.

- **"Missing images."** The wiki masthead's team row read a developer's photo from their Staff
  record only, while Portal's Developers card prefers the photo on their own account
  (`placementAvatarUrl`), so Abdullah showed as a photo in Portal and as "AF" in the wiki.
  `loadWikiTeam` now uses the same rule. Those account photos are `/api/avatars/<userId>`, which
  the share link rewrites to `/api/wiki/<token>/avatars/<userId>`; that route only serves a placed
  developer whose Staff photo was that path, so it now also accepts the developer who *is* that
  user (`candidate: { OR: [{ avatarUrl }, { member: { userId } }] }`). A test pins the where.
- **"A god-awful white pill."** On Portal's Developers card, the green dot's white backing was an
  inline span, so it took the line height of the text (10×23px) and drew a tall white pill beside
  the photo. The wrapper and backing are now flex with no line box: a 10×10 ring.

## 193. Integrations, starting with a client's own Jira (phase 1: the live mirror)

Dan, 30 Nov: "client owned Jira boards they'll want two way sync on tasks and timelines … this will
be the start of many integrations." The plan is `docs/jira-sync-plan.md`; this is its phase 1.

- **The Atlassian app.** "Foundry by Gitwork" is an OAuth 2.0 (3LO) app in Atlassian's developer
  console: resource-level access (one site per approval), classic scopes `read:jira-work`,
  `write:jira-work`, `read:jira-user`, `manage:jira-webhook`, callback
  `/api/integrations/jira/callback`, sharing on. Its keys are the managed secrets
  `ATLASSIAN_CLIENT_ID` / `ATLASSIAN_CLIENT_SECRET` (`deploy.yml`). Unset, the Connect button
  says so rather than failing.
- **Connecting is a link the client opens.** Portal → client → **Integrations** → *Connect Jira*
  (Admin+, `requireIntegrationAdmin`) makes `/connect/<token>` (14 days, stored as a SHA-256
  hash). The client approves on Atlassian's own screen, picks a project, done. The link is spent
  once a project is chosen. The OAuth `state` is one-use, hashed, 15 minutes, and tied to the
  browser that started it by an httpOnly cookie scoped to the callback, so a stolen callback URL
  can't attach someone else's Jira.
- **Generic tables, one adapter.** `IntegrationConnection` (status, encrypted tokens, site,
  project, mapping, sync state) and `IntegrationLink` (one Foundry record ↔ one external record,
  with `base`: the values both sides last agreed on). Additive, no `@unique`. The next provider is
  a new folder under `src/server/integrations/`, not new tables.
- **The client wins, per field.** `mergeFields` (`src/lib/integrations/three-way.ts`): a field
  only Jira changed is taken; one only Foundry changed is kept (and will go back once write-back
  ships, counted as `waitingToPush`); both changed → Jira's value, and a comment on the task says
  what Foundry had.
- **The sync** (`src/server/integrations/jira/sync.ts`): every 5 minutes (`integrations-sync`
  cron), on "Sync now", and straight after a client connects. It reads only what changed, using a
  relative JQL date (`updated >= -Nm`) because absolute JQL dates are in the approving user's
  timezone. It claims the connection so two runs never overlap, yields between issues, and stops
  at a 4-minute budget, resuming from the last issue it reached (§125.1). One bad issue is
  counted, not fatal. Jira sub-tasks hang under their parent's task; epics wait for phase 3.
- **Tokens:** encrypted with `ENCRYPTION_KEY`. Atlassian refresh tokens rotate, so a refresh holds
  a row lock (`SELECT … FOR UPDATE`) and re-reads before refreshing: a cron run and a click can't
  both spend the same refresh token. A refused refresh marks the connection *Needs reconnecting*.
- **Not yet:** write-back to Jira (phase 2), webhooks (the 5-minute poll covers it for now),
  versions ↔ releases and epics ↔ product cards (phase 3), and the Atlassian personal-data
  reporting the app's "stores personal data" answer will need. Disconnecting keeps the links,
  so reconnecting later never duplicates a task.

Tests: `three-way.test.ts`, `jira-map.test.ts` (status/priority mapping, hostile ADF, limits),
`integrations-jira-sync.test.ts` (create, take, keep, clash comment, recreate, lock, sub-tasks, a
bad issue). The route-authorization and client-writes tests now know `requireIntegrationAdmin` and
the two public paths.
