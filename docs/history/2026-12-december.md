# December 2026

Foundry by Gitwork — what changed, and what it cost to learn. Split out of `CLAUDE.md`
so the rules stay small enough to read. The section numbers continue November's, because the
code cites them. `CLAUDE.md` indexes every section here.

---

## §176 — A client's DESIGN.md: the brand's rules for people and LLMs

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

## §177 — The MCP's `list_tasks` includes archived tasks, rather than returning only them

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

## §178 — The client moves a release's dates on their Board Timeline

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

## §179 — A release can be hidden from the Board Timeline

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

## §180 — Pages: free-text pages in a client's wiki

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

## §181 — Docs no longer shows stray backslashes, or italics inside a word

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

## §182 — Dispatch and the MCP read Pages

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

## §183 — The Timeline popover: no Cancel, and Hide off the edge

Feedback on the release dates popover (§178, §179): "Hide" sat flush against the panel's left edge
as a borderless text button, and Cancel added nothing, since clicking outside the popover or Esc
already closes it.

- **Cancel is gone.** The row is now Hide on the left and **Save dates** on the right.
- **Hide is an outlined secondary button with an eye-slash icon**, so its edge lines up with the
  fields above it instead of the text running to the panel's edge. "Show on timeline" uses the same
  button when the release is already hidden.

## §184 — Pages: New FAQ, and questions that fold open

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

## §185 — `/clients/<slug>` forwards to Portal

Someone typed `foundry.gitwork.co.uk/clients/campfire` and got a 404. That path never existed: client
pages are `/app/portal/<slug>`, and the legacy `/app/clients/<slug>` already forwards there (§4).
Nothing in the codebase builds the bare `/clients/` link, so it was a guess, but an easy one.
`next.config.ts` now sends `/clients` and `/clients/*` to `/app/portal` and `/app/portal/*` (307,
not 308, so browsers don't cache it and the path stays free). The target is still behind sign-in.

## §186 — The MCP can run the task board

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

## §187 — The timeline opens on Week, with a column per day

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

## §188 — The MCP switches on the rest of a client's wiki, and adds to the Changelog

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

## §189 — Launchpad can be removed from a wiki again

"Can't delete launchpad": an added Launchpad had no delete control in the wiki sidebar. Its delete
handler and the `confirmDeletePage` guard both knew about it, but it was missing from the
`deletableSections` list that decides whether a row shows the trash icon, so there was no way to
remove it from the UI. It's in the list now, with a wiring test for it. Removing it keeps the
client's answers, as before.

## §190 — Platform cards get their marks, colour and a padlock; the details dialog fits; solid avatars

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

## §191 — Resolved incidents are a short history, not a wall of cards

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

## §192 — The wiki team shows the same photos as Portal, and the status dot is a dot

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

## §193 — Integrations, starting with a client's own Jira (phase 1: the live mirror)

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

### 193.1 Projects and Integrations share a row, and both page

Dan, 3 Dec, on the Portal client page: "make sure these are in a 2 column and follow our
validations and pagination rules".

- **One row from `lg`, with a bounded height.** Dan: "make sure that card is not massive, it must
  follow a max height". Per the §129.1 pair rule, **Projects sets the row height and Integrations
  fills it** (`lg:h-0 lg:min-h-full`, scrolling inside, so it can never grow the row). Projects'
  height is bounded by construction: **one compact 58px line per project** (name; a verdict dot,
  status and dates; two thin Work/Budget-or-Time meters on the right), five a page, pager and
  footnote pinned to the foot. Everything the line leaves out is in its title and one click away in
  the project dialog. Measured on the seeded smoke data: 439px at 1440, 455px at 1024 with 5+
  projects (it was ~1,000px), 220px with one; no sideways scroll at 390. Integrations pins a one-line
  note to its foot so the pair ends level. Integrations is Admin+ only; without it Projects keeps
  the full width.
- **A narrow card keeps one line.** Below 28rem of card width the budget verdict shows as its dot
  alone (leading the line, so it is never clipped) and the dates truncate; the words are in the
  row's title.
- **Pagination:** both lists use the shared `Pager` at 5 a page, and a list that shrinks never
  leaves you on a page past its end.
- **Validation:** the two integration request schemas moved into `src/server/validators.ts`
  (`integrationCreateSchema`, `integrationConnectProjectSchema`), strict, with messages a person
  can act on. A project key must look like one (letter first, letters, digits, `_`), so nothing
  else ever reaches the JQL. Tested in `integrations-validators.test.ts`.
- A connection with no project yet no longer shows an empty "()" after its name.

---

## §194 — Docs: the audit fixes, and three editors behind one library

Dan asked for an audit of Docs before pointing developers at it: *"it still feels a little
convoluted and slow, the UI doesn't seem user friendly and I am not sure the technology we are
using to render the docs is as good as it could be."* What follows is what the audit measured,
the five things that came out of it, and the suite that replaced the third concern.

### What the audit found

Measured, not estimated: 33,403 lines of Docs; an editor layout of 3,048 lines holding 31
`useState`; a 441 kB First Load against a 106 kB median route; roughly 2,193 DOM elements doubled
to ~4,386; no SSR on the document page at all; 13 dead symbols; and costs, phases and links all
delete-and-recreated on every save.

### The five fixes

**Continuous flow while you edit.** `paged-document.tsx` measures and packs — it renders every
block twice, once into a hidden measurer and once onto the real page, which is where the doubled
element count came from. Pagination is right for preview and print, where a page break is the
point, and wrong while someone is typing. The editing canvas now flows.

**The document page server-renders.** `/app/docs/[id]` had no SSR: the document arrived on a
client fetch after hydration, so the first paint was an empty editor. `loadDocumentForViewer` is
now one access gate shared by the API route and the page. It lives in its own module,
`src/server/documents-load.ts`, rather than in `proposals.ts` — importing `auth/effective-user`
into `proposals.ts` pulls `next-auth` → `next/server`, which has no node-env equivalent, and broke
four unrelated test files.

**`FormSelect`.** The primitive that did not exist, so twelve blocks had each hand-rolled the same
select, each with its own `as HeadingSectionData["style"]`-shaped cast. It is generic, so every
block keeps its own union and every cast is gone.

**Autosave was quietly breaking payment schedules.** Timeline phases were deleted and recreated on
each save, minting fresh cuids, so any `timelinePhaseId` held by a payment-schedule row pointed at
a phase that no longer existed. Nothing failed loudly; the link just stopped resolving.
`planChildWrites` (`src/server/documents/child-writes.ts`) diffs by id instead.

**Dead code and the layout.** 13 dead symbols removed and the 3,048-line layout split.

### Blocks / Press / Grid

The third concern — the rendering technology — was not answered by rewriting the block editor.
Dan's steer was to bring in a suite: *"get all the products into Foundry. THEN you can edit and
refactor any code."*

The research is worth recording because it rules things out. Casual Office is one maintainer and
25 repos, of which only Docs and Sheets are released; Slides is a private pnpm monorepo with no
SDK, so it can only be iframed. Univer is the real engine underneath Sheets — 32.4k stars,
company-backed — **but its file conversion is a paid Pro feature** ($99/mo or $1,000/yr), which is
precisely the gap the Apache/MIT parsers in CasualOffice fill. ONLYOFFICE is AGPL-3.0. Vendoring
was measured and rejected: `CasualOffice/docs` is 156 MB / 264,663 lines and `sheets` is 12 MB /
120,972 lines, and forking sheets still leaves Univer as an npm dependency.

So: wrap, don't fork. **Blocks** is the existing section builder, **Press** is Word-compatible
`.docx`, **Grid** is spreadsheets. Press and Grid are real `DocumentType`s on the `DECK`
precedent — a document whose content is a file rather than sections. The document's own type
decides the substrate: `PRESS` writes `pressDoc` (`Bytes`, because a `.docx` is binary and base64
in a `Json` column costs a third more storage for nothing — the same call as
`Expense.receiptImage`), `GRID` writes `gridDoc` (`Json`, following `deckDoc` exactly rather than
inventing a second pattern), and neither can write the other's column. Reads are gated by
`requireDocumentInWorkspace`, writes by `canManageDocs`; caps are 25 MB for Press and 8 MB for Grid.

Both editors are `next/dynamic` with `ssr: false`, and that is a requirement rather than a
preference: they touch `window` at module scope, and they are ~11.7 MB and ~67 MB unpacked. The
runtime cost stayed where it belongs — `/app/docs/[id]` moved 441 → 447 kB and the new routes are
~297 kB each. The build cost is real and worth stating: 48 direct dependencies, ~307 MB of
`node_modules` (about 11%), and three packaging workarounds in `next.config.ts`, which gained the
project's only `webpack` hook (async WebAssembly, a `.wasm` alias, and a stub for
`@univerjs/docs-mention-ui`).

### The skin, and the stylesheets nobody imported

Both packages ship their chrome CSS as a **separate entry the host is expected to import** —
`@casualoffice/docs/styles.css` and `@casualoffice/sheets/styles` — and neither JS entry pulls it
in. Nothing imported either, so for its first days in `main` the suite rendered with no chrome
styling at all. Both are now imported in the wrapper components, beside the dynamic import, so
they stay in the route's own chunk.

The Foundry skin is a token remap, not a fork. Press's chrome reads `--color-*` custom properties
off its `.ep-root` element, so about sixty declarations in
`src/components/docs-suite/docs-suite.css` point those at Foundry's own tokens — and nothing
targets an upstream class name, so an upstream upgrade cannot break it. The selectors are doubled
(`.ep-root.ep-root`) to win on specificity rather than on bundler ordering, which nothing
guarantees; that deliberately outranks the package's own `[data-theme=dark] .ep-root` palette,
which is the outcome we want, because every value resolves through a Foundry token and Foundry's
tokens already flip under `[data-theme="dark"]`. The editor follows the §152 theme switch and uses
Foundry's dark values rather than a second dark palette beside them.

Two things the remap cannot do. `index.css`, which holds the paper and ProseMirror rules, is not
in the package's `exports` map, so it cannot be imported by subpath at all — those rules are
restated against Foundry's tokens, which is where they belong anyway, since the paper is the part
that should look like a Foundry document. And **Grid is not token-driven**: Univer's stylesheets
are Tailwind-compiled with literal colours and a `.univer-dark` class, so there is no equivalent
remap for the grid itself. It takes light/dark from the supported `appearance` prop, fed from
`useTheme().resolved`, and what the stylesheet dresses is the frame around it.

Verified by driving a real browser against the built CSS: in light the chrome resolves to
`#fff` / `#0f172a` / `#2563eb`, in dark to `#161617` / `#f5f5f6` / `#6ba0ff` — Foundry's tokens in
both — while the paper stays white at 816px, because a `.docx` is a print artefact and inverting
it would misrepresent what the file looks like when it is sent.

### Dependencies

Bringing the suite in floated `@tiptap/core` off the version the repo's exact-pinned extensions
were built against, so the table-command type augmentation stopped applying and the wiki text-page
editor lost `insertTable` / `addRowAfter` / `addColumnAfter` / `deleteRow` / `deleteColumn`.
Pinning back to 3.29.2 fixes the types and reintroduces GHSA-j95f-988m-3j2f (high, quadratic ReDoS
in markdown attribute parsing, `>=3.7.0 <3.30.5`). 3.30.5 is the first patched release, but
`@tiptap/react` floats its menu extensions, so a 3.30.5 set re-deduped `@tiptap/core` to 3.35.1 and
went invalid again. **The whole family is pinned exactly at 3.35.1** — one consistent, patched set.

Every remaining high then traced to one root: `nanoid@5.1.11` under `@univerjs/core`
(GHSA-28wg-ghj8-5hjv). A global override is not available, because postcss needs the nanoid 3
line, so the override is scoped under `@univerjs/core`.

### Still open

The Press and Grid editors have not been used by a person end to end — the save path has route
tests and the skin is browser-verified, but nobody has yet typed into one, closed the tab and
reopened it. Two build warnings come from the Press package and neither is
actionable here: a `Critical dependency: require function is used in a way in which dependencies
cannot be statically extracted`, which is upstream's own dynamic `require`; and, on builds before
`main` was merged in, an Edge Runtime complaint about `CompressionStream`/`DecompressionStream`.
The second no longer appears — the component is behind `ssr: false` and no edge route imports it —
so treat it as resolved rather than expected.

PRs #965, #966.

---

## §195 — Call notes are organised: series, call types, owners and a speaker-labelled transcript

Dan asked for the call notes in Portal and the wiki to be "fleshed out … smart about the
organisation and action points", with a Notion Notetaker email as the reference. Scribe already
held everything needed; it was shown as a flat list of titles. Nothing new is stored and no model
is called: `src/lib/meeting-insights.ts` reads structure out of what we already load.

### 195.1 What it finds

- **Series.** Titles are compared with their dates, times and numbering removed (`seriesKey`), so
  "Northwind — Weekly sync" each week is one series. Two or more calls make a series; each gets a
  colour (the busiest gets blue) and, when the dates allow, a cadence (`cadenceOf`: "Every
  Thursday", "Every other Monday", "Monthly"). Uneven gaps give no cadence, not a made-up one.
- **Call type.** From who attended (`meetingKind`): two people is a 1:1, only our domain is a team
  meeting, anyone else makes it a client call. Our domain is the viewer's, else the domain on the
  most calls (`likelyHomeDomain`).
- **Owners.** Action items grouped by person (`groupByOwner`), most open work first, items with no
  owner last.
- **Speakers.** `parseTranscript` reads "Name: words" turns (with Gemini's `00:12:34` stamps) out of
  the notes doc. Fewer than three turns is not a transcript, so it stays plain notes.

### 195.2 Portal — Meeting notes

- The list rows show a call-type tile, a series stripe, the time and type, attendee photos (on a
  wide enough card, by container query) and how many actions are open. A ready note is one
  clickable row.
- Series chips above the list filter it to one series. Under them: how many actions from calls
  are **not on the board yet**, which is the number that still needs routing.
- The note opens with its type, series and people (teammates by name and photo, others by a name
  read from the address and their company), then tabs: **Notes**, **Transcript** (speaker key with
  each person's share, then the turns) and **Gemini notes**. The notes doc is read from the detail
  endpoint when the note opens, since the list leaves it out. Action items in the right rail are
  grouped by owner.

### 195.3 The wiki — Meetings

- A **"What our calls add up to"** card: calls, decisions, actions to do and done, then **Who's
  doing what** — every open action from shared calls, grouped by person, with the call's date.
- Series chips filter the calls. Each call card carries its series stripe and chip; the newest is
  open and the rest are one line each until opened. Decisions read as ticked cards, actions are
  grouped by owner.
- Still never shown to a client: the transcript, attendees or the notes doc (§65's rule stands;
  the wiki DTO is unchanged).

Demo data gained a weekly-sync series, a second sprint planning, an internal huddle and a
transcript for the sprint planning call, at `/demo/portal` and `/demo/wiki#meetings`.

## §196 — Call notes use the house look: profile cards, client logos, one-click actions

Follow-up to §195, asked for as "use the colours, the headers, the profile cards we use for devs
and logos for clients, and make it easy to act on".

### 196.1 People are people, not names

- `makePeopleResolver` (`src/lib/meeting-insights.ts`) turns an owner, speaker or attendee into a
  person: a teammate by email, full name, or a first name only one teammate has; "Jess (Northwind)"
  or an address on another domain is the client; anyone else stays plain, never guessed onto a side.
- In Portal the team is the workspace members plus every developer placed on the client (photo,
  job title, link to their Staff page). A placed developer missing from the members list is still
  included, so they never fall to the client side. On the wiki it's the wiki's team and product
  team, with each person's bio as the subtitle.
- `PersonCard` (`src/components/clients/meetings/meeting-bits.tsx`) is the Developers-card shape:
  36px photo, name, role, mono meta line, linked to Staff where there is one. A client-side person
  carries the client's logo as a small badge on their photo (§192's rule: the badge wrapper is
  `flex`).

### 196.2 Portal

- Meeting notes has two views: **Calls** and **To action** (every summarised action not on the board
  and not done, grouped by owner). Each item has **Add to board** and **Done** and leaves the list
  as soon as you act, not when the list next refetches. Taking a task off the board puts its item
  back.
- A client call's tile is the client's logo where there is one.
- The note opens on numbered `NN //` cards: Summary, Decisions, Who was there (profile cards with
  each person's share of the talking and their action count), and Actions by owner with **Add to
  board / On the board** and **Mark done**, plus **Add all**.

### 196.3 The wiki

- "Who's doing what" and each call's actions use the same profile cards, with the client's logo on
  their people.

## §197 — Share a call to the client's wiki from Portal

Sharing a call used to mean going to the wiki's Meetings page and finding it in the "Share with
client" picker (§65's per-meeting rule). Now the Portal note has the same switch.

- Under the note's header: **Share to wiki**, or once shared "On the client's wiki since …" and
  **Stop sharing**. A call without notes yet can't be shared, since the wiki shows its summary.
- If the call is shared but the wiki's Meetings section is switched off, it says so, with **Turn
  it on**.
- Shared calls carry a **WIKI** marker in the list (just the globe on a narrow card).
- Shown only to people who may manage the wiki: the bar reads the same picker endpoint, which
  refuses anyone else, and renders nothing then.
- What reaches the client is unchanged: summary, decisions and actions, never the transcript or
  attendees (`src/server/wiki-meetings.ts`).

The list endpoint now selects `Meeting.sharedWithClientAt`, and `GET /api/clients/[slug]/wiki/meetings`
also returns `enabled`. Sharing refreshes the Portal list as well as the wiki.

## §198 — Call notes, tidied: lighter actions, no hovers, a call card with some life in it

Dan, looking at a real Campfire call: the note's actions were a wall of full-width blue buttons,
the left column ran out long before the right one (an empty block as you scrolled), a joint
owner ("Harry Brown, Dan Lindsay") came out as one person with "HB" initials, "No owner named"
got "NO" initials, names had hover tooltips, and the wiki's call card read as plain text.

- **Action rows** (`ActionRow`, `meeting-bits.tsx`): a circle to tick it off, the title, the
  detail in two lines (click for the rest), and a small **Add to board**. On the board it reads
  "On the board" with a visible × to take it off — no hover-only swap. Used in the Portal note
  and the To action list.
- **The note's two columns scroll on their own** on a wide screen, so a long action list never
  leaves the summary side empty. On a phone it's one scroll, as before.
- **Joint owners** are split (`splitOwners`): "Harry Brown, Dan Lindsay", "Alex & Jess" and
  "Marco / Sam" put the action in each person's list. A comma inside brackets, or a lower-case
  tail ("Gitwork team, design"), doesn't split.
- **No owner named** gets a dashed placeholder, not initials.
- **No hover tooltips** on call-note avatars, names or stacks; the name is printed beside them.
- **Job titles and photos from Staff**: Portal reads the Staff roster, so everyone at Gitwork
  shows their title (not just developers placed on the client) and links to their profile.
  Without Staff access it falls back quietly.
- "Spoke 0%" reads **"Didn't speak"**.
- **The wiki's call card**: a calendar date tile, chips for decisions and actions, the owners'
  faces, a done/total progress bar, the summary as a panel, decisions numbered, and the actions
  grouped by person in compact cards under "Who's doing what". The overview drops the date on
  each action when there's only one call.
- Ticking an item no longer closes the note if the response doesn't carry the meeting.

---

## §199 — Press and Grid could not be created at all

Clicking the **Press** card on the Docs library answered every time with
`Validation failed: documentType — Invalid option: expected one of
"PROPOSAL"|…|"DECK"|"OTHER"`. §194 added `PRESS` and `GRID` to the Prisma enum and to the
`DocumentType` union, but the Zod create schema carried its own hand-typed copy of the same list
and that copy was left behind. Both new document types were unreachable from the UI from the day
they shipped.

**Nothing in the gate could have caught it.** The stale list is a *narrower* set of string
literals, so every assignment it takes part in still type-checks; `tsc` was clean. The build was
clean. `audit:ui` walks markup, not schemas. Only a reconciliation against the enum finds a
drifted copy of it, and there was none — the same single-source-of-truth problem CLAUDE.md §8
describes at length for the Pulse check catalogue, in a second place nobody had noticed was a
second place. Four files held the same twelve strings.

So `DOCUMENT_TYPES` in `src/types/proposal.ts` is now the one list, and `DocumentType` is derived
from it rather than declared beside it. The Zod schema and both MCP tool schemas derive from it
too. The MCP's narrowing is kept, because it is correct — DECK, PRESS and GRID keep their content
in a file (`deckDoc` / `pressDoc` / `gridDoc`) that no MCP tool can write, so creating one through
the MCP would hand back an empty shell the caller has no way to fill — but it is now an explicit,
named `MCP_UNCREATABLE_TYPES` rather than a list that had quietly fallen three types behind.

`src/types/__tests__/document-types.test.ts` is the guard. It parses the enum out of
`schema.prisma` **as text** rather than importing a generated type, because a generated type would
inherit the same blind spot; it reconciles in both directions so a failure says which way the
drift went; and it then drives the real create schema once per type. Checked against the bug
itself — restoring the stale list fails exactly `accepts PRESS` and `accepts GRID` — plus a case
asserting an unknown type is still rejected, so the test cannot be satisfied by loosening the
field to `z.string()`.

PR #970.

## §200 — "Who's doing what" as proper cards

Dan, on the wiki's overview: "these cards don't look great". Uneven owner cards in a two-column
grid left ragged gaps, and the person and their actions ran together.

- **Each owner is a card with a header strip** (`OwnerActionGroups`, `meeting-bits.tsx`): photo,
  name and role on a tinted band, an amber "N open" pill and a green "N done" / "All done" pill on
  the right, then the actions in the body. An action is never hidden behind a hover.
- **Packed as a masonry** (`md:columns-2`, `break-inside-avoid`), so a short card sits under a
  short card instead of leaving a gap beside a long one.
- **"Who's doing what" uses the call card's part heading** (icon tile, title, count) in the
  overview too.
- Wiki action lines are a touch larger, and a date never breaks across two lines on a phone.
- The Portal note and the To action list share the same cards (compact).

---

## §201 — Press starts as a Gitwork document, not a blank page

Dan: *"Press I kind of want to take over the Blocks editor… so it needs to be placed as a gitwork
editor, with our fonts covers etc, headers footers."* This is the first half of that — the
document itself. The commercial plumbing (Money, e-sign, share tokens, link analytics, all of
which read `DocumentSection` rows a Press document does not have) is the separate, larger piece.

**The branding has to live inside the .docx.** Press renders a real Word document and the client
opens the file we send them, so a cover, running header and footer drawn in the editor's chrome
would vanish the moment the file left Foundry. `src/server/documents/press-template.ts` builds
them into the document: mono eyebrow with the Foundry document number, serif title, client and
date, a page break, then a running header carrying the title and a footer carrying `Gitwork` and a
page-number field. `titlePg` plus empty `first` parts keep the furniture off the cover.

**`createDocx()` is the obvious call and it is the wrong one.** It writes no header or footer
*parts*. It writes the reference into `document.xml` — as `r:id="undefined"`, pointing at a
relationship that does not exist — and emits no `word/header1.xml`. The result is not an unbranded
document, it is one Word has to repair. Nothing short of unzipping the output shows it: `tsc`
passed, the build passed, and `parseDocx` round-tripped the body quite happily. The same round
trip also caught a bug of ours — `color: "2563EB"` where the model wants `color: { rgb: "2563EB" }`
— which was dropping every brand colour silently.

So the template is built in three steps instead: `fflate` (already a direct dependency) zips a
minimal OOXML package that HAS the four header/footer parts and their relationships;
`parseDocx(…, { parseHeadersFooters: true })` reads it into the model; the cover, header and footer
are filled in and `repackDocx()` writes it back, preserving every part it did not author. That
keeps us on the package's own supported path rather than hand-rolling its internals, and the
scaffold is generated rather than committed, so the branding stays reviewable in a diff — a
checked-in .docx is a zip, and nobody can see what changed inside one.

`press-template.test.ts` asserts against the bytes a reader actually receives, not the model:
every referenced header and footer has a part behind it, every reference resolves to a real
relationship, no `r:id="undefined"`, each part has a content type, and the cover carries the
title, client, number, date, both faces and the brand colour. Those assertions exist in that shape
because the model-level versions of them all passed on the broken build.

In the library, **Press now reads first and is marked `DEFAULT`**. The products strip also had the
same hardcoded `bg-white` as the two status chips fixed in §194, so the cards stayed white in dark
mode.

**Still open.** A .docx carries font NAMES, not fonts: on a machine without Inter, Word
substitutes, so the document reads as Gitwork here and as something else on the client's screen.
Embedding is the fix and is not done — Foundry's fonts come from `@fontsource-variable/*`, which
ship WOFF2 where Word needs TTF, and Inter here is a variable font, so it also needs instancing to
static weights. And "Press as the default" is only half-answered: the products strip says so, but
the library's own **+ New Document** button still opens the Blocks wizard, which builds sections
and has no Press path. Which of those two is "the default front door" is Dan's call.

## §202 — No side stroke bends round a corner, anywhere

Dan, on the wiki call card's summary panel (§198): a 3px brand stroke down the left of a rounded
box, bending round both corners. He had already ruled that out in November (DESIGN.md: a side
stroke is a straight line, square the corners on that side).

It slipped through because `straight-side-stroke.test.ts` only read two named files (the task
card and the wiki board). It now scans every `.ts`/`.tsx` under `src/`: any class list with a
left stroke (`border-l-2/4/8` or `border-l-[Npx]`) and a `rounded*` class must also square the
left side (`rounded-l-none`, `rounded-none`, or round only the right). A self-check proves it
catches the curved form and passes the straight one, and it was sabotage-tested (putting one back
fails the test, naming the file).

Seven were fixed:
- **Wiki call card summary**: the stroke is gone. A summary isn't a kind of card, so it's a plain
  bordered panel.
- Square left corners, stroke kept: the signing-page notice, two DevSignal panels, the Gitwork OS
  demo calendar event, the Pulse release-gate banner, and the toast.

## §203 — The timeline's bottom edge is no longer cut off

Dan, on a client's wiki Timeline: the bottom of the Gantt looked clipped, with a hard rule along
the last row and the box's bottom-left corner missing.

Two causes in `gantt-chart.tsx`:
- The box is rounded but didn't clip, so the square, sticky name column painted over the rounded
  bottom corners. It's `overflow-hidden` now. Nothing inside escapes the box by design: the bar
  tooltips were already clipped by the scroll area, and the milestone tooltip renders through a
  portal.
- The last row was meant to drop its divider with `last:border-b-0`, but the today line and the
  milestones are rendered after the rows, so the last row was never `:last-child` and drew a rule
  against the box's bottom edge. The divider is now decided by the row's index.

Same component on the Tasks board, so it's fixed there too.

## §204 — A client has one dev count: Off Bench people are listed, not counted

Dan: Wedge's Portal card said **4 devs** and its client page's DEVS tile said **6**. The MCP
`get_client` tool gave a third answer, "6 active devs" alongside `devCount: 0`.

The card uses the one definition, `activeDevPlacementWhere` (`client-metrics.ts`): an open
placement, a candidate in this workspace, and not Off Bench (pro bono). The client page counted
every open placement in the browser, and the MCP tool did the same and printed the detail
record's placeholder `devCount` (always 0).

- `countsAsClientDev` sits beside the `where` and applies the same rule to a placement that's
  already loaded. The detail sends `countsAsDev` and `offBench` on each placement.
- `activeDevCount` (`lib/client-developers.ts`) is the count from those, used by the DEVS tile,
  "N devs on it", the developers card header and the MCP tool.
- Off Bench people stay on the developers card with an **Off bench** chip, and the header reads
  "3 active · 1 off bench · 1 past".
- The demo has an Off Bench developer, and its Portal card count and faces now match its detail.

## §205 — Requests and the Plan: two pages, one hand-off you can see

Dan, on the wiki sidebar: "requests and board seem to be the same idea, no? but I don't want to
lose the requests feature". They aren't the same: **Requests** is where the client asks
(bugs, feedback, ideas, a conversation, triage); the **Board** is what we've agreed to build. The
mess was three things around that, and all three are fixed.

**1. Board + Timeline are one page, "Plan".** The Timeline (phases on a Gantt) is the same cards,
so it's now a view of the Board: Plan's switch reads Board · Table · Timeline · Releases ·
Schedule. The Board's old release-by-release "Timeline" view is now called **Releases**, since
two views can't share one name. The sidebar row, page title, dashboard widget, Access label, share
page title and "+ Add new" all say Plan.

**2. The hand-off shows both ways.** A request that has become a card shows **ON THE PLAN**, and
its expanded panel has **Open its card on the plan**, which opens the Plan with that card's
popup open. The card shows **From a request**, which goes back to the request, expanded and
scrolled into view. The link is the `metadata.wikiIntake.itemId` a promotion already writes;
`fromRequestId()` (`src/server/wiki-board.ts`) reads it onto `WikiBoardCard.fromRequest`, for
both the team and the client copy. The team's old "Open on the board" (which goes to the
internal Tasks board) is renamed **Open on the Tasks board**, so the two aren't confused.

**3. Course requests are a tab on Requests** (Wedge only): Requests · Course requests, instead of
a third place in the sidebar to raise something.

How it's done: `src/lib/wiki-section-folds.ts` says which page lives inside which. Only what the
viewer sees changes. Section ids, what's enabled and what's shared stay as they were, so an old
`#timeline` or `#course-requests` link opens the parent page on that view.

⚠️ A fold needs **both** pages available to that viewer. A client shared the Timeline but not the
Board keeps a Timeline page of its own, because folding it would show them a Board nobody
shared. A per-page share link (`onlySection`) is never folded. Tests: `wiki-section-folds.test.ts`,
plus the phone nav (the Plan row is EMPTY only when both the Board and the Timeline are).
---

## §206 — The footer's page number, and two Docs cards that did nothing

Dan, on the Press footer: *"page numbers look gross"* — a screenshot of mono `Gitwork` beside a
serif, oversized `2` — and *"also blocks doesn't open now and neither does grid."* Three separate
faults, all three mine from §194 and §201.

**The page number.** A Word field is five runs, not three: begin, instruction, **separate**,
result, end. §201 wrote only begin / instruction / end, so there was nowhere for the number to
live and Word rendered the result in its own default face — which is exactly the mismatch in the
screenshot. The field now carries a `separate` and a result run holding the footer's own mono, and
the footer gained a right-aligned tab stop at the right margin so the wordmark sits left and the
number sits right instead of the pair crowding one edge. The paragraph field is `tabs`, not
`tabStops`; the wrong name type-checks happily against a `Record<string, unknown>` and is dropped.

**Grid did nothing.** `busy` was set before the create and cleared only in the `catch`. On SUCCESS
it stayed set — and `busy` disables every card — so once you had made one document, every other
create-card was dead until a full page reload. The assumption behind it was "we navigate away
anyway", and client navigation keeps the component's state, so it was not true. `setBusy(null)`
now runs in a `finally`.

**Blocks did nothing either.** Its card was a `Link` to `/app/docs?product=blocks` — a query
string nothing in the codebase reads. Clicking it navigated to the page you were already on.
Blocks has no editor of its own to open: its door is the New Document wizard, which is what builds
the typed sections. The card is now a button that opens it, wired from `proposal-list.tsx`.

Both card faults are behavioural and both looked fine in the source, so
`docs-suite/__tests__/products-strip.test.tsx` renders the real component in jsdom, clicks the
real cards and asserts on the DOM: after a successful create the other cards are still enabled,
a failed create re-enables them and shows the message, and the Blocks card calls the wizard and is
a `button` rather than a link. Checked against the bug — restoring the old `busy` handling fails
`leaves the other cards usable afterwards`. The two new page-number assertions read the footer
XML, because the structure of a field is invisible at the model level.

## §207 — Plan comes first, and opens on its Timeline

Dan, the day §205 shipped: "plan needs to be first and timeline needs to be the default".

- **Plan is above Requests** under Working together, on the desktop sidebar and in the phone
  menu (whose order comes from `SECTION_GROUP` in `wiki-section-groups.ts`).
- **The Plan opens on its Timeline**, and Timeline is the first option in the switch: Timeline ·
  Board · Table · Releases · Schedule.
- Opening a card from a request (§205) still opens the **Board**, with the card's popup.
- A page with no Timeline (a client shared the Board but not the Timeline) opens on the Board,
  or on the view that viewer last used.

⚠️ A remembered view no longer applies where there is a Timeline. Everyone who had used the Board
had `view: "board"` saved in their browser (`foundry.board.prefs.v1.*`), so restoring it would
have hidden the new default from exactly the people who asked for it. The Table's grouping and
sort are still remembered.

---

## §208 — Grid opened into nothing, and a spreadsheet had seven blocks

Dan: *"grid doesn't open either… can we just make sure everything opens as it should"*, with a
screenshot of a Grid card reading **7 BLOCKS**. §206 had already fixed one reason a card could
look dead — a stuck `busy` flag — and that was a real bug, but it was not this one. Guessing twice
was enough: this time the app was built, a Postgres was started, the smoke database seeded, and
the editor opened in a real browser with the console captured.

**What it printed.** `[LocaleService]: Locale not initialized`, six times, then `Cannot
destructure property 'type' of 'e' as it is undefined`. The route resolved, the document loaded,
and the editor mounted into nothing: zero Univer nodes on the page.

`CasualSheets`'s own type says `locales` is optional and that "Univer's default English strings
load if omitted". They do not. The locale is a requirement, and every package whose UI is mounted
has to be in the merge — `design`, `ui`, `docs-ui`, `sheets-ui`, `sheets-formula-ui`,
`sheets-numfmt-ui`. A missing one does not fall back to English; the service looks each key up by
path and throws. `UNIVER_LOCALES` in `grid-editor.tsx` now assembles all six through Univer's own
`mergeLocales`, and the same browser run renders **21 Univer nodes**, a grid of columns and rows,
and a "Saved" chip.

**The seven blocks.** A file-backed type has no sections at all — its content is a file on the
`Document` — but the create route's template lookup falls back to the proposal blueprint for any
type with no seeded template of its own. So every new spreadsheet was handed seven proposal
sections it can never render, and the library counted them. `FILE_BACKED_DOC_TYPES` is now the one
list naming DECK, PRESS and GRID, in `src/types/proposal.ts` beside `DOCUMENT_TYPES`: the create
route clears sections for them, and the MCP derives its "cannot create" set from it rather than
restating the same three names — the §199 lesson, applied where it had already been ignored once.

**Everything opens.** Checked in the browser, not reasoned about: the Grid card creates and opens
a working spreadsheet; the Press card creates and opens a document showing the §201 Gitwork cover
(`GITWORK // PRESS-2026-001`, serif title, date, "Page 1 of 2"); the Blocks card opens the New
Document wizard. A new card's meta line reads `0 BLOCKS`.

One console error survives on Grid — `Cannot destructure property 'type' of 'e' as it is
undefined` — now that the locale throws are gone. It no longer stops the editor painting or
saving, so it is recorded rather than chased.

---

## §209 — Press embeds Gitwork's fonts

Dan: *"embed the fonts"*. §201 named them, which is not the same thing: a .docx carries font
NAMES, not fonts, so a reader without Inter installed saw Word's substitute. The document looked
like Gitwork on our screens and like something else on the client's — the opposite of the point of
branding it.

**Getting TrueType at all.** Foundry's fonts come from `@fontsource*`, which ships **WOFF2 only**,
and Word reads TrueType; WOFF2 is Brotli plus transformed tables, so `opentype.js` (already here)
cannot read one. The four faces were decompressed once with `wawoff2` and **committed as
artifacts** — `scripts/build-press-fonts.mjs` regenerates them — so neither CI nor the running
server needs a decoder. Inter comes from the NON-variable `@fontsource/inter`: the variable font
Foundry uses on the web would embed as a variable TTF, which Word handles poorly. 241KB for all
four, against a 25MB cap. All three families are OFL, which permits embedding; their licences are
committed beside them.

**They live in `public/fonts/press`, not `src/`.** The image is a Next **standalone** build, which
contains only traced files, and the Dockerfile copies `public/` wholesale. A font under `src/`
would work locally and be missing in production — the kind of difference that only shows up on the
client's screen.

**The embedding** (ECMA-376 §15.2.13) is four parts of one mechanism, and leaving any out fails
*silently* — the reader substitutes exactly as if nothing were embedded: the `.odttf` font parts,
their relationships, the content types (a `Default` for the extension, `Override`s for the two new
XML parts), `fontTable.xml` naming each family with `w:embedRegular`/`w:embedBold`, and
`<w:embedTrueTypeFonts/>` in `settings.xml`, which is the switch that makes any of it count.

Two things worth keeping in mind. The obfuscation key is the GUID read **backwards in byte
pairs** — written forwards, Word reports the file as corrupt rather than ignoring the font. And
the fonts are added AFTER `repackDocx`, over the packed zip, because `repackDocx` owns `fontTable`
as a known part and would re-serialise the model's version over anything written through it.

`press-fonts.test.ts` reads the bytes of the package, never the code that wrote them, because
every failure mode here is silent. It de-obfuscates `font1.odttf` with the key out of
`fontTable.xml` and asserts the result is byte-for-byte the committed `Inter-Regular.ttf` — which
is the only way to know the key direction is right — checks each committed file starts `00010000`
rather than being a renamed WOFF2, checks every family the document actually asks for is embedded,
checks the switch is on, and checks every relationship resolves. And `embedPressFonts` returns the
document unchanged if the fonts are missing, because a substituted document beats no document; the
test asserting they are on disk is what stops that becoming a quiet regression.

Checked in a browser afterwards: Press still opens on the Gitwork cover, so the extra parts have
not made the package unreadable.

---

## §210 — The three Docs cards say what they do, and the template summary stops hiding

Dan, with two screenshots: *"the 3 cards at the top needs to be rewritten, and also maybe have a
button or cta for start new, so the user knows they click it it starts a new doc"*, and of the
Create document modal, *"we need this with a bit of a refactor now"*.

**The cards.** They read as a row of descriptions until you notice they are buttons — nothing on
one said that clicking it would make a document. Each now carries the action it performs: *New
Press document*, *Choose a template*, *New spreadsheet*. Press's is the solid brand button,
because Press is the default; the other two are quiet. It renders as a `span`, not a `button` —
the whole card is already the control, and a button inside a button is invalid and unreachable
by keyboard. `mt-auto` pins the row of actions to the bottom so the three line up whatever length
the blurbs run to.

The blurbs are rewritten to say what each product is *for* rather than what it is. Press leads
with "Start here" and mentions the Gitwork cover, header and footer it now carries (§201, §209).
Blocks says plainly when to choose it — *"when the numbers matter: they are the only documents
that feed Money, e-sign and link analytics"*. Grid says it saves as .xlsx and lands in the
client's Excel.

**The modal.** The chosen-template summary sat at the bottom of the left column, inside its
`overflow-y-auto` — so the one element whose own comment says it exists *"so the operator doesn't
lose track of which template they picked"* was the first thing scrolled out of sight, and on a
short viewport it was cut off by the modal's bottom edge altogether. That is what the screenshot
caught. The left column is now a scrolling area with the summary pinned below it, outside the
scroll. At 1280×720 — the viewport that clipped it — it sits fully in view.

Checked in a browser at that height rather than reasoned about, and the strip's own tests now
assert each card carries its action, that no `button` is nested inside the card button, and that
only Press is marked `Default`.

---

## §211 — The MCP can share, export and check a document, not only write one

Dan: *"Can you make sure we have a comprehensive set of MCP tools please, then get on with the
next stage… We need exports, sharing, signing with docuseal etc."*

The audit first, because it reframed the job. The MCP had **four** document tools —
`create_document`, `list_documents`, `update_document` and `add_design`. Everything a document is
actually *for* — sending it to a client, getting it signed, pulling the numbers back — existed
only behind the browser UI. An agent could write a whole proposal and then had no way to do
anything with it.

What it could not do was **not** missing from the server. Sharing (`enableDocumentShare` /
`disableDocumentShare`), exports (the `Export` model), read analytics (`getDocumentAnalytics`),
signature requests and **DocuSeal itself** (`src/server/docuseal.ts`, with a webhook and two test
files) were all already built. The gap was the MCP, so every tool added here is a thin call onto
the same function the UI uses, not a second implementation.

Five tools: `get_document` (one document in full, sections and all), `share_document` (mint or
revoke the tokenised `/docs/<token>` link), `export_document`, `list_signature_requests` (who has
been asked, who has signed) and `get_document_analytics`.

**The gates are the point.** Every one takes a document id straight from the caller, so
`reachable()` applies both of the rules `update_document` has always applied: `canReachDocument`
is the CLIENT rule, and `allowedDocTypesForUser` is the TYPE rule — a developer may reach their
client and still not be allowed to see a proposal. Either alone leaks. Both refuse with *"Document
not found."*, like the existing tools, so an id outside the caller's scope reveals nothing by the
wording of the error. Writes need `docs.manage` on top of reach; reading does not, because
reading a document is not changing it.

`document-tools-scope.test.ts` runs **every tool** through all three refusals rather than spot-
checking one, because a tool with one gate and not the other reads identically in the source.
Checked against the bug: deleting the type gate fails every `refuses a type the role may not see`
case.

Two things the schema settled, against what the obvious guess would have been. `ExportFormat` is
`PRINT | PDF | SHARE_LINK` — **there is no DOCX or HTML export**, and `SHARE_LINK` is the share
toggle wearing an export's name, so the tool routes it to the real share rather than recording a
file that never exists. A Press document already *is* a .docx, so for Press "export" is a
download.

`ToolDef`, `textResult` and `stripHeavyMedia` moved to `src/server/mcp/tool-kit.ts` so a tool can
live outside `handler.ts` — which is ~4,000 lines — without importing it back and making a cycle.

**Not done, and it is the one thing Dan named that is still missing: *sending* for signature.**
The DocuSeal submission logic is ~300 lines inside `POST /api/documents/[id]/docuseal`, not a
server function, so it is reachable only over HTTP. Exposing it means extracting it first, which
is a real refactor of a live signing path and wants its own change rather than being tacked on
here. `list_signature_requests` reads the state in the meantime.

## §212 — Deleting a document: one rule, two callers, and a contract you can't delete

`delete_document` was the last gap in the MCP's document CRUD — an agent could create a document
and then had no way to undo it. The rule itself lived inline in
`DELETE /api/proposals/[id]/delete`, so adding the tool meant either restating it or moving it;
a restated rule is a rule that drifts, so it moved to **`src/server/documents/delete.ts`** and
both callers now go through it.

Moving it was also the moment to notice what it did not do. Deletion is a **hard** delete — the
row and its sections, costs, versions, views and signature records go by cascade — and Foundry
archives rather than deletes almost everywhere else (§57). Nothing stopped a fully signed,
executed contract being deleted, taking the record of its own signing with it. `deleteDocument`
now refuses one, whoever asks (a Super Admin included, because it isn't a permission question),
and names the remedy: archive it. The route maps that refusal to a 409; the MCP tool surfaces the
same sentence.

One trap worth recording: the first draft of the shared function guarded with
`if (!canManageDocs(user))`. That reads correctly and is wrong — a `null` actor is a trusted
API-key call with no per-user identity, which `assertCan` deliberately lets through, so the direct
check would have refused every server-to-server caller. Use `assertCan`.

Covered by three tests in `src/server/mcp/__tests__/document-tools-scope.test.ts`, on top of the
existing per-tool scope sweep that picks the new tool up automatically; the executed-contract one
was checked against the real bug by disabling the guard and watching it fail.

## §213 — Press gets three front covers, and the MCP can make one

Press started every document with one cover: mono eyebrow, serif title, the quiet facts. Right for
a proposal, wrong for an NDA, and wrong again for something that will only ever be read on screen.
There are now three, chosen in the New-document modal and over MCP:

- **`light`** — the house cover, unchanged, and still the default.
- **`dark`** — the same cover inverted: near-black paper, a pale blue eyebrow, white title.
- **`simple`** — no display face, no brand colour, title set in the body face at 18pt. For the
  documents nobody wants a statement cover on.

⚠️ **`dark` is a band, not a bleed.** It shades the cover *paragraphs*, margin to margin, because
OOXML has no per-section page background: `w:background` is document-wide, so using it would make
page forty dark too. A true bleed needs a full-page background image, which is a larger change
than a cover variant. Every cover paragraph carries the fill, blank spacers included — the failure
mode otherwise is a band striped with white gaps, which is what the test counts.

The same change let **PRESS move out of the MCP's uncreatable list**. DECK and GRID stay out
because the MCP has no way to author their bytes; PRESS does not have that problem, since its
starting .docx is built server-side from the Gitwork template. An agent asking for a Press
document now gets exactly what the modal gives a person, cover choice included.

Verified on the bytes: each variant's `word/document.xml` is unzipped and read, and the dark one's
shading elements are counted against its cover paragraphs. The wiring from the request body
through to those bytes has its own test, because it is one line at each end and one line is what
gets dropped in a refactor. Not verified in a running browser — Word is where these are seen, and
there was no Postgres in this container to create one through the UI.

**Follow-up: the cover list had to move.** `PRESS_COVERS` was declared in `press-template.ts`, and
`validators.ts` imports it — which drags that module, and the `node:fs` its font embedder uses,
into the client bundle. The smoke build failed with
`UnhandledSchemeError: Reading from "node:fs" is not handled by plugins`. **`tsc` and
`npm run verify` both passed on the broken version**; only `next build` catches it, which is the
lesson worth keeping: a runtime value a Zod schema needs belongs in a leaf module. It now lives in
`src/types/proposal.ts` beside `DOCUMENT_TYPES`, and `press-template.ts` re-exports it for the
callers that already reach for it there.

## §214 — The Plan is one Timeline the client can edit, and the Changelog feeds it

Dan, on Wedge's Plan: *"I need the client to be able to edit each of these boards, hide tasks,
releases… this is so confusing… also I added a new release in the changelog and it isn't
showing… simpler and unified."* Four separate faults were behind that, and each is fixed here.

**1. A changelog version never became a release.** The Changelog (`ClientChangelogEntry`) and the
Plan's releases (`ClientRelease`) were two lists that never met, so 2.0.5 went on the Changelog and
never showed on the Plan. `src/server/release-changelog-sync.ts` now makes a release for a
changelog version that has none. The release is named after the entry and ends on its release date.
- Matching is `releaseIsVersion` (`src/lib/tasks/releases.ts`): the version the release is shown as,
  or the changelog version someone gave it. `versionKey` ignores case and a leading `v`, so the
  Changelog's `2.0.4` and the Plan's `v2.0.4` are the same version.
- ⚠️ A release's own planning number counts **only when that is the number it is shown as**. Wedge's
  planning site's "v2.0.1" ships as 2.0.3, so a 2.0.1 changelog entry must not be read as already
  planned. A test covers this.
- **When it runs:**
  - when a changelog entry is added, or its version is changed (`addChangelogEntry` /
    `updateChangelogEntry`). Any missing version is made.
  - when the Plan is opened (`loadWikiBoard`). Only versions above every release the client has
    (`onlyNewer`), so the first open after this ships doesn't turn a long changelog into a wall of
    old releases.
- **Only for a client who already plans by release** (has at least one). A client who has never used
  releases keeps a Plan without them.
- Both callers take one per-client advisory lock (`release-changelog:<clientId>`) and check again
  inside it, so the same release is never made twice. It never throws: a changelog entry or a Plan
  must not fail to save or open because of it.

**2. Wedge's v2.0.4 was four rows with one name.** Forge imports each week-long session as its own
release. The rail cut off the part of the name that told them apart, so four rows read
"v2.0.4 · Q4: Refinement…". The Timeline now has **one row per version** (`versionRows`,
`versionSpan`, `combinedState` in `src/lib/wiki-board-timeline.ts`):
- the version's bar runs from its earliest start to its latest end;
- its parts fold inside it as indented rows with their own lighter bars;
- it is behind if any part is behind, complete only if all parts are, and hidden only when every
  part is.

No data changed. A version with a single release is still one row, with its editor on that row.

**3. Two release Gantts on one Plan.** The Plan showed the board's Timeline and the older Phases
chart's Releases switch, so the same releases were drawn twice. Now:
- the views are **Timeline · Board · Table · Schedule**;
- the Timeline opens on releases when the client has any, and a **Releases | Phases** switch shows
  only when both exist;
- the Phases chart inside the Plan no longer has its own Releases switch (`bare`).

The opening view follows the data until someone picks one.

**4. The client couldn't change any of it.** From the Timeline, the client (on their wiki link)
and the team (on Portal) now use the same forms:
- **Edit a release** — version, name, dates, hide/show (`updateReleaseDatesForBoard`, through the
  existing public `PATCH …/board/releases/[releaseId]` and a new team route
  `PATCH /api/clients/[slug]/wiki/board/releases/[releaseId]`). `boardReleaseDatesSchema` now takes
  `version` and `name`. It is still strict, so a document link or the raw `changelogVersion` is a 400.
  ⚠️ **There is one Version field.** For a client who numbers by the changelog (§162) it writes the
  changelog number and leaves the planning number alone; for anyone else it writes the release's
  own number.
- **Add a release** — `createReleaseForBoard`, at `POST …/board/releases` on both sides. Give it a
  version that already exists and it joins that version's row as one more part.
- **Hide a card** — an eye on the card in the Timeline rail, and Hide / Show on plan in the card
  dialog. `setBoardCardHidden` stamps `metadata.planHiddenAt`, so no column and no schema change.
  Nothing is deleted, and the card is still on the Board with **Show hidden (n)** ticked. A client
  may hide a Gitwork dev task only when the board shows every task (`boardShowAllTasks`); otherwise
  it is a 404, as with every other client write to a dev task.
- **Move a card** — drag it onto another version or part, or pick the release in its dialog. This is
  optimistic, with a rollback.

The Board's write posture holds throughout:
- writes are scoped to the writer's client in the WHERE, so another client's release or card is a
  404;
- a client's write runs inside the per-wiki board lock and pays into its quota (`keyDate` for a
  release edit, `edit` for adding one or hiding a card);
- the team is told, with one groupKey per release or card, so a run of edits is one ping.

Deleting a release, its document link and its project are still the team's (`/api/releases/[id]`).

**Also:**
- `createRelease` (`src/server/releases.ts`) dropped the `changelogVersion` its own schema accepted,
  so a release made with a changelog number showed its planning number until it was edited. It is
  saved now.
- The isolation suite seeds a release per side, snapshots `ClientRelease` for cross-writes, and fills
  `[releaseId]`. Both Board release PATCH routes now actually run: before, the harness skipped them
  without counting them, since it drops any write route it can't fill rather than calling it
  uncovered. `UNCOVERED_CEILING` stays at 58, because only GETs count towards it. CI: LEAK 0, WROTE 0.

Verified by unit tests:
- `release-changelog-match.test.ts` — matching, `onlyNewer`, dedupe, unnumbered versions;
- the `wiki-board-timeline` version rows, span, state and `showEmpty`;
- `wiki-board-release-dates` — rename, the Version field both ways, add, and the strict schemas;
- `wiki-board-edit` — hide/show, no-op, the dev-task 404 unless show-all, scope, team vs client.

Not checked in a running browser: there is no local database (see the memory note on local
verification). The isolation suite needs Postgres, so it runs in CI, not here.

## §215 — The Press cover, edge to edge, in the house's own type

§213's cover variants were shaded paragraphs, which stop at the margins — a dark band in a white
frame. Dan sent the two Gitwork templates these are meant to match, and reading them settled every
open question: the real cover is a **single-cell table as wide as the sheet, inside a first
section with every margin set to zero**. No image, no anchoring, and no `w:background` (which is
document-wide and would darken page forty too). It is also what Google Docs produces, so a Press
file round-trips to Docs and back with its cover intact.

Building it meant dropping the document model — it cannot express a mid-body section break or a
table that is the page — so `press-template.ts` now emits the OOXML directly. A template is a
static starting file, so the model was buying nothing; a test parses the result with `parseDocx`
to prove the Foundry editor can still open what we write.

To the house spec, measured off those documents rather than guessed: **A4**, 0.75in margins,
64/48/60pt cover padding, and the real palette — panel `#0C0C18`, ink `#F2EDE4`, accent `#6B52FF`,
standfirst `#C9C5BE`, labels `#A29F9A`. The title face is **Fraunces**, now embedded in three cuts
(regular, bold, italic — `w:embedItalic` had to be added; the table only wrote regular and bold).

**Header and footer.** The header is `DOCUMENT NAME // GITWORK`, right. The footer is one line:
`GITWORK.CO.UK · COMPANY NO. <n> · <page>`, the number read from `GITWORK` rather than typed in.
Both JetBrains Mono, and both pinned by `w:header`/`w:footer` — the distances from the paper's
edge, without which the bands drift with the content.

### Four things that only a render could have told us

Each of these passed `tsc`, passed the tests as written, and was wrong on paper. They were found
by converting the .docx with LibreOffice and **sampling the corner pixels**.

1. **A table is only as tall as its text.** The panel stopped where the words stopped. The row is
   now pinned with `w:trHeight`.
2. **At exactly the page height the cover spills**, and the file opens a page longer with a blank
   second. The row is one twip short — 1/1440 inch, below a pixel; a whole point short leaves a
   white hairline along the bottom.
3. **At exactly the page width, rounding leaves a hairline down the right edge.** The panel
   overshoots the sheet by 40 twips.
4. **An empty header part still reserves a band.** Referencing a blank header to keep the body
   strapline off the cover cost a ~13pt white strip along the top, because Word and LibreOffice
   give any referenced header a minimum height. The cover section now references nothing at all.

⚠️ The cost of (4): the Foundry editor's own renderer falls back to the only header in the package
and PREVIEWS the strapline across the cover. The file is right, which is what gets sent. That
renderer already disagrees about the page count too (it says three where Word and LibreOffice say
two), so its pagination is not the thing to tune the document against.

### Elsewhere

- **Press follows Foundry's theme.** It has no appearance prop the way the grid does; it reads
  `casual-editor:color-theme` from localStorage once, at mount. The wrapper writes that key and
  remounts on a theme change. A test looks in the installed bundle for the key, so the upgrade
  that renames it fails there rather than silently in the UI.
- **A Press or Grid card opened Blocks.** `docHref` special-cased only `DECK`, so both file-backed
  types landed in the editor that reads `DocumentSection` and showed an empty block list. It now
  routes by `FILE_BACKED_DOC_TYPES`.
- **The card meta said "0 blocks"** on a Word document — not a small number, the wrong unit. A
  file-backed card says what it is (Docx / Xlsx / Slides), and the status moved up beside the
  date instead of sitting on a line of its own.
- The circular marks are masked to a true circle (`scripts/build-press-marks.mjs`): the originals
  are square images of a round mark, invisible on white and a pale box on the dark panel.

## §216 — The editor was redefining Foundry's own design tokens

Dan: *"where has my main font gone!!!!"* — a Portal client record, its name set in a geometric
sans instead of the house serif.

`@casualoffice/docs/styles.css` opens with a bare `:root { … }` block of **95 custom properties**,
and **18 of them are names Foundry and Tailwind already own**: `--font-sans`, `--font-mono`,
**`--font-display`**, the `--text-*` scale, `--leading-*`, `--tracking-*`, every `--radius-*`, and
both easings. Importing that sheet re-declares the design system's primitives at the DOCUMENT
root, not inside the editor — so `--font-display` became `"Manrope", …`, `--text-xs` became 11px
instead of 0.75rem, `--radius-md` became 6px instead of 0.375rem, and so on. Every Foundry
heading, and every `text-xs` / `rounded-md` / `ease-out` utility in the app, changed on any page
while the editor's CSS was live. It has been live since the suite arrived in §194.

Measured rather than reasoned about: the token values were read off `document.documentElement` on
a Docs page and again on a Press page, and the eighteen that differ are the eighteen above.

The fix is not an override war. **`scripts/build-press-chrome.mjs` generates a copy of that
stylesheet with its bare `:root` rescoped to `.ep-root`**, the editor's own root element, and the
wrapper imports the copy. The tokens still reach the whole editor, dialogs included, and reach
nothing else. Three tests hold it: the committed file must equal a fresh regeneration from the
installed package (so an upgrade that reintroduces it fails here), no bare `:root` may survive in
it, and its tokens must still be present under `.ep-root`.

⚠️ The stylesheet references its own faces **relatively** (`url(fonts/Carlito-Regular.woff2)`),
which resolves against the sheet's location — a copy under `src/` cannot find them and the build
fails outright. The script copies those 20 files to `public/fonts/press-chrome/` and makes the
urls absolute, `public/` because the Dockerfile copies it wholesale while a standalone build
traces only what it can see (§209's reason for the .ttf files).

### Two smaller things in the same chrome

- **The tick is at the end of the word now.** The editor marks the active menu choice by
  PREFIXING the label with one — the text is literally `"✓ Theme: match system"`, built in the
  bundle as `` `${active ? "✓ " : ""}…` ``. No class, no i18n key, no separate indicator element,
  so there is nothing for CSS to reorder. `menu-check-position.ts` moves it in the DOM, on one
  span, and leaves any item that does not start with a tick alone — so the day the vendor stops
  prefixing, it becomes a no-op rather than a defect.
- **The Page-setup chevrons are the house arrow.** They were bare `<select>`s with
  `appearance: auto` — the BROWSER's chevron, jammed 8px from the edge. Same arrow and inset as
  `.app-select`, scoped to `.ep-root`. `!important` is needed and earned: the vendor writes those
  controls' padding as an inline style attribute, which beats any stylesheet rule on specificity;
  without it the computed `padding-right` stayed at 8px and the arrow never appeared.

### A merge left conflict markers in CLAUDE.md, and four citations pointed at nothing

Both shipped, and `npm run verify` could not see either. `CLAUDE.md` was committed and pushed with
``docs/` and `scripts/` — not the repo root. And four comments cited **§214**, a section that was
never written, because the history landed as §215 after a renumber and the citations did not move
with it. CLAUDE.md opens by promising *"Every §N in this codebase resolves here"*, and nothing
enforced it.

`src/testing/__tests__/history-citations.test.ts` now does: no conflict marker in ANY tracked text
file (every file git knows about, not a directory list — the one that got through was at the root),
every `§N` cited in the code resolves to the index, and every section a month file defines is
listed in it. Two things it deliberately tolerates: `§3` on a line mentioning an RFC is RFC 7591
§3, not Foundry's; and CLAUDE.md's own numbered headings (`## 4. Module Map`) count as resolvable,
because `§4` and `§11` are cited throughout and mean exactly those.

## §217 — The Plan's Add new, and suggestions that aren't the browser's

Dan, with three screenshots of the Plan's Add card: *"need all of these bugs looked at… we need to
see the releases in here… + Add Card kind of needs to be a button for + Add New… then a drop down
for task / release / anything else we allow the client to add."*

**1. The black panel.** The Area field (and List) suggested values with `<input list>` +
`<datalist>`. On macOS that opens the browser's own picker: a black panel as tall as the window,
drawn over the dialog's labels, which can't be styled. **`SuggestInput`**
(`src/components/ui/suggest-input.tsx`) replaces every `<datalist>` on the Plan: the card rail's
Area and List (through `board-pick`'s `TextEditor`), the Table's bulk edit, and the paste dialog's
list.
- It uses the house popover (`menuPanel`), portalled to `<body>` and fixed to the input, so a
  dialog's `overflow: hidden` can't clip it.
- The shared `Modal` closes only on a click on its own backdrop, so picking from a list outside its
  panel doesn't close the dialog.
- A pick is a mousedown, not a click: a cell saves on blur, and a click would blur it first.
- ↓/↑ and Enter pick from the list. Enter with nothing highlighted is left to the caller, so a cell
  still saves what was typed.
- ⚠️ **The first Escape only closes the list**, and the second cancels the edit. Without that, one
  Escape would close the dialog.

**2. "We need to see the releases in here."** The releases were always in the dialog's Release
list. An empty pick-one cell read as a bare "—", and its chevron showed only on hover, so nothing
said it opened a list. `PickCell` takes a `placeholder`: when empty, it shows that with the chevron
(**Choose a release**, **Choose a tier**, **Choose a feature**). `releaseOptions` lists them
**newest first**, since a new card usually joins the next release, and leaves hidden ones out
unless the card is already in one. Table cells pass no placeholder and keep their dash.

**3. One Add new.** The Plan's header button was **Add card**. It is now **Add new ▾**
(`AddNewMenu`), and the menu holds whatever this person may add:
- **Card**, **Sub-item** (only when there's a feature card to hang it on), **Bug** and **Feedback**.
  These open the card dialog already set to that type (`initialType`). On the client's link, Bug
  and Feedback say *Goes to Requests*.
- **Release** opens the release form (`ReleaseForm`, now exported) and moves to the Timeline, where
  an empty release is drawn (§214).
- **Key date** opens the Schedule's dialog (`KeyDateDialog`, now exported) and moves to the
  Schedule.

The Timeline's own **Add release** button is gone: two buttons for one thing is what Dan asked to
be rid of. A column's **+** still adds a feature card to that column. The page description now
reads *Releases and cards on one timeline: add, move, hide and sign off.*

Verified by unit tests:
- the card dialog's release prompt and order, opening as a Bug, and Area using the house list (no
  `<datalist>`, no `list` attribute, a mousedown pick saved);
- `SuggestInput` — it lives in `<body>`, ↓↓Enter picks without running the caller's Enter, Enter
  with nothing highlighted is the caller's, and the first Escape only closes the list.

Not checked in a browser: no local database, and no demo route renders the Plan.

## §218 — Scribe finds a client's calls by its people and its name, not only its domain

A Drive audit (Dec 2026) counted Gemini notes against Scribe: **Fellas Loaded 28 vs 0, Kernel 19
vs 0, Pollen IQ 24 vs 2, After Desk 11 vs 3.** The notes existed; Scribe never claimed them.

**Why.** The automatic pass (`/api/cron/meet-transcripts`) matched a call to a client by attendee
email **domain** only, using the client's website and primary contact. A client whose people use
Gmail, or whose contact has no email in Foundry, matched nothing, and so did a call titled
"Fellas x Gitwork". Unmatched calls are skipped, and with a **two-day** look-back nothing ever went
back for them. The client page's own "Recent calls" did match on the title, but on the whole name:
"Fellas x Gitwork" doesn't contain "Fellas Loaded".

**Now** (`src/lib/meeting-attribution.ts`, pure and tested). There are four tests, strongest first,
and the first that names exactly one client wins:
1. **person** — an attendee is one of the client's people: primary contact, invoice email, or
   someone who signs in to their wiki. This is what catches Gmail.
2. **domain** — the website, contact and invoice domains, plus the CRM's `crmEmailDomains` (which
   Scribe never read).
3. **title** — the title contains the client's name or slug, however it's spaced ("PollenIQ",
   "afterdesk").
4. **titleWord** — the title contains the distinctive first word of a multi-word name. "Fellas x
   Gitwork" is Fellas Loaded's. That word must be at least five letters and not a common one, so
   "After the demo" isn't After Desk.

Two clients at the same level count as ambiguous and nothing is guessed. ⚠️ **Gitwork is itself a
client**, and every "Client x Gitwork" title names it, so the house client is **never** picked from
a title. "Kernel x Gitwork" is Kernel's, and "Gitwork standup" stays out of Scribe as internal calls
always have. Our own addresses never identify anyone.

The client page's "Recent calls" (`findPastClientCalls`) now uses the same four tests
(`callInvolvesClient`). A call the cron files under a client is therefore one that client's page
lists.

**A catch-up, not a schedule change.** The cron takes `?days=N` (up to 120) to look further back
once, at the same six calls per run, oldest first. The schedule stays at two days. Dan approved
running one (Dec 2026). It's **Actions → VPS ops → task `scribe-catchup`**, which calls
`run-cron.sh meet-transcripts days=120` until a run defers nothing. Each run prints the `errors` from the
job's answer, which the first run's 600-character cut hid; three calls failed on every run there. `run-cron.sh` now takes one
optional `key=value` query; anything else is refused.

⚠️ **The catch-up could never have drained without one more fix.** Only `SUMMARISED` calls were
skipped. A call with no Gemini notes is stored as `NO_TRANSCRIPT`, and it was fetched again on
every run. With a 120-day window, oldest first, the first six such calls would have filled every
run's batch for good. Now `scribeShouldIngest` retries a record other than `SUMMARISED` only within
the normal two-day window, when its notes could still be arriving. Past that window the record is
final; a failed summary already has its own retry pass.

**What code can't fix:**
- "Luke x Dan" and "Liam x Dan" name no client, and a first name isn't safe to match on ("Dan" is
  in every call). Title them "Client x Gitwork - Topic", or add the person's email to the client,
  and test 1 picks them up.
- Kernel's July check-in is filed under Gitwork by hand. Move it with the meeting's client picker
  (`reassignMeetingClient`).

Verified by `meeting-attribution.test.ts` (16 tests), which uses the audit's own cases, and a `run-cron.sh` test for the query. Not run
against live calendars from here.

## §219 — Dispatch reads the client's own guide in Drive first

Some clients' Drive folders now carry an `_INDEX.md` (what's where, which document is current) and
an `AGENTS.md` (how to work on this client), written for an agent to read first. Dispatch could
already search a client's Drive and read a file in it (`search_drive`, `read_drive_file`), but it
didn't know these two existed, so it searched by guesswork.

**`client_guide`** (`src/server/dispatch/assistant/tools.ts`) reads both files from the top of the
client's linked folder, `_INDEX` first. It reads with the asker's own Google account, through the
same `clientDrive` as the other Drive tools, so Drive's sharing decides what they see. Either file
can be Markdown or a Google Doc of the same name. If there are two copies, the most recently edited
one wins. A guide over 24,000 characters is cut, with a note saying so. A folder with no guide gets
a short answer that suggests adding one. The system prompt tells Dispatch to call `client_guide`
before searching Drive, or when asked where something is or how a client is organised.

⚠️ **An uploaded `.md` could not be read.** Drive often stores an uploaded Markdown file as
`application/octet-stream`, and `read_drive_file` decided by type alone, so it answered "I can't
read the contents". The tools now also go by extension (`downloadableAsText`).

The pure parts are in `src/lib/dispatch/drive-guide.ts`, tested by `drive-guide.test.ts`. Not run
against a live Drive folder from here.

## §220 — MCP can put clients right: archived clients, meetings, teams, placements

Dan asked for MCP tools after a run of fixes that MCP couldn't make (Dec 2026). The fixes were
moving Kernel's July check-in out of Gitwork, adding Hassaan to Wedge's and Kernel's teams, and
finding Coachman.

⚠️ **Every MCP tool that takes a client could only reach an ACTIVE one.** `resolveClient`
called `listDerivedClients` without a status, and that defaults to ACTIVE. So `set_client_status`
couldn't bring back an archived client, although its own description says it can. A lead couldn't
be updated either. And `create_client` said Coachman "already exists" about a client that
`get_client` and `list_clients` couldn't find. `resolveClient` now looks at every status. When a
partial name matches one current client and some old ones, the current one wins.
`list_clients` still lists current clients by default and takes `status` (one status, or `ALL`).

**New tools** (`src/server/mcp/handler.ts`, in the catalog and the smoke script):
- `move_meeting`: files a Scribe meeting under another client, or `none`. You must be able to see
  the meeting's current client, since moving it would read its notes out, as well as the one it's
  going to. A meeting under no client can be filed only by someone who sees every client.
- `add_to_client_team` / `remove_from_client_team`: a `ClientAssignment`. It gives the person
  access to the client, and Dispatch and the client's Slack channel count them as its team (§168).
  It is not a placement, so the dev count doesn't change. `productTeam: true` also lists them on
  the wiki header (`productTeamUserIds`); removing someone takes them off both. Both need Manage
  clients, and a name that matches two people is refused rather than guessed.
- `end_placement`: ends a developer's open placement on a client from today, the same thing
  dragging them to Unassigned does. It needs Manage Code. When the name matches no one, it says
  who is on the client.

`get_client` now also returns `team`: names only, since emails stay under `list_members`' Admin
rule.

**The meeting route holds the same line.** `GET`/`PATCH /api/clients/[slug]/meetings/[id]` checked
access to the client in the path, but not that the meeting was filed under it. It now answers
"not found" for a meeting, or an action item, that isn't that client's. Moving a meeting to
another client also needs access to that client.

Tested by `src/server/mcp/__tests__/client-ops-tools.test.ts` through the real handler (the route
change has no route test; it was checked by type and by reading its four callers); the
catalog parity test covers the new names.

## §221 — The document cards, rebuilt, and the library that showed nothing on a phone

Dan: *"don't like the meta is clipped and the buttons aren't helpful or clean"*. The card's body
was a status badge, a meta line and **four 36px outlined buttons on one 220px row**, so the meta
truncated to `9 BLOCK…` and the time disappeared entirely. The four — edit, duplicate, archive,
delete — were also hover-revealed, which on a touch screen means unreachable.

- **The meta line is alone on its row now**: status left, `7 blocks · 11:49 UTC` right, nothing
  competing for the width. Measured at 1440 and 390: nothing clipped at either.
- **The actions moved to one `⋯` on the cover**, beside the star, always present rather than
  hover-gated. Duplicate, archive and delete are rare; opening is not in the menu because the
  cover itself is already the link, and it is the big target. The panel is portalled (`anchor`),
  because the card is `overflow-hidden` so its cover can bleed to the rounded corners — an
  in-flow panel would be clipped by exactly that.
- **The eyebrow reserves the controls' width** and truncates. At 390px a long type + number ran
  52px underneath them; measured, not guessed.

### The library was empty on every phone and tablet

Found while checking the cards at 390px: **the card grid was not visible at all below `lg`.** The
pane was `min-h-0 flex-1` at every width, but only a tall viewport has height to give it, so the
wrapper computed to **0px while holding 1761px of cards**. Measured at 390/640/768; fine at 1024
and 1280, which is why it survived — the breakpoint it breaks at is not the one anyone's desk is
set to.

The height-constrained layout now starts at `lg`. Below it everything flows and the page scrolls,
which is what a phone wants anyway. Four places had to change together — the page wrapper's
`h-full`, the widget section, the pane grid and the inner scroller — because any one of them left
constrained re-clips the rest.

## §222 — The Press cover, rebuilt again: one section, a picture, and the font it asks for

§215's cover bled, and everything else about it was wrong. Dan, in order: *"where is my font"*,
*"this is cut off"*, *"so is this"*, *"what the fuck"*, *"this is awful"*.

All of it came from one decision — giving the cover **its own zero-margin section** so a
full-width table could reach the paper's edge:

- A section with no margins puts the running header and footer **hard against the paper's edge**,
  where every renderer clips them. The header ran off the right, the footer off the left.
- A second section is what made the Foundry editor fall back to the only header in the package and
  **stamp the body strapline across the cover**. §215 called that an acceptable preview quirk. It
  was not: it is what you see every time you open a document.

**The rebuild.** ONE section, ordinary 0.75in margins, `titlePg` with empty first bands — which
is all the cover ever needed to be clean. The bleed is a **picture anchored to the PAGE at 0,0,
sized to the whole sheet, behind the text**: it covers the margins that the text respects, so
there is no need for a section that doesn't have any. A one-pixel PNG, written by hand
(`solidPng`), because the alternative is a dependency for sixty bytes.

Measured on the render, not reasoned about: all four corners carry the panel colour, page one has
no header or footer, page two's bands sit inside the margins, and the document is two pages.

### The font

The cover titles were rendering in a fallback sans. A .docx carries font **names** and the editor
renders those names as CSS — and Foundry loads Fraunces as **"Fraunces Variable"**, which is
@fontsource-variable's own family name. A run asking for plain `Fraunces`, which is the name Word
needs, matched nothing. The faces a document names are now published under the names it names
them by (`Fraunces`, `Inter`, `JetBrains Mono`), from files
`scripts/build-press-chrome.mjs` copies into `public/`.

### The chrome

The menu bar and formatting row sat on `--color-surface-strip` → `--surface-1`, all but the same
value as the canvas behind them, so the toolbar floated in the background with no edge. The strip
takes the raised surface now, with a hairline under the whole block — the same figure/ground pair
the app shell's own bars use.

---

## §223 — One Gemini notes doc, one meeting

The 120-day Scribe catch-up (§218) left three calls failing on every run with a unique-constraint
error. Scribe finds a call's "Notes by Gemini" doc by title and time, and stores the doc's id in
`Meeting.conferenceRecordName`, which is unique per workspace. A second calendar event for the same
call (one was an instance of a recurring event, `…_20260818T103000Z`) found a doc already on
another meeting, so the upsert broke the constraint. It never stopped retrying, because the event
was never saved.

`ingestMeeting` (`src/server/meetings.ts`) now checks first: when the doc is already on a different
meeting, the new event is saved without notes (`NO_TRANSCRIPT`) and isn't summarised. The meeting
that owns the doc is unchanged. Once the event is older than the lookback, `scribeShouldIngest`
leaves it alone.

The catch-up workflow (`vps-ops.yml`, task `scribe-catchup`) now prints each run's `errors`, which
is how these three were found.

Tested in `src/server/__tests__/scribe-summary-retry.test.ts`; the new test fails with the check
taken out.

## §224 — A cover can be put on a document that already exists

The template builds a cover when a document is CREATED (§222). There was no way to put one on a
document already in the library, or on a client's own `.docx` opened in Press. Dan asked for it,
on the Insert menu.

`src/server/documents/press-cover.ts` does the document half. It works on the PACKED file, for the
same reason the template does: the model cannot express a page-anchored picture or `titlePg`, and
those two ARE the cover.

Three things it gets right that a naive version would not, each with a test:

- **It bleeds to THEIR page size.** A client's file is often US Letter; a cover sized to our A4
  would leave a white band down the side. The sheet is read out of the document's own `w:pgSz`.
- **It replaces, it does not stack.** The block is fenced by `<!--gitwork-cover-->` markers, so
  inserting twice swaps the cover rather than putting a second one in front of the first — which
  is exactly what a menu item invites someone to do.
- **It quietens page one.** `titlePg` plus empty `first` bands, added to the document's existing
  `sectPr` in schema order, so the body's running header does not print across the cover.

It keeps the document's own content, declares the namespaces the drawing needs on `w:document`
(without which the file will not open at all), and refuses anything that is not a Word document.

⚠️ The MENU half is not here. The editor has no menu-extension API — the Insert menu is fixed in
the vendor bundle — so putting "Cover" there means either injecting it into the DOM, the way the
tick is moved (§216), or owning the editor's source. That decision is Dan's and is recorded in the
PR rather than guessed at here. **He chose owning it — §225**, so the menu item is here after
all: `insertMenuExtras` on the editor, and three flat entries (Cover: Dark / Light / Simple) on
Foundry's side, behind `POST /api/documents/[id]/cover`.

⚠️ **The "it replaces, it does not stack" claim above was only half true, and the test said it was
whole.** The fence lived in `press-cover.ts`, so a cover that function had written could be found
and replaced — but the TEMPLATE emitted its cover unfenced, and the template's is the cover nearly
every Gitwork document has. On that path Insert → Cover put a second cover in front of the first:
a two-page document became three. The unit test could not see it, because it inserted twice with
the same function and so always had its own fence to find. It was caught by driving the editor and
reading the page counter. The markers now live in `press-template.ts` and both producers use them,
and the test that guards it builds from the TEMPLATE and then inserts — the real path.

## §225 — The editor is ours: the Press editor forked into the repo

Dan's call, and the reason for it in his words: *"The fact you are constantly restricted leads me
to believe we don't have full control, which is what I asked for."* He was right. Every awkward
thing in Press traced back to the same root — we were a CONSUMER of `@casualoffice/docs`, so each
gap got a workaround from outside the package instead of a fix inside it:

| The symptom | The workaround we had | What it really was |
|---|---|---|
| Menu ticks on the wrong side (§216) | a `MutationObserver` moving nodes in the DOM | the label was built `'✓ ' + text` |
| Foundry's fonts and radii changed on every Press page | a generated, rescoped COPY of the built stylesheet | the package declared its tokens on a bare `:root` |
| A cover run asking for `Fraunces` fell back to a sans | fonts copied into `public/` by a build script | the package shipped its own faces and not ours |
| No "Cover" on the Insert menu (§224) | — (shipped without the UI half) | the menu is fixed in the bundle |

So the source now lives at **`vendor/docx-editor/`** — the three packages (`core`, `docops`,
`react`), wired in as npm **workspaces**, so `@casualoffice/docs` resolves to our tree and
`npm run build:editor` builds it. That step is prefixed to both `build` and `verify`, so the gate
compiles the editor it ships.

### What the fork fixed at source, not around

- **The token leak is gone.** `tokens.css` declared `--font-sans`, `--font-mono`, `--ease-out` and
  the whole `--radius-*` scale on a bare `:root`. Those are names the HOST owns — Tailwind's own
  defaults, and `--font-display` was Foundry's house serif — so every page with that stylesheet
  live lost its serif and had `rounded-md` redefined under it. **That is the "where has my main
  font gone" bug**, and it was never really about fonts. The block is scoped to `.ep-root` now,
  where it was always meant to apply. The generated rescoped copy, its build script and its test
  are deleted.
- **Document faces are the editor's own.** Fraunces, Inter and JetBrains Mono sit in the package's
  `src/styles/fonts/` and are declared beside the chrome's faces, so a `.docx` naming `Fraunces`
  gets Fraunces. `public/fonts/press-chrome/` and `scripts/build-press-chrome.mjs` are gone.

### The workarounds that are now deletions, not fixes

- **The tick.** All 28 active-item labels were built `` `${on ? '✓ ' : ''}${label}` ``. They are
  built `` `${label}${on ? ' ✓' : ''}` `` now, and `menu-check-position.ts` — the observer that
  ran on every menu open, matching markup it did not own — is gone with its test. The replacement
  test reads the source and fails on a leading `'✓ '` anywhere in the package: the old one could
  only prove the mover worked on a DOM it had built itself.
- **"Icons are missing" was not a few stragglers.** `MaterialSymbol` renders a blank,
  correctly-sized slot for a name that is not in `iconMap`, and only console-warns in dev — so
  **sixteen** names the menus asked for drew nothing (View's `straighten` and `restart_alt`,
  Insert's bookmark/symbol/quote rows, Tools' search/mic/translate), and five further rows named
  no icon at all. Every one now draws, from the official outlined Material Symbols at the same
  viewBox. The guard fails when any icon name used in the package has no entry in the map, which
  is the only reason the next one will not quietly repeat it.

### Two things the published build had that our source did not

Worth recording, because both were invisible until the thing actually ran:

- **`@schnsrw/design-system` does not exist.** It is a dependency of `PresenceCluster`, it 404s on
  npm, and the directory is EMPTY in the public repo. Its three components (`AvatarStack`, `Badge`,
  `Button`) are written out in `packages/react/src/design-system/`.
- **`Dynamic require of "fs" is not supported`, and the editor never mounted.** tsup defaults to
  `platform: 'node'`, under which esbuild ignores each dependency's `browser` field — so pizzip
  (via docxtemplater) resolved to `js/node-stream.js` and `js/loadFile.js`, which `require('fs')`,
  in an eagerly-imported chunk. This is a BROWSER library: `platform: 'browser'` on the main
  build, which is what the embed config next to it had already set for the same reason. That
  surfaced one genuine Node-only import — core's MCP stdio server lazily `await import`s
  `readline` — which is externalised, so a browser bundle resolves nothing and never evaluates it.

### Licence, recorded rather than decided

The repo's `LICENSE`/`NOTICE` say Apache 2.0, the npm `package.json` says MIT, and all 756 source
files carry `Copyright (c) 2026 Casual Office. All rights reserved.` Those do not agree. Dan took
the risk knowingly — *"we are not doing anything commercial right now"* — and the upstream LICENSE
and NOTICE are vendored alongside the source. **Revisit this before Foundry is sold to anyone**
(§86 is the multi-tenant line of work that would make it matter).

### How it was checked

Not by reading the build log. The app was driven at a real Press page in a browser: the editor
mounts (`.ep-root`, a live `.ProseMirror`), `document.fonts.check('16px Fraunces')` is true, the
console is clean, and — the thing that caused the original complaint — the HOST's
`--font-display` is still `"DM Serif Display"` and `--radius-md` still `0.375rem` with the
editor on screen.

## §226 — Grid gets its chrome, and the Comments button that could never work

Dan asked whether Press's problems applied to Grid. Two did, and neither was the one expected.

### Grid had no menu bar because nobody had asked for one

Not a missing feature, not a vendor limitation — a prop. `CasualSheets` takes
`chrome?: 'none' | 'minimal' | 'full'`, **defaults to `'none'`**, and `grid-editor.tsx` never set
it. So Grid was the bare grid surface while Press had a full menu bar, and the gap read like
something that needed building.

`chrome="full"` is one line, and it brings the package's own Office shell: a menu bar
(Edit/View/Insert/Format/Data/Help), a formatting toolbar, a formula bar with a name box, a
worksheet tab strip and a status bar with zoom.

**Worth being blunt about this, because the conclusion was nearly the opposite one.** The
recommendation on the table was to vendor `@casualoffice/sheets` the way the docs editor was
vendored (§225). Reading the package first showed that the biggest gap needed no fork at all, and
that the package already exposes an `extensions` surface for custom toolbar items, menu items,
panels and dialogs — the exact affordance the docs editor had to be forked to get. Sheets is also
cleanly Apache-2.0 (LICENSE, `package.json` and all 147 source headers agree), unlike docs, where
the three contradict each other. It is a 1.6MB wrapper around Univer, a 67MB third-party engine,
so a fork would buy the wrapper and not the engine. **No fork.**

### The chrome is skinned, not re-styled

Its colours come from `--cs-chrome-*`, which `CasualSheets` sets as INLINE STYLE on its own
container, each one `var(--color-<x>, <fallback>)`. Those are the same `--color-*` names Press
uses, so `docs-suite.css` maps them onto Foundry's tokens on `.foundry-grid` — the Press remap
again, pointed at the grid, which is why the two editors read as one product. Declared on
`.foundry-grid` and **not** `:root`: putting a vendor's token names on the document root is
precisely what cost Foundry its serif on every Press page (§225).

The strip takes `--surface-0`, the raised surface, not `--surface-1` — the figure/ground pair
Press's chrome was moved onto in §222 after Dan said the toolbar "just sits in the background".
Set from the start here rather than learned again from a screenshot.

### The Comments button could never have worked

Chasing the error that fires on every Grid mount — `Cannot destructure property 'type' of 'ctor'`
— led somewhere worse than a dev-mode wrinkle. `registerPlugin(undefined)`, from the
`threadComment` lazy group, which imports **`@univerjs/docs-mention-ui`**. That package **is not
published**: 404 on npm at every version, and no installed `@univerjs/*` exports
`UniverDocsMentionUIPlugin`. It cannot be installed, so the group can never register.

Measured rather than inferred: clicking Comments opens **zero** panel nodes and raises a fresh
page error every time. The error predates the chrome — the lazy loader runs either way — but
turning the chrome on would have added a *button* for it, and shipping a control that throws is
worse than not shipping it. The menu rows and the rail entry are hidden.

Three things make that hiding honest rather than a smear of CSS:

- It is keyed on the package's **documented** `data-testid`s (`cs-menuitem-<id>`,
  `cs-panel-rail-<id>`), never a generated class name. The items carry no `feature` key, so the
  package's own `features` prop cannot hide them.
- `display: none` alone did nothing — the rail and menu rows carry their layout as inline style
  objects, which beat any selector. Caught by reading the computed style in the browser, which
  still said `flex`; it needs `!important`, like the vendor `<select>` fix beside it.
- `editor-comments-hidden.test.ts` asserts BOTH halves: the rule is present, AND each id it names
  is still produced by the vendor's source. A rule keyed on someone else's test id rots silently
  otherwise — rename the id upstream and the dead button quietly returns. It also asserts the
  package is still missing, so the day it ships, the test fails and the whole block goes.

### Still open, and not ours

Grid is **blank in `next dev`**: React StrictMode's double mount leaves Univer's plugin
registration in a state it does not recover from. Production is unaffected — verified by loading
one Grid, navigating away and loading a second with StrictMode off, both of which rendered — but
Grid cannot currently be worked on locally without `reactStrictMode: false`. The fault is inside
`@casualoffice/sheets`, which we deliberately do not own.

## §227 — The deploy failed on the one path nothing builds

§225 vendored the editor and wired it in as an npm **workspace**. The first push to `main`
carrying it **failed its production deploy**, and the cause is worth keeping, because every gate
we have said it was fine.

### What happened

`npm ci` puts a dependency whose version conflicts with the root's INSIDE the workspace that asked
for it. The editor's React package pins **Tailwind v3**; Foundry is on **v4**. So
`vendor/docx-editor/packages/react/node_modules/tailwindcss` is a real, load-bearing directory —
not an artefact.

The image's builder stage copied `/app/node_modules` and nothing else. The nested tree never
arrived, PostCSS resolved `tailwindcss` to the root v4, and `build:editor` died with *"trying to
use tailwindcss directly as a PostCSS plugin"*. One line fixes it: the builder now also copies
`/app/vendor` out of the deps stage, before the source copy.

**Production was never at risk.** The `deploy` job is gated on `build-and-push`, so it was
**skipped** and the VPS kept serving the previous image. The change simply did not land.

### Why nothing caught it

- `npm run verify` and all three CI jobs build from a **full local install**, where the nested
  tree is already on disk. They cannot see this.
- **No job builds the image.** The Dockerfile is exercised for the first time by the deploy
  itself, on `main`, after the merge — and there is no staging and no branch preview to try it on.
- The deps stage *was* checked before merging, by replaying it in a scratch tree: `npm ci` with
  only the package.json files exits 0 and both symlinks appear. That was true, and it was the
  wrong half. **It verified the stage that worked and never replayed the one that broke** — the
  builder's selective copy. The same failure as always: verifying the pieces, not the path.

### What was done about it

The fix was confirmed by replaying BOTH stages faithfully: deps → `npm ci` → builder with only
`/app/node_modules`, which **reproduces the CI error exactly** (exit 1, 0 nested entries); then
again with the new `COPY --from=deps /app/vendor ./vendor`, which gives 7 nested entries, Tailwind
3.4.19 resolving, sources intact and **exit 0**.

`dockerfile-workspace-deps.test.ts` is the guard. It is honest about what it is: a **static**
assertion, because there is no Docker daemon in CI or in a Claude Code sandbox. It cannot prove
the image builds — it can only stop that one line being dropped, and it fails if the two Tailwind
majors ever agree, at which point the copy stops being load-bearing and the whole file can go.

⚠️ **The real gap is still open:** nothing builds the image before `main`. Until something does, a
Dockerfile change is only ever verified by the deploy that runs it.

## §228 — The watchdog was inventing outages, and Grid could not be opened locally

Two small things left over from §226/§227, both the same shape: a failure reported as something
it was not.

### The watchdog manufactured its own incidents

`foundry-watchdog.yml` probes `/api/health?cron=1` from outside the VPS and posts to Slack. Its
"Tell Slack (back up)" step ended in a bare `curl`, so when the webhook could not be reached the
step failed — **exit 6, could not resolve host** — and took the whole run red with it.

That is bad on its own, because a red watchdog reads as *"Foundry is down"* to whoever sees it,
and Foundry answered **HTTP 200 on the first attempt**. It is worse than that, though, because
the step is gated on `steps.prev.outputs.conclusion == 'failure'` — the PREVIOUS run's
conclusion. So:

> curl fails → the run is red → the next run reads "there was an incident" → it posts again →
> curl fails → red again …

**A self-sustaining false-incident loop**, running hourly, with the site up the whole time.

Both Slack steps now treat delivery as best-effort: the post is wrapped so a non-zero `curl`
becomes a `::warning::` naming the exit code, and the run carries on. **The probe decides whether
Foundry is up, and "Fail when down" is the only step allowed to fail the run.** Checked by pulling
the real step out of the YAML and running it under `bash -e` against an unresolvable host: the old
line exits non-zero, the new one exits 0 and prints the warning.

The webhook itself still needs replacing — that is a secret, not code. The warning now says so
instead of pretending the platform is down.

### Grid could not be opened in `next dev`

`@casualoffice/sheets` keeps a module-level `loaded` set in its lazy-plugin loader which is only
ever added to. Dispose clears the Univer pointer (`setUniverForLazyLoad(null)`) and not the set,
so StrictMode's second mount is told every plugin is already registered, registers none on the new
Univer instance, and `createUnit` draws no canvas. The symptom was the chrome rendering with a
blank grid and **no error anywhere** — `univerContainers: 0`.

`reactStrictMode: false`, and the honest version of why: everything else was tried first and
measured, not assumed.

- There is no reset in the package's public surface — `@casualoffice/sheets/univer` exports
  `ensurePlugin` / `eagerLoadForSnapshot` / `setUniverForLazyLoad` and no way to clear the cache.
- `lazyPlugins={false}` dodges the loader but drops conditional formatting, data validation,
  tables, sort, filter and find/replace.
- Mounting the editor one commit late **does not work**: React double-invokes effects for a
  later-mounted child too. That looked like the clean fix and was tried and reverted.

The cost is real: Foundry's own code loses StrictMode's double-invoke check in dev. So
`grid-strictmode.test.ts` asserts the reason still holds and **fails the day the vendor clears
that cache** — a disabled safety net otherwise stays disabled long after its reason has gone. The
reason lives next to the switch in `next.config.ts`, because without it the next person reads
`reactStrictMode: false` as a preference.

Verified in the browser: Grid renders in dev again — 2 canvases, 21 Univer containers, chrome
present. (The one remaining page error is the unpublished `@univerjs/docs-mention-ui` from §226,
whose controls are already hidden.)

## §229 — Grid mounts in its own root, so StrictMode can stay on

§228 turned React StrictMode **off for the whole app** to get Grid opening in dev. That is a
dev-time safety net removed from all of Foundry's code to work around one vendor bug, and it
should not have been the answer. This is the actual fix; the switch is gone.

### What was really happening

Not what §228 said. The first theory was the vendor's module-level plugin cache — real, and
addressed below, but **not this**. Registering the plugins ourselves changed nothing, which is
what sent the search somewhere else.

StrictMode re-runs effects **on the same DOM nodes**. `@casualoffice/sheets` defers teardown with
`queueMicrotask(() => univer.dispose())`. So, as an ordinary child:

> mount 1 builds Univer into the container → cleanup queues its disposal → mount 2 builds a
> **second** Univer into that **same** container → the queued microtask disposes the first and
> takes the container down with it.

The chrome survived (it is React), the canvas did not, and **nothing threw** — which is why it
read as "Grid is broken" rather than as a lifecycle bug.

### The fix is a fresh element per mount

The host creates a `<div>` per effect run and mounts the editor into **its own React root** there.
The deferred disposal can then only reach the element its own instance owned. The second root is
also outside this tree, so the editor's own effects are not double-invoked either.

The cost is that the editor no longer sees React context from the Grid page — it was already
given everything as props. Theme changes re-render into the LIVE root rather than remounting, so
switching theme never rebuilds the workbook.

`grid-own-root.test.ts` guards it, because the indirection reads like something a tidy-minded
person would collapse back into `<CasualSheets />`; it also asserts StrictMode has not been
switched off again, and that the vendor still defers disposal.

### And Comments works now

The other half, kept from the §228 attempt because it is right on its own: the vendor's lazy
loader keeps a module-level `loaded` set that is only ever added to, so a second mount is told
every plugin is already registered. With `lazyPlugins={false}` the host registers the same set
itself on whichever Univer instance it is handed — per-instance by construction.

That also **fixes the dead Comments button from §226**. The vendor's `threadComment` group
imports `@univerjs/docs-mention-ui`, which is not published; registering the group *without* it is
something the all-or-nothing lazy loader could not do. Comments now opens and works, so the CSS
that hid those three controls, and the test that guarded the hiding, are **deleted** — a
workaround removed rather than maintained. `grid-plugins.test.ts` parses the vendor's `LOADERS`
map and fails if our list drifts from it, with the one unpublished plugin asserted as the only
omission.

### Two smaller things

- **`npm audit` still covers the vendored editor's dependencies.** An earlier note said otherwise;
  it was wrong. The workspaces are real lockfile entries, nested deps included. What is genuinely
  lost is an advisory against `@casualoffice/docs` *itself*, since Foundry no longer depends on it
  from the registry — now written down in `docs/build-checklist.md` beside the audit it affects.
- **`history-citations.test.ts` died with an ENOENT** when a file was deleted but not yet staged:
  `git ls-files` reads the index, so the file was still listed. An ordinary working state should
  not fail a test about citations, and the error named the wrong thing entirely.

---

## §230 — Foundry OS, step 1: the phone signs in and uploads its recordings

Dan, 7 Dec: "I want to hit record, it then audits, determines speakers, people, tasks, summary,
data, time etc." The Foundry OS phone (`Git-Dann/foundry-os-android`) already records offline and
uploads verified segments to a dev server. This is the real destination. Full write-up:
[`docs/foundry-os.md`](../foundry-os.md); the 17-step plan: `docs/plans/foundry-os-meeting-intelligence.md`.

- **Sign-in is the existing OAuth server**, with a first-party public client
  (`foundry-os-android`, custom-scheme redirects, created on first lookup) and a new `os` scope.
  The OS client can only hold `os`, nobody else can get it, and `/api/mcp` now refuses a token
  without `mcp`. Before this the scope was never checked, which was fine only while there was one.
- **`/api/os/v1`** implements the phone's contract: create/resume, SHA-256-verified segments,
  complete, job status. Completing makes a `FOUNDRY_OS` meeting owned by the recorder with no
  client, so it is private by default.
- **Audio is deleted after 30 days** by the daily retention job; transcripts stay.
- **Nothing transcribes yet.** The job reports `queued` and says so, rather than inventing a
  result. Transcription (whisper.cpp + pyannote) is step 3.
- The isolation suite seeds an `OsUpload` per business and fills the new path params, so the three
  new routes are covered rather than raising the uncovered count.
- Tests: `src/server/os/__tests__/ingest.test.ts` (resume, 409 on a changed manifest, 422 on a bad
  hash or header, 404 across people, one meeting however many completes, 30-day date, purge keeps
  the record) and `auth.test.ts` (scope separation both ways, revoked connection).

---

## §231 — Foundry OS: transcription, analysis, the assistant and remote agents

Dan, 7 Dec: "Work through the other 16 steps." The Foundry side of steps 3, 4, 12–15 and 17,
on top of §230. Full write-up: [`docs/foundry-os.md`](../foundry-os.md).

- **Worker (step 3):** `deploy/os-worker/` (whisper.cpp + pyannote) behind a compose profile, so
  no deploy starts it. Holds only `OS_WORKER_SECRET`; claims, downloads, posts timed text and
  speaker turns. Foundry merges and stores. `bench.py` measures minutes per audio minute.
- **Analysis (step 4):** Claude returns summary, decisions, action items with owners and due
  dates, people, dates, follow-ups, open questions; malformed entries are dropped. The Google
  summariser's retry no longer picks up `FOUNDRY_OS` meetings, which it would otherwise have
  re-summarised with the wrong prompt.
- **Assistant (12–15):** chat with 14 read tools and 3 write tools; every write is a pending
  action the person approves on the phone (single use, 10 minutes). Memory per person. A read-only
  morning briefing.
- **Agents (17):** the dev relay's contract, now in Foundry with per-host hashed tokens.
- `mcpToolByName` exported from the MCP handler so the assistant reuses its tools, not copies.
- Tests: `intelligence.test.ts` (speaker merge, analysis guard, worker secret, approval claim).

## §232 — Foundry OS: push to the phone without Google

- UnifiedPush (WebPush) for the Android app: `OsPushSubscription`, `/api/os/v1/push`
  (GET key, POST register, DELETE). Sent when a meeting is analysed and when an agent asks for approval.
- Encrypted with the existing `web-push` library; every send goes through the SSRF guard with redirects off.
- Tests: `push.test.ts` (https and guard at registration, real encryption, no redirects, dead on 410).

---

## §233 — Approved cards still to do stay on the Timeline, and dark menus are dark

Dan: Wedge's client added cards to v2.0.5 "but they are not coming through". The Timeline showed 1
of the release's 4 cards. Each card's release was set correctly and the Board grouped them all.
The Timeline left out the other 3 because the client had **approved** them, and since the 25 Nov
follow-up to §155 approved cards were hidden by default ("Show approved"). But a client approves
cards that are still to do, so approval alone isn't signed off.

- `timelineGroups` (`src/lib/wiki-board-timeline.ts`) now hides a card only when it is approved
  **and** Done. An approved card still to do shows, with its ✓. **Show approved (N)** counts and
  brings back only approved-and-done cards. Approved cards still don't make a release late
  (`releaseState`'s `approvedOpen` is unchanged).
- **Dark-mode menus.** The Board's pickers (`PickCell`, `board-pick.tsx`) put an invisible native
  `<select>` over the cell, and in dark mode it took the page's pale text while the browser drew
  the open list in its light scheme: pale rows on white. `globals.css` now sets
  `color-scheme: dark` on every `select` under `[data-theme="dark"]`, with option colours from
  the tokens, so every native dropdown in dark mode opens dark.

Tested in `src/lib/__tests__/wiki-board-timeline.test.ts`; the new test fails with the old rule.

---

## §234 — Go ahead before review, Approve once the work is ready

Dan, on §233: "keep approve for signing off work." The client's one sign-off button was
**Approve** on every card, so a yes to work not yet built and a sign-off of delivered work were
the same entry. On Wedge, 37 of 43 approved cards were in To do or Backlog.

- **Two yeses.** On a card before review (Backlog, To do, Doing, UI done) the client's button reads
  **Go ahead** and records a `go_ahead` entry. On a card **in review or done** it reads
  **Approve** and records `approved`. "Changes needed" is unchanged. `signOffKindFor` /
  `signOffStage` in `src/lib/wiki-board.ts`.
- **The server decides the kind** (`addBoardFeedback`) from the card's column, so an open dialog
  on a card that has since moved can't mislabel it. The team's notification reads "said go ahead
  on" or "approved".
- **Old approvals read correctly without a rewrite.** `deriveSignOff(entries, card)` reads an
  `approved` entry as Go ahead while the card is before review. Known limit: an old approval
  given in To do reads as Approved if that card later reaches review with no new sign-off. Every
  sign-off from now on is stored as the right kind.
- **Chips:** Go ahead is sky blue, Approved green, Changes needed amber, on the Board, the
  Timeline, the task card and the task drawer. "Waiting for the client" now counts cards in
  review that have only a Go ahead.
- The Timeline rule from §233 stands: only approved-and-done cards are tucked away.

Tests: `src/lib/__tests__/wiki-board.test.ts`, `src/server/__tests__/wiki-board.test.ts`,
`src/components/clients/wiki/__tests__/wiki-board-card-dialog.test.tsx`.

## §235 — Completed: a client can mark a card done from any column

Luke, on Wedge's Board: *"These are all completed but I cant mark them off, is there something I
need to do first?"* His cards sat in an early custom column ("Technical Audit"). The dialog's only
yes there was Go ahead (§234), and nothing on the card marked it done or took it off the board.
Dan asked for one button with a small chevron offering **Changes needed**, **Go ahead** and
**Completed**, where Completed *"clears it from the client wiki"*.

- **The split button.** The card dialog's bottom bar has one split button. Its main half is the
  §234 yes: Go ahead before review, Approve in review or done, shown as given once it is. The
  chevron opens a menu (Headless UI `Menu`, anchored, so the dialog can't clip it) with three
  choices: Changes needed (still needs a note), the same yes, and Completed. The separate Changes
  needed button is gone.
- **Completed is one server call.** It is a feedback action, not a stored kind (`FEEDBACK_ACTIONS`
  in `src/lib/wiki-board.ts`), so no schema change. `addBoardFeedback` hands it to
  `completeBoardCard`, which:
  - moves the card to the board's first Done-stage column (`completedLane`), using the same guarded
    write as a drag (`moveTaskForClient` with `expect`). A card someone else moved meanwhile is a
    409, and nothing is approved or hidden;
  - records an `approved` entry with any note;
  - takes a top-level card off the plan with the §214 hidden mark. It is hidden, not deleted:
    **Show hidden** on the Plan brings it back;
  - sends the team **one** notification, *"Luke M. marked "…" completed"*, not one per step.
    `applyPlanHidden` is the lock-and-mark part of `setBoardCardHidden`, shared so Completed doesn't
    add a "hid from the plan" notification.
- **A sub-item** is moved to Done and approved, but not hidden: it stays inside its feature.
- **The board closes the popup** after Completed (`onCompleted`) and says where the card went.
- **A sub-item has no Release field.** Dan, on a sub-item showing its own Release picker: a sub-item
  ships with its feature, so the field is gone from the dialog (when adding one too). The Plan only
  ever placed top-level cards by release, so nothing that was shown changes.
- The team gets the same menu. The team's Completed is recorded as Gitwork's, like its other
  sign-offs, and tells nobody.

Tests: `src/server/__tests__/wiki-board.test.ts` (Completed: from an early column, one
notification, already done, a 409 that leaves nothing behind, no dev tasks), and
`src/components/clients/wiki/__tests__/wiki-board-card-dialog.test.tsx` (the menu's choices,
Completed from Backlog, Changes needed still asks, no Release on a sub-item). Sabotage-checked:
with the Completed branch or the sub-item rule removed, those tests fail.

## §236 — Three bits of Press and Docs polish

Small things Dan spotted, each with a cause worth keeping.

### The document cards were not uniform

The generated cover band was `min-h-[136px]` — a **minimum**. A three-line title grew it, a
two-line title did not, so cards in the same row had covers of different heights and their footers
sat 30px apart. It is a fixed `h-[152px]` now: `line-clamp-3` already caps the title, so eyebrow +
three lines + the client line is the ceiling the content can reach at any card width. The title
group stays bottom-anchored, so a short title sits where it always did, just above the client
line, with the spare room above it.

Measured rather than eyeballed, at 1440 and 390, with a deliberately absurd title and a two-word
one in the same grid: one band height (152) and one card height (196) across every card, and no
title overflowing its clamp.

### The formatting bar had a stroke above and below it

Both came from **one rule of ours**. §222 added `border-bottom` to `.ep-root
[class*="--doc-chrome"]` for separation, and that selector matches the outer chrome block *and*
the menu row inside it — so it drew a line under each, which reads as two rules rather than one
edge. Removed. The separation that was actually wanted is the other half of §222: the strip sits
on `--surface-0` while the canvas is recessed. Confirmed by walking the computed styles of every
element in the chrome region — nothing there carries a border or shadow now, and the only one left
on the page is the document sheet's own.

### The page number was inline, and in the wrong face

Two faults in the footer, neither visible from the code that wrote it.

It sat after a `·` at the end of the company line instead of on the right edge. It is on a **right
tab stop at the text width** now — `PAGE.width - BODY_MARGIN * 2`, measured from the margins Word
is already using, so it holds at any page size, which a table or a run of spaces would not.

And it rendered in a different font because `pageNumberField` carried **its own near-copy** of the
run properties, missing `w:cs`. There is now one `runProps()` builder used by every run, the tab,
the field and the paragraph mark — the mark too, because a reader may format a field *result* from
the mark rather than from the field's own runs.

Checked by rendering: in the PDF, `GITWORK.CO.UK` starts at x=54.1 (the left margin) and the `2`
ends at **x=541.4**, against a text edge of 541.3. Its glyph is 4.2pt wide, which is exactly the
JetBrains Mono advance at 7pt, and no serif face appears on the page at all.
`press-footer.test.ts` holds the tab stop, the single face and the `w:cs` on every `rFonts`.

## §237 — A Timeline bar's hover card shows where the pointer is

Dan, on a client's wiki Timeline: *"the hover is broken... it is tucked in the top left of the
timeline and i can't see anything?!?"* The Gantt bar's hover card (`src/components/tasks/gantt-chart.tsx`)
was a CSS `group-hover` card centred over the **whole bar**, inside the chart's horizontal
scroller.

- A long phase scrolled to today ("Build", late November to 10 December) has its centre off to the
  left, under the sticky names column. The card opened there, not where the pointer was.
- On the first row there is no room above the bar inside the scroller, so the card was clipped to a
  scrap.
- The bar also carried `title`, so the browser's own tooltip ("Build") drew as well.

**Fix.** `HoverTip` + `FloatingTip`: the card follows the pointer. It renders through a portal with
`position: fixed`, like the milestone tooltips already did, so no scroller can clip it. It stays at
least 8px inside the window and opens below the bar when there's no room above. The slip overlay's
"Nd behind" card uses the same component. The bar's full name moved from `title` to
`data-full-text`, which `audit:clipping` already accepts, so there is one tooltip, not two.

Tests: `src/components/tasks/__tests__/gantt-hover-tip.test.tsx` (no `title`; in the body at the
pointer; below a bar at the top; inside the window at the left edge; gone on leave). These were
sabotage-checked: all five fail against the old component. `qa-render.test.tsx` matched the bar by its
old `group` class and now matches the exact class list.

## §238 — The MCP can write a Press document and a Grid, and `export_document` stops promising a file

Press and Grid could be *created* over MCP and then not written to. An agent asked to produce the
handover note could make the cover and stop — a shell, not a document. Three changes, plus the
things that fell out of looking.

### Writing a spreadsheet

`set_grid_content` takes rows of plain values, one list per sheet, and replaces the workbook. A
leading `=` is a formula, `'=` escapes it to text, an empty cell is an absent cell — the rules
every spreadsheet already uses, rather than new ones.

The shape itself moved to `src/lib/grid-workbook.ts`, because the editor had its own
`blankWorkbook()` and the server needed the same thing; two copies of a format a third party owns
is a drift waiting to happen. GRID also became creatable at all: the exclusion list was written
when nothing could seed a workbook, and kept refusing one after `blankWorkbook()` existed. The
comment in `handler.ts` claimed `document-types.test.ts` guarded that list, and the claim was half
true: `src/types/__tests__/document-types.test.ts` existed, but it reconciled the type list against
the Prisma enum and the create schema and said **nothing** about the MCP's narrowing — so the
narrowing drifted unwatched. It asserts both directions now — DECK out, PRESS and GRID in — because
the failure here was a type sitting on the wrong side of the line with nobody noticing.

*(Corrected after the fact: the first write-up of this section, and the PR that carried it, said
the file did not exist. It did; I had looked only in `src/server/mcp/__tests__/`. The guard was
written as a second file with the same basename and has since been merged into the real one.)*

Verified end to end: created through the MCP, written through the MCP, then opened in the real
Grid editor, where `=SUM(B2:C2)` had computed to 26, 20 and 46 on a tab named *Hours*.

### Writing a Word document

`set_press_content` takes markdown — headings, paragraphs, bullets, numbered lines, and
bold/italic/code within a line — and replaces the body. Only the body: `press-body.ts` cuts
between the cover fence and the `sectPr` and leaves the rest of the package untouched, so the
cover, the running header, the footer with its page-number field, the embedded fonts and every
relationship survive because they are never rebuilt.

It refuses rather than guesses. A document with no `sectPr` is not one this made — a client's own
.docx opened in Press — and cutting a body out of it on that assumption would destroy their file.

Tables, images and links are *not* silently approximated. Word numbering lives in `numbering.xml`,
a part this package does not have; the tool says what it supports and the rest comes through as
text.

The test asserts what SURVIVED, not what was written, and it was proved against the real bug: made
to start from `<w:body>` instead of the cover fence, it fails with the whole cover missing.

### `export_document` was promising a file nobody was making

It recorded a PDF export as `PENDING` and said it would "complete shortly after". Nothing ever
completed it: no job reads `Export`, and the real PDF is rendered on demand by
`/api/proposals/[id]/pdf`. So the tool reported progress that would never happen.

It now names the URL that produces the file, or says why it cannot — the renderer points Chromium
at the public `/docs/<token>` view, so an unshared document has no page to render, and minting a
share link is a decision about handing out a credential rather than something to do quietly on the
way past. A PDF of a Press or Grid document is refused outright: its content is already a file.

### Found on the way: a Press document opened in the wrong editor

The MCP's `editUrl`, and the create-document modal, both sent a brand-new document to
`/app/docs/<id>`. For PRESS and GRID that is the **Blocks** editor, which has no idea `pressDoc`
or `gridDoc` exist: it rendered a scaffold of empty blocks over a real .docx, and saving would
have written sections onto it. The map of where each type opens lived inside the library list
component and was the only copy. It is `src/lib/document-href.ts` now, used by the list, the
modal, the MCP — and by `/app/docs/[id]`, which redirects a file-backed document to its own
editor rather than trusting every link in the product to be right.

Two more copies collapsed while in there: the 25MB Press and 8MB Grid ceilings now live beside
their formats and are imported by both writers, so an agent cannot store a document the editor
would then refuse to save.

### And the catalogue nobody was keeping

`tool-catalog-parity.test.ts` reads `handler.ts` and `monitor-tools.ts`. It never read
`document-tools.ts`, so the **seven** tools of §211 and §212 — reading, sharing, exporting,
analytics, signatures, deletion — shipped without ever reaching the Settings page a user reads to
decide what Claude may do with their workspace. They are listed now, and the test reads that
module too.

## §239 — A request carries its release, and shows on the Timeline under it

The client asked for a request to carry the same changelog version a card does ("v2.0.5"), to see
it on the Timeline beside the cards for that version, and for bugs to be easy to pick out.

**A request has a release.** `ClientWikiIntakeItem.releaseId` is a new nullable column (additive,
safe for `prisma db push`). It is set from the request's details panel on Requests: the team can
change it at any time, the client only while the request is still NEW or TRIAGED, the same window
in which they can edit it at all. Both PATCH routes accept `releaseId`; the server refuses any id
that isn't one of this client's releases (`intakeRelease` in `src/server/wiki.ts`, a 400), so a
crafted request cannot attach itself to another client's plan. The release shows as a small mono
chip on the request's row.

**It travels with the request.** Promoting a request now creates its task in the same release, and
changing a promoted request's release moves its task too (`syncLinkedTaskRelease`, scoped to the
client), so the two never disagree about which version the work ships in.

**The Timeline shows it.** `loadWikiBoard` returns `requests` (open requests with a release, their
stage derived from the linked task exactly as Requests does), copied field by field for the client.
`requestsByRelease` in `src/lib/wiki-board-timeline.ts` places each under its release, with a
dashed bar across the release's dates and a "Request" chip, because it isn't a card yet. A request
whose task is already on the Timeline is left out rather than drawn twice; a release holding only
requests still shows; Show completed and Only behind treat them as they treat cards. Clicking one
opens it on Requests, when both pages are on the link. Requests don't count toward a release's
percentage: that figure is about the cards.

**Bugs carry a bug icon**: on the Timeline's rail and bar for a bug card or bug request, and before
the title of a bug on Requests.

Tests: `request-releases.test.tsx` (grouping, the Timeline rows, the bug icon, the picker and who
may use it) and `src/server/__tests__/wiki-intake-release.test.ts` (another client's release is
refused; the task moves with the request). Each fails with its guard removed.

## §240 — A pasted wiki link previews the page it opens on

Luke pasted a Wedge wiki link into Slack to ask about the v2.0.5 date, and Slack previewed it as
"Client Portal — Sign in", with a cropped login image. The wiki sends anyone who isn't signed in to
the portal login, and Slack's crawler isn't signed in, so it followed the redirect and previewed
the login page. Every wiki link anyone pasted looked the same.

**What a link previews now.** A link-preview crawler (`src/lib/unfurl-bots.ts`, the list the
`/app` middleware already used, now shared) stays on the wiki page instead of being redirected. It
gets the page's metadata and one line of body text. The preview names the client and the page the
link opens on, plus that page's headline (`src/lib/wiki-share-preview.ts`):

- **Plan, or the wiki as a whole:** the release that's on now or next. That's the soonest end date
  from today that isn't finished, or else the latest unfinished one past its date. The preview
  shows its version, name, due date, "8 of 12 done" and a progress bar. Releases sharing a version
  count as one (§214).
- **Changelog:** the newest version by number, and whether it's signed off.
- **Requests:** how many are open, and how many of those are bugs.
- **Any other page:** its name and the client's.

**Only what the link shows the client.** The preview is built from the same `resolvePublicWiki` the
page uses, limited to `clientVisibleSections` (or to the one page of a one-page share). A whole-wiki
link without a visible Plan never mentions a release. The test "never reads the Plan when the link
doesn't show it" holds this.

**The image** is a new card (`src/lib/og/wiki-share-card.tsx`): Foundry, the client and the page,
the headline large, the facts as chips, and a progress bar for a release. It is served by a route
(`/wiki/[slug]/[token]/share-image?section=`), not an `opengraph-image` file, because it has to
read the section. The old file-based image was removed: Next lets a file-based image override
metadata, so keeping it would have hidden the new one. The metadata sets `summary_large_image`, so
Slack shows the card full width rather than as a thumbnail.

**The page goes in the address.** The share page writes the open section into `?section=` as the
client moves around, so a link copied from the browser opens on that page and previews as it. The
sign-in redirect and the slug fix-up now keep `?section=`, so signing in lands on the same page.

**What a person's visit costs.** Nothing more. The full preview is built only when the request comes
from a crawler. A person's visit keeps the light title read (§140).

## §241 — The MCP reaches every page of a client's wiki

Dan asked whether the MCP had tools for all the wiki pages. It didn't. The Plan, Monitors, Running
costs, Comparisons and the doc pages were covered; Requests, Resources, Updates, Estimates, Charts,
Metrics, Launchpad, Code Handover, Golf Data, the Design System and the Timeline's milestones had
nothing, and the Changelog, Pages, Platforms, Designs and Course requests could be added to but not
edited. 62 tools close that, in five modules spread into `TOOLS` (145 tools in all):

| Module | Tools |
|---|---|
| `request-tools.ts` | `list_requests`, `get_request`, `create_request`, `update_request` (release by version, §239), `delete_request`, `comment_request`, `promote_request`, `list_request_categories` |
| `resource-update-tools.ts` | `list_resources`, `add_resource`, `update_resource`, `delete_resource`, `list_updates`, `get_update`, `draft_update`, `publish_update`, `update_update`, `delete_update` |
| `wiki-content-tools.ts` | `list_changelog`, `update_changelog_entry`, `approve_changelog_entry`, `delete_changelog_entry`, `upsert_text_page`, `delete_text_page`, `update_platform`, `remove_platform`, `update_design`, `remove_design`, `update_course_request`, `delete_course_request` |
| `planning-tools.ts` | `list_estimates`, `get_estimate`, `create_estimate`, `update_estimate`, `delete_estimate`, `list_charts`, `get_chart`, `upsert_chart`, `delete_chart`, `get_metrics`, `update_metrics_settings`, `refresh_metrics`, `get_timeline`, `upsert_milestone`, `delete_milestone` |
| `delivery-kit-tools.ts` | `get_launchpad`, `update_launchpad_item`, `answer_launchpad_question`, `add_launchpad_item`, `delete_launchpad_item`, `list_code_modules`, `get_code_module`, `upsert_code_module`, `add_code_version`, `update_code_version`, `create_code_variant`, `set_code_lock`, `list_code_versions`, `restore_code_version`, `get_golf_data`, `get_design_system`, `set_design_system` |

**The same rules as the app.** Every tool resolves the client against what the caller can see
first, and calls the server function the REST route calls, so a change made through Claude has the
side effects a person's would (the request webhook and release sync, the changelog's Slack ping,
the code lock). Every id passed in is looked up inside that client's own rows, so another client's
id is "not found" and nothing is written; each module has a test for it, sabotage-checked. Writes
refuse client guests. Extra gates follow the routes: promoting a request is Admin+, changelog and
Pages writes are Developer rank, platforms, designs, course requests, estimates, charts, metrics,
Launchpad, the Design System and publishing an update need 'Manage clients'.

**What never comes back.** Tokens (a linked document's share link, the Design System's public link,
the metrics API token), platform credentials, base64 images and file bytes, Golf Data's end-user
data and integration secrets, and the internal `facts` behind a drafted update. Code Handover file
contents come back only for a named version, capped.

**Deliberately not tools.** File uploads; Golf Data's run-job and drill-downs; deleting Code
Handover modules or versions; Launchpad legal-doc bodies and approval (a client decision); editing a
request's category or another person's reply. Turning sections on and off stays with
`enable_wiki_section`; the Timeline's feature blocks are the task-category tools.

**Nothing in Updates sends anything.** Publishing shows the update on the client's wiki; the email
is still sent by the team from Gmail, as in the app. The tool descriptions say so.

**The catalog check finds modules itself.** `tool-catalog-parity.test.ts` listed tool modules by
hand, which is how §238's document tools once missed the catalog. It now reads every
`src/server/mcp/*-tools.ts`, and fails if a module's `build…Tools` is never spread into `TOOLS`.

## §242 — The Foundry OS assistant gets the whole wiki too

The phone assistant (§231) reads and writes Foundry through a curated list of MCP tools, and that
list stopped at tasks, documents and monitors. All 62 wiki tools from §241 are on it now
(`READ_TOOLS` / `WRITE_TOOLS` in `src/server/os/assistant.ts`):

- **Reads run straight away:** 20 of them, `list_`/`get_` plus `draft_update`, which writes nothing.
- **Anything that changes something waits for approval on the phone,** as tasks always have: 42
  tools, `refresh_metrics` included. A test fails if a name that says it changes something
  (`create_`, `update_`, `delete_`, `publish_`, `approve_` …) is ever put on the read list,
  sabotage-checked.
- **The approval line says what will run.** It used to fall back to the raw tool name for anything
  but a task. `describeWrite` now names the action, the client and the thing ("Publish update ·
  Wedge · "Week of 7 Dec""), read from the call itself.
- **The tool definitions are cached.** With 82 tools they're the biggest, and an unchanging, part
  of every request, so the last one carries `cache_control` and later rounds read them at the
  cached price.
- **The system prompt** now says a change to anything on a client's wiki needs approval, not only a
  task or a comment.

## §243 — Dispatch for admins reaches all of Foundry

Dan, 9 Dec: "for ADMINS only I do need it to become a bit of a second brain… read it all, MCP
anything and everything… I need Harry to be able to ask questions about anything… create, edit,
delete etc anything, run anything." Decided with Dan: Super Admins and Admins; every change
confirmed with a click; client-facing actions allowed, always with a click; casual, friendly,
plain-English tone.

- **Two tools, every Foundry action** (`src/server/dispatch/assistant/tools-foundry.ts`):
  `foundry_find` looks an action up from a few words across the whole MCP catalogue
  (`mcpToolCatalog`, the same ~150 tools Claude Desktop and the Foundry OS assistant use), and
  `foundry` runs it as the asker, so each tool's own permission checks apply. Two tools rather than
  150 keeps every request small and the cached prefix unchanged for everyone.
- **Reads run straight away; everything else is a Confirm card.** `isReadAction`
  (`src/lib/dispatch/foundry-actions.ts`) treats only `list_`/`get_`/`find_`/`summarise_`/
  `search_` and a few named dry runs as reads; anything else (create, update, delete, publish, run)
  becomes a pending `DispatchAction` of kind `foundry`. A delete or removal says "This can't be
  undone"; anything the client sees (publishing an update, sharing a document, the changelog,
  wiki pages, Launchpad, request replies) says "Your client will see this". On Confirm the
  executor checks the role again, runs the tool as the person, and writes an audit entry
  (`dispatch.foundry_action`, the action as its target).
- **Who and where.** Admins and Super Admins only (`scope.isAdmin`, which follows the person
  being previewed with "view as"); everyone else gets a plain no. Never in a Slack channel, where
  everyone would read a whole-workspace answer: the app and direct messages only. The chat context
  says "Full access: yes" for them, and the prompt only lets the model use the two tools then.
- **Tone**: the prompt now also says casual and friendly, like a mate at work, never corporate or
  AI-sounding.
- Tests: `foundry-actions.test.ts` (every action is a read or a confirmed change; every delete is a
  change; agrees with the OS assistant's reads; finding actions from words; who gets in). Checked
  by breaking the read rule on purpose: two tests failed, as they should.

## §244 — Dispatch's knowledge base: all of Drive and Slack, and a page to see it

Dan, 9 Dec, the same afternoon as §243: Dispatch for admins should use "the GDrive and Foundry and
Slack as THE knowledge base" (Slack: "channels Foundry already has access to"), and "in the
settings of Super Admins… a knowledge base, a second brain of sorts, an ingest diagram, table and
structure of how this is all connected and working, and when it was last synced, where its
integrations are… add more/less integrations… a data pool".

- **All of Drive, every Slack channel** (`src/server/dispatch/assistant/tools-wide.ts`), for
  Admins and Super Admins, never in a channel (the §243 rule): `drive_search` (full-text across
  everything in Drive the person can open, read with their own Google account) and `drive_read`;
  `slack_search` (every channel Foundry's app is a member of, all the words, last 14 to 60 days,
  with who, when and a link; a channel shared with a client is marked) and `slack_channel` (read
  one by name, or list them). The prompt treats Foundry, Drive and Slack together as the knowledge
  base and says where each fact came from.
- **The sources, in one list** (`KNOWLEDGE_SOURCES`, `src/lib/dispatch/sources.ts`): Foundry,
  Meeting notes (synced by Scribe), Google Drive, Slack, Google Calendar, GitHub, Figma, Client
  websites and Memory, each with what it covers, how it's read and the tools that use it. A test
  keeps every Dispatch tool under exactly one source.
- **Switches.** A Super Admin can switch any source but Foundry off
  (`Workspace.dispatchConfig.disabledSources`, saved through the Dispatch settings route); a
  switched-off source's tools refuse and say a Super Admin can switch it back on.
- **Last used / last synced.** `DispatchSourceUse` (new, additive) records when Dispatch used each
  source, at most one row every 5 minutes per source and never in the way of an answer; purged
  after 90 days with old chats. Synced sources show when something last came in.
- **Settings → Knowledge base** (`knowledge-base-panel.tsx`, `GET /api/dispatch/knowledge`, Super
  Admins): 01 a diagram of sources feeding Foundry (synced) or Dispatch (live) and where Dispatch
  answers, each line coloured by its state; 02 every source with what it covers, read as whom,
  its state and contents, last used or synced, and its switch; 03 where to connect what isn't
  fully set up. A new kind of source is a build, and the page says so. Also at `/demo/knowledge` on
  sample figures.
- **Fixed in passing:** the Dispatch brief's "This task" card had a 3px coloured bar clipped by its
  rounded corner, the curved side stroke Dan has ruled out (DESIGN.md). The existing check only
  looks for `border-l` classes, and this was a positioned bar. It's now a dot by the label.
- Tests: `knowledge-sources.test.ts` (every tool has one source; switched-off sources refuse;
  full access only for Drive and Slack, never in a channel; the search helpers), checked by
  removing the switch check on purpose (the test failed).

## §245 — The library: files Dispatch can read, and Gmail

Dan, 9 Dec, pointing at a Figma reference (an "upload to the knowledge base" screen from another
product): "in the settings… a UI similar to this, where we can upload information to be used";
"also add gmail, and then for notion clickup asana etc add a card for each, using their actual
logos, and say to be built".

- **Settings → Knowledge base → Library** (`knowledge-library.tsx`, Super Admins). Drop in PDF,
  Word, Excel, PowerPoint, CSV, text or a picture, up to 20 MB each (nginx takes 25). Each file is
  read straight away and cut into passages of about a page (`LibraryFile`, `LibraryPassage`, both
  new and additive). The table shows each file's state (Ready, Reading, Needs a look, Couldn't
  read, with the reason), who Dispatch reads it for, how often Dispatch has used it, and when it
  changed; search, filters, Preview (exactly the text Dispatch reads, and rename), Download, Read
  again and Delete, one at a time or for a selection. `?tab=library` opens on it.
- **Reading** (`src/server/dispatch/library-read.ts`): what a file is comes from its own first bytes,
  never only its name, so a renamed binary is refused. Word, Excel and PowerPoint are opened as the
  zips they are (`fflate`); the older `file-intake.ts` searches a .docx's compressed bytes and only
  finds text by luck. PDFs use `pdf-parse`; a PDF with almost no text is a scan, and Claude (Haiku,
  the workspace's own key, cost recorded) transcribes it, as it does pictures. No key: the file is
  kept and marked "Needs a look", and Read again works once a key is added. HEIC and old .doc/.xls
  are refused with what to do instead.
- **Same name again**: saved as a new version by default (it keeps its id, its "read for" setting
  and its count), or kept as a second file, or the dialog asks each time ("Keep both" / "Save as
  v3").
- **Who it's read for**, per file: Admins only (the default; Admins and Super Admins, never in a
  Slack channel) or Everyone at Gitwork who can use Dispatch. `library_search` and `library_read`
  pass that rule into the query itself (`canReadForAudience`), so an admin-only file is never
  fetched for anyone else. "Used" counts reads and quotes, written by raw SQL so it doesn't bump
  the file's "Updated".
- **Gmail** (`gmail_search`, `gmail_read` in `tools-wide.ts`): an Admin's or Super Admin's own
  mailbox only, with their own Google sign-in (already granted `gmail.readonly`), never in a channel.
  Gmail's search syntax is kept and anything else stripped; a thread is read with quoted replies cut
  so nothing is read twice; attachments are named, not opened.
- **Sources**: "Uploaded files" (synced) and "Gmail" (live) join the list, the diagram and the
  switches. Under Connect more, **To be built**: Notion, ClickUp, Asana, Linear, Trello, Confluence,
  HubSpot, Dropbox, Airtable, Miro, Loom, Zoom, Xero and Intercom, each with its own mark from Simple
  Icons (`PLANNED_SOURCES`). Microsoft's products, Monday.com and Salesforce aren't listed: Simple
  Icons doesn't carry their marks, and the house rule is never to redraw one.
- Also at `/demo/knowledge?tab=library` on sample files.
- Tests: `library.test.ts` (file detection, the three Office readers, passages, ranking, who a
  file is read for, Gmail refusing developers and channels, the planned list never naming a built
  source). Checked by making the library ignore who was asking (three tests failed).

## §246 — Safe dependency updates, and CI tests on production's Postgres

A dependency audit on 9 Dec found a batch of patch and minor releases behind, two production
advisories with a fix available, CI's `isolation` job on a different Postgres from production, and
GitHub Actions two or three majors behind. This takes only the low-risk part. Next 16, Prisma 7,
TypeScript 6/7, ESLint 10, Vitest 5, the Anthropic SDK 1.x and the Press/Grid editors' own
packages are left for their own PRs.

- **Patch and minor bumps, within the majors we already run:** React and React DOM 19.2.3 → 19.2.9
  (still pinned exactly, and still 19.2: 19.3 waits for Next 16), their types to the latest 19.2,
  Tailwind 4.2.1 → 4.3.5, TanStack Query and its devtools 5.101.0 → 5.108.7, Tiptap 3.35.1 → 3.35.2
  (all seven together, still exact), nodemailer 10.2.1 → 10.6.6, firebase-admin 14.2.0 → 14.6.0,
  sharp 0.35.5 → 0.35.6, postcss, tsx, and a handful of small UI and helper packages.
- **Aligned:** `eslint-config-next` is pinned to 15.5.29, the same as `next` (it was 15.5.27);
  ESLint is on the last 9.x patch, 9.39.5; `@types/node` is `^22`, the Node the app actually runs
  on (it was `^20`).
- **One production advisory cleared.** ECharts below 6.1.0 has an XSS advisory and reaches Grid
  through `@casualoffice/sheets`, which pins 6.0.0 exactly and has no newer release, so a
  root-level `overrides` entry moves it to 6.1.0. 6.1.0's own breaking notes are chart-option
  details (the tooltip formatter's index argument, `startValue` no longer doubling as `min`, bars no
  longer overflowing the grid). `npm audit --omit=dev` went from 8 (7 moderate, 1 low) to 7
  (6 moderate, 1 low).
- **Left for the Docs work:** the KaTeX advisory (low, up to 0.18.1) comes from the vendored Press
  editor's own `katex ^0.17.0`, and nothing under `vendor/` changes here. It only applies when
  KaTeX's `trust` option is used, and the editor doesn't pass it. The `glob` advisories under
  `exceljs` have no fixed release.
- **firebase-admin brings new Google Cloud client majors with it** (Firestore 8 → 9, Storage 7 →
  8); that is firebase-admin's own choice in a minor release. Foundry only uses it for Care's
  Firestore count queries.
- **CI's `isolation` job runs on `pgvector/pgvector:pg17`**, the image production and the smoke job
  already use, instead of plain `postgres:16`, so the suite runs on the same Postgres major with
  pgvector present. `docker-compose.yml` and production's database are unchanged.
- **GitHub Actions on current majors, still pinned by commit SHA:** checkout v4 → v7.0.1,
  setup-node v4 → v7.2.0, docker login v3 → v4.8.0, setup-buildx v3 → v4.4.1, build-push v5 →
  v7.4.0, scp v0.1.7 → v1.0.0 (ssh was already current). Each release's breaking changes were read
  against the inputs we pass: they are the Node 24 runtime (which GitHub's runners already force),
  removed inputs and environment variables we don't use, checkout keeping its credentials in a
  separate file (no workflow fetches or pushes with them), and build-push writing a build summary. The
  deploy workflow's first run on these is the merge to `main`; if it fails, the image isn't pushed
  and the running site is untouched.
- **The OS worker's Python packages are bounded:** `pyannote.audio>=4.0,<5` and torch and
  torchaudio `>=2.8,<3`, so a rebuild can't jump a major on its own. whisper.cpp is unchanged.

## §247 — Grid is parked: Univer, the wrapper and ~280MB of dependencies come out

Dan's call, after an ownership audit of Press and Grid. Press we own and build on. Grid goes.

### Why

Grid was never one dependency, it was two: **Univer** (the canvas grid and formula engine) and
**`@casualoffice/sheets`** (the 35k-line wrapper around it — menus, toolbar, charts, pivots, xlsx
I/O). Univer behaved: Apache-2.0, company-backed, weekly releases. The wrapper did not. One
maintainer, nothing published since 12 July 2026, and it is where every Grid defect came from:
the locale bug that opened the editor into nothing (§208), the Comments button that could never
work (§226), the lazy-loader cache and the StrictMode disposal (§228, §229), and a peer
(`@univerjs/docs-mention-ui`) that **does not exist on npm at any version**, which needed a stub
and a webpack alias to build at all.

And the stored format was never ours. `gridDoc` held Univer's own `IWorkbookData` snapshot plus
the wrapper's private `__casual_sheets_*` resources, written to the column unvalidated. Any engine
change was a data migration.

Owning it properly — our own workbook format, forking the wrapper, taking Univer 1.x, replacing
echarts — was costed at four to six weeks, with a four-to-six month in-house grid and formula
engine behind it if Grid ever became strategic.

The deciding fact: **production held zero GRID documents.** (Zero PRESS documents too — both
shipped days earlier, so that is "new", not "rejected". But it meant nothing was holding Grid in
place except the work already sunk into it.) The agency had also tried a spreadsheet surface once
before: Sheets (§73), retired in §127 with its rows turned into Board cards.

### What came out

`@casualoffice/sheets`, **42** `@univerjs/*` packages, `echarts`, and `exceljs` with it. The
`node_modules` tree went from 3.1 GB to 2.7 GB. `npm audit --omit=dev` went from **8 findings to
1** — the echarts XSS and the whole glob chain under the unmaintained exceljs went with the
packages, and the one that remains is the katex bump that is already in flight.

Also out: the `@univerjs/docs-mention-ui` stub and its webpack alias — **one of the two things
keeping this repo off Turbopack**. What is left in that hook is the Press WASM converter, and the
next step of the audit removes it.

Plus the route, the editor wrapper, the plugin registration, `grid-workbook.ts`, the Grid card on
the products strip, the GRID half of `/api/documents/[id]/file`, the `set_grid_content` MCP tool
(§238, six days old) and its entry in Dispatch's client-visible action list, the Grid skin in
`docs-suite.css`, and the three tests that pinned vendor internals.

### What stayed, on purpose

**`GRID` is still a `DocumentType` and `Document.gridDoc` is still a column.** Dropping either
would trip the §2 Prisma footgun on the next deploy — an all-or-nothing `db push` that silently
skips the whole sync — and buy nothing. Left in place, Grid can come back without a migration.

Two consequences worth knowing:

- A GRID document now routes to the **library**, not to Blocks. `documentHref()` answers
  `/app/docs` for it. Blocks would have rendered a scaffold of empty blocks over a workbook it
  cannot read, and saving would have written sections onto it.
- The MCP can no longer **create** a GRID. The narrowing in `creatable-types.ts` is not "is it
  file-backed" but "can the server seed it and can an agent then change it" — PRESS can, DECK
  never could, and GRID now cannot, because a workbook an agent wrote would have nothing to open
  it. `document-types.test.ts` asserts both exclusions by name.

## §248 — The WASM converter and the dead on-device AI come out, and the webpack hook with them

Two removals, one outcome: **`next.config.ts` has no `webpack()` hook at all.** A webpack hook is
what keeps Next on webpack — 16 defaults to Turbopack, ignores the hook, and `next build` refuses
outright with "custom webpack config found" — so this, with Grid's alias (§247), is what was
standing between Foundry and Next 16's build-memory wins on an image build that already needs an
8GB heap.

### The on-device AI nobody could switch on

The Press editor carried a "Writing Assistant": flan-t5-small through
`@huggingface/transformers` for the WASM tier, and Llama-3.2-1B through `@mlc-ai/web-llm` on
WebGPU for the better one. Both ran in `writer.worker.ts`.

That worker was **never a tsup entry**, so it was never built. Nothing in Foundry calls
`setWriterWorkerUrl()`, so the controller's `ensureWorker()` threw on every path into it. The
dist carries the feature's metadata strings and not one byte of the libraries.

What it cost: `@huggingface/transformers` pulls `onnxruntime-node` — **548MB, native, with an
install script** — and `onnxruntime-web` at 141MB. With web-llm's 26MB that is **732MB downloaded
on every `npm ci`, in CI and in the Docker deps stage, for code that never shipped**.

The worker is gone. The controller and its UI are untouched, and still throw exactly where they
threw before; the note at `ensureWorker()` says how to bring it back, and that Foundry's own AI
belongs behind `ai.generate` and the budget anyway.

### The WASM converter, which is why the hook existed

`@schnsrw/core` — ~7MB of WebAssembly, one maintainer, last released May 2026 — turned
`.odt`/`.md`/`.txt` into DOCX and back for File → Open and Export As. Its worker does
`import "…_bg.wasm"`, which webpack cannot resolve without `experiments.asyncWebAssembly` +
`layers`; and its compiled output resolves the binary relative to `dist/` while the binary ships
in `wasm/`, so it needed a resolve alias on top of that.

`format-converter.ts` **keeps its shape**: the same exports, the same signatures, so the editor's
three call sites and the public `index.ts` re-export are untouched. `.docx` passes through exactly
as before — it never went near the worker. A foreign format now refuses with a sentence a person
can act on, rather than being handed to the DOCX zip parser and rendering as garbage, which is the
bug the module was written to fix.

Gone with it: the worker, its tsup entry, and both `rewriteWorkerUrls` plugins, which existed only
to repoint its URL — once for the JS output and once more for the dts pass.

⚠️ One trap on the way out: deleting the `node:fs` import from `tsup.config.ts` broke the build
with `ReferenceError: fs is not defined`. The embed-runtime config below it still copies
`embed.html` with it. The import stays.

### What this adds up to

    node_modules   3.1 GB (before §247)  ->  2.7 GB (Grid out)  ->  1.9 GB
    npm audit --omit=dev   8 findings  ->  0

And `npx next build` was run end to end **with no webpack hook** before this was raised: it
completed, every route rendered, so the hook's removal is proven rather than assumed.


## §249 — The editor could call Anthropic straight from the browser; it can't now

`DocOpsPanel` is the Press editor's own AI panel. Its default transport was `DirectTransport`,
which did this:

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      headers: { 'x-api-key': payload.apiKey, … }

From the **browser**, with a key the user pasted into a dialog and `localStorage` kept, and it was
the default in any browser that was not the Tauri desktop shell — which is to say, in Foundry.

Nothing in Foundry ever set `window.__casualFeatures__.docops`, so it never ran. But a route like
that goes around `ai.generate`, around the per-workspace provider and model settings (§8), and
around the AI budget that reads Anthropic's own billing (§159): spend through it would not appear
anywhere, and the key would be sitting in `localStorage` on whatever machine the panel was opened
on. Dead code with a hole in it is still a hole — a feature flag away from being live, and the
flag is a global anyone can set from a console.

All three transports are gone. `DirectTransport` for the reason above; `CollabTransport`, a
websocket to a collab server Gitwork does not run; `DesktopTransport`, a Tauri shell that is not
us either. `createDocOpsTransport()` no longer silently picks one.

> ⚠️ **This paragraph used to say it THROWS, and that was wrong — see §254.** It returned a throw
> for a few hours and broke Press in production, because `DocxEditor` calls it in a mount effect.
> It returns `null`, and §255 removed the whole surface anyway.

The INTERFACE stays on purpose. If DocOps is ever wanted here, the right shape is a transport that
posts to a Foundry route and comes out through `ai.generate`, with the model from workspace
settings and the spend on the budget. The panel takes one; it just no longer invents one.

**Guarded.** `src/testing/__tests__/no-browser-provider-calls.test.ts` scans client-side source —
the vendored editor's React package and Foundry's own components and hooks — for any
model-provider endpoint outside a comment, and fails on one. Source rather than the bundle,
because the vendored editor builds with its own toolchain and a new direct call would otherwise
only ever appear in a gitignored `dist/`. Server code is exempt by construction: it is not in the
directories scanned, and a server route calling a provider is the correct shape —
`src/server/ai-provider.ts` is where that belongs. The guard was proved by reverting the fix: with
the old transport back, it fails on exactly that line.

## §250 — Settings: Dispatch gets its own row, and sections stop floating in boxes

**What Dan saw.** The Knowledge base was live but he couldn't find it: it was the last of six tabs
under Settings → Automation. And every Settings section was a numbered `01 // API KEYS` widget
card, which on a settings page reads as boxes floating in space.

**The rail, audited.** Still 10 rows (the `settings-rail.test.ts` cap), now in four groups:

| Group | Row | Tabs |
|---|---|---|
| My account | Account | Account · Notifications |
| Workspace | Documents · Client forms · Appearance · People & access | as before |
| Workspace | Integrations | Integrations · MCP · **Developer** (moved from System: it is the REST API key, which is an integration) |
| AI & automation | **Dispatch** (new row) | Dispatch · Knowledge base · **Library** |
| AI & automation | Automation | AI agents · Pulse checks · Curator · Foreman |
| System | Labs · Audit & privacy | as before |

- **The Library is its own tab** at `/app/settings/library` (Super Admin, like the rest of
  Dispatch). The Knowledge base page is the overview only; an old `/app/settings/knowledge?tab=library`
  link is sent to the new URL, and the "Uploaded files" source card links there.
- **Every URL still works.** Grouping is presentation; each section keeps its id, permission and
  module gate. `/app/settings/developer` is unchanged, it just sits under Integrations.
- **Found in the audit, left alone:** `/app/settings/rate-card` still renders a panel but has had
  no rail entry since it was dropped from the nav (`a51bbe67`). Nothing links to it. It is
  financial data behind the Developer-rates switch, so whether it comes back is Dan's call.

**Sections, not cards.** `SettingsCard` now renders a plain heading on a hairline with the content
flush under it: no box, no `NN //` number. 71 section numbers and every padding override went
from 21 files. A danger zone keeps a tinted box. The rest of the platform keeps the numbered
widget card; DESIGN.md → *Settings sections* records the exception.

**Checked.** `/demo/knowledge` (both tabs) at 1440 and 375 wide: no sideways scroll, the file
table scrolls inside its own box. The signed-in Settings pages can't be opened locally (no DB),
so the rest was checked by type and by reading each panel's markup.

## §251 — Settings, page by page: the right control for each choice, and a rail you can scan

§250 took Settings out of numbered boxes. Dan's next question was whether each page had actually
been looked at: is a table the right shape here, a toggle or a checkbox, a field or something
else, and can you find your way round. Four audits went through every page, signed in on
production, and found as many bugs as layout problems. This section is what came of them.

**The rail.** A plain grouped list, one line a row, no box, no description under each row. Every
page you'd look for has its own row instead of hiding as a tab:

| Group | Rows |
|---|---|
| Account | Profile · Notifications |
| Workspace | Documents (Defaults · Templates) · Client forms (Onboarding · Launchpad) · People & access · Appearance |
| Connections | Integrations · Claude (MCP) · API |
| AI | Dispatch (Assistant · Knowledge base · Library) · Automation (AI agents · Pulse checks · Curator · Foreman) |
| System | Labs · Audit log · Privacy & data |

While the account loads, the rail draws its outline. It used to draw the cut-down rail a member
without settings access sees, so every admin was told "Workspace settings are managed by your
admins" for a moment on every visit. Every URL and permission is unchanged.

**Bugs fixed on the way.**
- **Document defaults** dropped characters as you typed, and lost focus after each save (every
  keystroke saved, and the snippet rows were keyed by their own title).
- **Notifications:** quick clicks undid each other, and the route refused the `mobile` channel, so
  anyone whose routing carried `team.message → mobile` (everyone since Sep 2026) got a 400 on every
  tick. Email, Slack, the Push master, digest cadence and quiet hours were controls the server never
  reads; they are hidden, with a comment saying why, until the dispatcher can deliver them.
- **Onboarding** cancelled the last edit's save when you left the builder, said "Saved ✓" when a
  save failed, and its preview hid the heading the live page shows.
- **Launchpad's** options box stripped spaces and new lines as you typed, nothing could set the
  default template, and "All templates" threw away unsaved edits without asking.
- **Integrations:** a failed email save was silent, a banner said email wasn't active (it sends
  every password reset), and the branded share domain told people to point a CNAME at Vercel,
  which would break their links. That section is hidden until a VPS-side domain flow exists.
- **Developer:** the "API authentication" block told people to set a key in Vercel's project
  settings. It is gone, and so is the hand-kept list of 134 endpoints; the page is API keys plus
  the base URL and a link to `/api-docs`.
- **Pulse checks:** the editor's Enable switch read a stale copy, so it didn't flip. **AI agents:**
  a failed save spun for ever, and a click outside the drawer threw away a pasted prompt.
- **Privacy & data** was all placeholders, and its retention table was wrong. It is now real: who
  sees money (the Developer rates switch, moved from Document defaults, where Admins saw a switch
  only Super Admins could save), Drive backup, and a retention table built only from what runs.

**The rules it settled** are in DESIGN.md → Settings sections: one control per kind of choice
(Switch for instant on/off, Segmented for two to four options, a radio for "the default",
`app-table` for rows of fields, one `⋯` menu instead of a button per action, `Modal` for anything
destructive), a Save beside what it saves, saved secrets shown as "Connected · Replace", and
anything that doesn't work hidden rather than shown disabled.

**Moved.** Bulk candidate import is Hiring's "Import CSV" button. Figma is connected on its
Knowledge base row (with Check links), not on the Dispatch page; the Dispatch page is the switch
and AI spend. Foreman's daily findings stay on the Desk; Settings keeps only the muted and
dismissed ones, to restore.

**Checked.** Full `tsc`, lint (no new warnings), the whole vitest suite (the known Node 26
failures aside), `audit:ui` and its self-test. `/demo/knowledge` at 1440 and 375 wide. The
signed-in pages were checked on production after the deploy.

**After it went live** (checked page by page on production, 10 Dec). Three things looked wrong in
the real data that the demo hadn't shown:
- Every `app-table` header sat centred over left-aligned cells. A `<th>` centres itself by
  default and the shared rule never said otherwise; `.app-table thead th` now aligns left.
- Claude (MCP) drew an empty grey square before every connection, the placeholder for an app
  logo that no app sends. It's gone, and the dates no longer wrap.
- Templates was a dozen boxed cards of one row each. It is one section with a plain sub-head per
  document type, and the default radio shows only where a type has more than one template.

Knowledge base shows "Not yet" under Last used for every source. That is what the server returns
(no `DispatchSourceUse` rows), not a display fault; whether Dispatch has simply not been asked
anything since 9 Dec, or the write is failing, is still to be checked.

## §252 — Settings shows what Foundry runs on, and what's out of date

**Settings → Developer → Dependencies** (`/app/settings/dependencies`) shows every direct
dependency, the advisories that affect what's installed, and the support dates of the runtime.
Until now the only way to find out was to run an audit by hand. Admins and Super Admins only:
the tab is hidden from everyone else, and `/api/settings/dependencies` returns 403 to them
(`assertAtLeastAdmin`). The Settings rail is at its cap of ten rows, so this is a second tab on
the existing Developer row, not a new row.

- **Installed versions are what the running image was built with.** The standalone output carries
  no lockfile, so the Docker builder stage runs `deploy/dependency-snapshot.ts`, which reads
  `package.json` + `package-lock.json` (+ the Dockerfile's base image and compose's `db:` image) and
  writes `/app/dependency-snapshot.json`; the runner stage copies it in. It resolves each package
  the way Node does, nested copies and the vendored editor workspaces included, and records which
  direct dependency pulls each one in. It never fails the build: on any problem it writes a
  placeholder that the panel explains. In dev there's no snapshot, so it reads the checkout's
  lockfile and says so. The script lives in `deploy/` because `.dockerignore` drops `scripts/`.
- **Latest versions** come from npm's `dist-tags`. A package on a pre-release (next-auth
  `5.0.0-beta.32`) is compared with its own tag, not npm's older `latest`, so it reads as current.
  Under 1.0, a minor change counts as major (`semver.ts`).
- **Advisories** come from npm's bulk advisory endpoint and are checked against **every installed
  copy**, not only direct dependencies, because most of them come in through another package.
  Each one says whether it reaches production or dev only, what pulls it in, and the version it's
  fixed in.
- **Runtime**: Node (`process.version`), Next.js, Postgres (`server_version`) and pgvector (from
  `pg_extension`), plus the two container images. The end-of-support date for each line comes from
  endoflife.date: a warning within 90 days, a notice within 180.
- **Only package names and versions leave the server**, and only to `registry.npmjs.org` and
  `endoflife.date`. Every call has a timeout, and at most eight run at once. The report is cached in
  memory for 12 hours, or 10 minutes if part of it failed. Refresh skips the cache but is limited to
  once a minute. A lookup that fails marks only its own row "couldn't check". If the advisory
  service is down, the page says that, not "no advisories".
- **Held back on purpose** (`held-back.ts`): Univer, three, web-tree-sitter, tree-sitter-wasms,
  pdf-parse, next-auth, React and `@sparticuz/chromium`. Each carries its reason on its row.
- No schema change. Code: `src/server/system/` (semver, snapshot, registry, advisories, eol,
  held-back, dependencies), `src/components/settings/dependencies-panel.tsx`.
- Tests: `src/server/system/__tests__/` covers bump classification (with pre-releases and 0.x),
  the snapshot builder against a fixture lockfile (nesting, dev flags, a workspace link, an optional
  peer), advisory ranges and mapping, the EOL thresholds, and the whole report on a mocked network,
  including what reaches it and how it degrades. A route test checks that every role below Admin
  gets 403 and fetches nothing. A render test covers the panel.

## §253 — /production-ready is the marketing page: an audit to book, for search and for AI answers

The owner's decision: `/production-ready` is **the** public marketing page on this host, and its
job is to get someone asking "is my app ready for real users?" to **book a production-readiness
audit** with Gitwork, with the free scanner as the instant value on the way. Before this change the
host told search engines and LLMs almost nothing useful: the sitemap's only priority-1 entry was
`/pulse-overview` (an internal pitch with a mock scan card), `/production-ready` was not in the
sitemap at all, and `/llms.txt` described Foundry as a private platform and sent readers away.

(§248–§249 are the Press changes and §250 the Settings change, merged in parallel.)

### Keyword research, and its limits

No paid keyword-volume data was available, so the choice rests on free evidence: how competing UK
and international offers name the same service (production-readiness reviews and checklists,
"vibe code audits", "AI app readiness reviews", prototype-to-production and launch-readiness
reviews), the checklists the AI-builder platforms publish for their own users, and the questions
founders ask in public threads. Primary phrase: **production-readiness audit**. Cluster: *is my
app production-ready*, *AI-built / vibe-coded app audit*, *app security and code review*,
*pre-launch review*, *free production-readiness scan*. They are used where a reader would expect
them (title, H1, H2s, FAQ questions), not stuffed. Treat the choice as a hypothesis to check
against Search Console once the page has impressions.

### One content module, four outputs

`src/app/production-ready/content.ts` holds every word. From it:

- **The page** (`page.tsx`): rebuilt around the booking CTA (header, hero, offer card, audience
  section, close — the same `BookingLink`, still resolved client-side so the page stays static),
  the free scanner unchanged in the hero, a "what the audit covers" section citing OWASP, the ICO
  and W3C, a 12-question FAQ written so each answer stands alone, a visible breadcrumb, a
  `<time>` last-updated date, and `<main>`/`<nav>`/`<section>` landmarks it did not have.
- **`/production-ready.md`**: the same page as Markdown (llmstxt.org convention), `text/markdown`,
  with a `Link: rel="canonical"` back to the HTML. Advertised from the page with
  `<link rel="alternate" type="text/markdown">` and in an HTTP `Link` header (`next.config.ts`).
  Not in the sitemap: it is an alternate, not a second page.
- **JSON-LD**: one `@graph` — Organization and WebSite (the same `@id`s as the portal footer, so
  it is one entity across pages, now with the company number and VAT ID), WebPage, BreadcrumbList,
  a Service for the audit (no price: none is published), a Service for the free scan (price 0),
  and FAQPage built from the same array the visible FAQ renders. No Review, rating or
  LocalBusiness markup, on purpose.
- **`/llms.txt` and `/llms-full.txt`**: now route handlers (the static `public/llms.txt` is gone),
  leading with the audit and still saying the rest of the host is private and token pages must not
  be cited.

Two fixes on the way: the title was being suffixed by the root layout's template ("… · Gitwork ·
Foundry"), now `title.absolute`; and the H1 used a non-breaking hyphen (U+2011), so it never
contained "production-ready" as people type it.

### Crawlers

`robots.ts` names the AI search and training crawlers and allows them on the public pages. The
trap: a crawler obeys **only** the most specific group naming it (RFC 9309), so every named group
must repeat the full private disallow list. Both groups are built from one constant in
`src/lib/crawl-rules.ts`, and `robots-sitemap.test.ts` fails if they ever differ. Training
crawlers get the same rules as search ones — deliberately: everything not disallowed is public
marketing or reference content, and a model that has read the page can answer accurately.

`/pulse-overview` is now `noindex, follow` and out of the sitemap, with a banner to
`/production-ready`. It is not disallowed in robots.txt, because a blocked crawler never sees the
noindex. Rewriting it instead would have made a second page compete for the same queries.

`<html lang>` is now `en-GB`, matching the copy and the existing `og:locale`.

### IndexNow

A key file in `public/` and a separate `indexnow.yml` workflow that runs after a **successful**
deploy, only when the page's sources changed in that commit, and only warns on failure — it cannot
delay or fail a deploy. Google does not take part in IndexNow; Bing (which Copilot answers from),
Yandex, Seznam, Naver and Yep do.

### Not done, and what a scan will still flag

No RSS/Atom feed (`aeo_content_feed` will warn: there is no stream of content to syndicate), no
Search Console or Bing Webmaster verification tag (needs an owner account), no LocalBusiness or
Review schema (not applicable / would be invented). The audit's price and duration are not stated
because the repo states neither; if they are agreed, they go in `content.ts` and every output picks
them up.
---

## §254 — A missing optional feature took the whole editor down

§249 made `createDocOpsTransport()` **throw**, on the stated reasoning that a throw "names itself
at the call site rather than surfacing later as an empty panel". That reasoning was written
without reading the call sites.

`DocxEditor` calls it unconditionally in an effect on mount, purely to decide whether to light up
an AI button. A throw inside an effect escapes it and takes the component down with it. The result
in production was not a console warning: **Press rendered a full-screen Next.js runtime error and
no document at all** — `PressDocumentPage → PressEditor → Zu`. Every Press document, for the hours
between the two deploys.

It was found by driving the real app in a browser, not by a test: `tsc`, lint and 12,000 unit
tests were all green on the broken build, because nothing mounts the editor in a test. The three
call sites now treat a missing transport as "no AI in this build" — the enable effect sets
`aiEnabled(false)` and returns, the panel is not rendered, `CasualEditor` passes `?? undefined`.

The rule this leaves behind, which is the whole point of the entry: **a missing optional feature
must never be able to take the editor down.** A capability check returns a value; it does not
throw. Where the check runs on mount, a throw is not a loud failure — it is an outage.

---

## §255 — The inherited AI comes out: 17,924 lines nobody could reach

The fork arrived with a complete local-LLM writing stack. **None of it had ever run in Foundry.**
The DocOps panel gates on `window.__casualFeatures__.docops` or the Tauri desktop shell; nothing
sets that flag and we are not Tauri. `press-editor.tsx` passes six props and neither `ai` nor
`features` is among them. The writer pipeline was equally unreachable — its worker went in §248
and `setWriterWorkerUrl` is never called, so `ensureWorker()` throws the moment anything reaches
it, the same landmine as §254 with a click in front of it instead of a mount.

So §254 was a crash in code whose only job was deciding whether to light up a button that could
not light up. That is the argument for removing it rather than fixing it.

**What went.** `docops/` (panel, bridge, tool catalog, transports). `lib/writer/` entire (intents,
registry, `validateAndRetry`, `applyAsSuggestion`, `docContext`, pipeline). Seven panels and
dialogs: `AISuggestionPanel`, `SelectionAskAi`, `ChatPanel`, `WritingAssistantSheet`,
`TranslateDialog`, `TranslateDocumentDialog`, `InlinePreviewPopover`, `WriterStatusPill`. Both
translate paths — they are LLM-backed, not a dictionary. The AI context-menu entries, the Cmd+J
pill, the rail toggles, the `ai` SDK prop.

And **`packages/docops`**, a separate npm **workspace** found on the way: an MCP server, an agent
runtime and BM25 retrieval, 2,518 lines, no dependencies, no `dist/`, and not imported by
anything. It was being copied into the container by the Dockerfile and asserted by a guard test;
both were updated.

**Kept on purpose.** `markdownToFragment`, lifted to `lib/`. It lived under `lib/writer/` so it
read as AI, but its only import is `prosemirror-model` — a pure markdown→ProseMirror walker that
the tracked-change bridge methods (`proposeChange`, `suggestRewrite`) depend on, and those are not
AI-specific. Deleting a working non-AI utility because of the folder it sat in would have been the
easy mistake here.

**Why not wire it to our own key instead.** Because the MCP already does this job properly:
`set_press_content` writes Press content server-side through `ai.generate`, with the model from
workspace settings and the spend on the AI budget (§159). The inherited `DirectTransport` called
`api.anthropic.com` straight from the browser with a key out of `localStorage` — around the
workspace settings and around the budget. Reviving it would have meant building a route, a
tool-call proxy and budget accounting to duplicate something that works.

This does not close off in-editor AI. A non-technical person in Press cannot reach the MCP, and
"rewrite this paragraph" is a fair thing to want. It is far smaller to build fresh — one
selection, one `completeText` call, one suggestion — than to revive a 12-round tool loop.

**Verified by rendering it.** Press on the stripped build: editor renders, canvas editable, typing
lands, **0 page errors**, and the screenshot is pixel-identical to before — same toolbar, same
rail, same cover, same word count. Nothing a user can see changed.

## §256 — Pulse looks for site-wide files at the root, whatever page it scans

**The fault.** A scan of `https://foundry.gitwork.co.uk/production-ready` said the site had no
`llms.txt`, no sitemap and no About page. All three exist. The extended checks built their probes
as `${httpsUrl}/robots.txt`, and `httpsUrl` is the whole scanned URL, so they asked for
`/production-ready/robots.txt` and `/production-ready/llms.txt`, got 404s, and reported the
files missing. `pulse-scan.ts` already probed the origin for its own site-level paths (`baseUrl`,
and `openApiOrigin` after the petstore case); the modules it hands `httpsUrl` to did not.

The same construction ran the **exposed-file probes**: `/.env.prod`, `/.env.docker`,
`/package.json`, `/composer.json`, `/.DS_Store`, `/actuator`, `/metrics`, `/graphql`, and in
`pulse-scan.ts` `/phpinfo.php`, `/.git/config`, the debug tools, the SQL dumps and `/admin`. So
any scan of a page below the home page could miss a leaked `.env` on the origin. A scan of a URL
with a query string or a trailing slash broke the same way.

**The fix.** `siteOrigin()` in `pulse-checks/_types.ts`, used by `ai-aeo.ts` (llms.txt, robots.txt,
rss.xml), `seo-extended.ts` (sitemaps), `security-extended.ts` (exposed files, debug endpoints,
GraphQL introspection), `api-quality.ts` (health and spec endpoints) and `probeTopicPage` (About,
the security whitepaper and the other topic pages). `pulse-scan.ts` passes `baseUrl` to
`probeAdminPaths` and `checkPaths`, and `openApiOrigin` to the `/graphql` probe. The page itself
is still read at the URL that was scanned.

**Cookie consent read the page's own copy as a banner.** The same scan said "a cookie notice is
shown, but it offers no way to reject", which put UK compliance at 75%. The page has no banner: its
copy lists "no cookie consent" among the gaps an audit finds, and `cookieBannerSignals` counted any
run containing "cookie consent", "cookie notice" or "cookie banner". It now counts those phrases
only as a banner's title, a run of five words or fewer. A statement of cookie use ("We use cookies
to…") is still a notice wherever it appears, and a banner titled "Cookie consent" with only an
Accept button still warns.

**Tests.** `pulse-checks/__tests__/deep-url-origin-probes.test.ts` scans a deep page through every
module that probes paths and asserts nothing is asked under the page, that `/.env.prod`,
`/package.json`, `/graphql` and `/rss.xml` are asked of the origin, and that `aeo_llms_txt` and
`aeo_sitemap` pass when the root has them. A case in `unwithhold-scanA.test.ts` covers the cookie
copy. Both were run against the old code first: 3 of the new assertions failed there, all pass now.

## §270 — Foundry is safe for a second business

Before another business signs in, every place that quietly meant "Gitwork" now asks whose
workspace the caller is in. Gitwork's workspace (slug `gitwork`) sees no change: each fix keeps
today's behaviour for it and only changes what another business gets. The question is asked in
one place, `src/server/workspaces/home.ts` (`isGitworkWorkspace`, matched on the slug).

**What was Gitwork's and now stays Gitwork's.**
- **Golf Data and course requests** were keyed on the slug `wedge`, so any business with a client
  of that slug got Big Wedge's console and pipeline. Both now also need the client to be in
  Gitwork's workspace (`hasGolfData`, `hasCourseRequestsIn`): the six golf routes, the MCP's
  `get_golf_data`, the course-request access check and the wiki's sections (`gitworkSections`).
- **Templates.** A new document with no template named took the stock template by its global
  slug, which is Gitwork's own row. `starterTemplateFor` keeps Gitwork's choice exactly and gives
  anyone else a template they can see, or none. Used by Docs, the MCP, automation, Pulse and Care
  reports. `createPlatformBusiness` seeds nothing: every seeder writes Gitwork-branded content or
  upserts by a global slug that would rewrite Gitwork's rows.
- **Keys on the server.** `ANTHROPIC_ADMIN_KEY` and `OPENAI_ADMIN_KEY` read billing for Gitwork
  only; another business uses the key it saved. `GITHUB_TOKEN` is Gitwork's GitHub account, so
  Dispatch's code tools, its link checks and its knowledge panel say GitHub isn't connected for
  anyone else.
- **Pulse leads** (the public scanner's email addresses) 404 outside Gitwork.

**Gates that only saw browsers.**
- **Modules.** The middleware checks a workspace's modules for a browser session only.
  `requireAuthedUser` now applies the same rule to API-key and mobile callers, and the MCP lists
  and runs only the tools whose module the workspace has (`src/server/mcp/tool-modules.ts`).
  Gitwork is unrestricted, so nothing changes for it.
- **`/api/dev/**`** needs a platform admin, or the server's own `API_KEY` for the seeders and the
  Big Wedge jobs. A sweep test fails on any handler without that check. ⚠️ Merge accounts
  (Settings, Team) is now platform admins only.

**Slack.** The three Slack endpoints fell back to "any workspace with a signing secret". They now
route strictly by `slackTeamId` (`slackWorkspaceForTeam`). The one fallback is Gitwork, and only
while its own team id is unrecorded; at start-up `backfillSlackTeamId` records it when exactly one
workspace has a bot token and none.

**Smaller.** Page titles look the client up in the viewer's own workspace (`sessionClientName`).
Drive backup tries Gitwork's owner accounts for Gitwork and the business's own Super Admins for
anyone else. Jira's "already connected" check looks only inside the business. "View all
monitors" goes to `/app/monitors` outside Gitwork. `/desk` names a business's own members, not
Gitwork's roster. "Our own email domains" (commitments, Scribe's attribution, reply emails) are a
business's `allowedEmailDomains`.

**Guarded.** `src/server/__tests__/second-business-safety.test.ts` runs each path as Gitwork and as
another business. Each fix was broken in turn and a test failed every time. The isolation fixture
gains a Pulse lead on Gitwork's side.


## §271 — Branding for every business

Foundry now wears the business it belongs to. Until this, every workspace other than Gitwork saw
Gitwork's name, logo, company number and footer on its own documents, e-sign emails and client
pages, because those were read from `src/lib/gitwork.ts` directly.

**One resolver.** `workspaceIdentity({ slug, name, branding })` in `src/lib/workspace-identity.ts`
is what every surface reads. It is pure, so the server and the browser agree. For Gitwork it
returns Gitwork's fixed identity whatever is stored, and every formatter (`disclosureLineFor`,
`letterheadLinesFor`, `coverFooterFor` and the rest) hands back the very string `gitwork.ts` would.
For anyone else it returns their own branding, and a legal field they have not filled in is left
out, never borrowed. `loadWorkspaceBrand(workspaceId)` (`src/server/workspace-identity.ts`) loads it
once per request.

**The shape.** `Workspace.branding` is the same Json column; its shape grew in code
(`src/lib/workspace-branding.ts`): product name, business name, light and dark logos, a mark, a
favicon, an accent colour, legal details, an email footer and a "Powered by Foundry" switch. The
parser still returns the six document defaults exactly as before. The PATCH route validates the
new fields (images must be https, a site path or an uploaded image; the accent a six-digit hex).

**Where it shows.**
- The app: the sidebar logo (`AppLogo`), tab titles and favicon, and the accent. `src/app/(app)/layout.tsx`
  resolves the signed-in workspace on the server and renders the accent as a `<style>`, so there is
  no flash of Foundry blue. Gitwork gets no style and no metadata change.
- The accent: `brandScale()` in `src/lib/brand-scale.ts` turns one colour into the `--brand-*`
  scale for both themes, clamped so buttons and links pass AA. A seasonal theme still wins.
- Public pages: `/docs`, `/sign`, `/onboarding`, `/wiki`, `/timeline`, `/report`, `/connect` and
  `/invite` read the RECORD's workspace, not the viewer's. A document under a share link used to
  fetch branding anonymously, which answered for Gitwork; the page now hands the document its own.
- Documents: the cover letterhead, the running header, the parties and signature placeholders, and
  the Press template. A new document's blueprint is written in Gitwork's words, so for another
  business `rebrandValue` swaps them for its own (enum values such as `brandLockup` are left
  alone). The same goes for the workspace document defaults and the Care monthly report.
- E-sign emails: another business's carry its name, mark and small print, and go out through its
  own email settings (`sendWorkspaceEmail`). Gitwork's keep the Gmail SMTP path, the sender, Harry's
  sign-off and every byte of the HTML.
- AI prompts: Scribe and Dispatch's answer call name the business rather than Gitwork.
- Settings → General → Branding (Admin and above), and the getting-started step counts a logo or a
  business name.

**A bug on the way.** The shared Pulse report read `prisma.workspace.findFirst()` with no `where`,
so every business's report wore whichever workspace the database returned first. It now reads the
scan's own workspace.

**Left as Foundry or Gitwork, on purpose.** The sign-in pages (`/login`, `/portal/login`) are the
platform's front door and are graded by Pulse as such. The OG images keep the Foundry card. "Foundry
HQ", the Atlassian app name "Foundry by Gitwork", the demos and Gitwork OS are Gitwork's own. Foundry
OS's assistant prompt still says Gitwork (the phone is Gitwork's). Hard-coded Tailwind `blue-*`
classes do not follow the accent; `--brand-*` does.

**Proved.** Gitwork-unchanged tests compare against output rendered by the code as it was before
this change: the three e-sign emails byte for byte (`fixtures/esign-emails.gitwork.json`) and the
Press template part for part, for all three covers (`fixtures/press-template.gitwork.sha256.json`).
The resolver, the page titles, the accent and the report page each have a Gitwork case and another
business's case, and `branding-sweep.test.ts` fails if a public page or an outgoing builder imports
`gitwork.ts`. Each test was checked by breaking the code it guards and watching it fail.

## §272 — Billing and a public sign-up

Multi-tenant PR 4 of 5. Another business can now start a free trial on its own at `/signup`, and
pay for Foundry through Stripe once the trial ends. Setup steps for Dan: `docs/setup/stripe.md`.

### The rule that decided everything else

**Gitwork, and every workspace that existed before billing, is never gated and never sees
billing.** `Workspace.billingStatus` defaults to `COMPLIMENTARY`, so every existing row is
complimentary the moment the column lands. Only a business made by `/signup` (or one Dan takes off
Complimentary in the Platform console) is `TRIALING`. A complimentary workspace returns on the
first line of the write gate, the webhook never changes one, the banner and Settings → Billing
never show for one, and the Platform console refuses any billing change to Gitwork outright.

### What it adds

- **Schema, additive only, no new `@unique`:** on `Workspace`, `billingStatus`, `planId`,
  `trialEndsAt`, `pastDueSince`, `stripeCustomerId`, `stripeSubscriptionId`, `billingSeats`. New
  models `Plan`, `StripeEvent` (processed event ids, for idempotency) and `SignupVerification`.
- **The rules, pure, in `src/lib/billing-rules.ts`:** a trial is full access until `trialEndsAt`,
  then read-only. A failed payment keeps full access for 7 days from `pastDueSince`, then
  read-only. Cancelled is read-only. The banner shows only in a trial's last 5 days, or when
  something is wrong. No banner names a price.
- **Read-only, enforced in `requireAuthedUser`**, from billing fields read with the membership it
  already loads, so it costs no extra query. Reads always work. Writes get a 402, except paying
  (`/api/billing`), signing in and out, the person's own account, and taking people out of the team
  (so a per-seat bill can always be reduced). The iOS app's refusal is plain text with nothing to
  follow (App Store 3.1.1, `docs/setup/app-store.md`); `/api/billing` refuses the app outright.
- **Billing off means nobody is read-only.** Until both `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` are set, no one could pay, so nothing is gated, and `/signup` is a 404
  unless `SIGNUP_ENABLED=1` too. All three are synced from GitHub secrets by `deploy.yml`.
- **Stripe without a new dependency:** `src/server/billing/stripe.ts` calls the REST API with
  `fetch` and form encoding (Checkout in subscription mode, the customer portal, the
  subscription's quantity), and checks the webhook signature itself: HMAC-SHA256 of `t.body`,
  any `v1` may match, five minutes either side.
- **`/api/webhooks/stripe`** handles the six events the guide lists. Each event id is recorded
  after it is applied, so a redelivery is skipped and a failure is retried by Stripe.
- **Seats follow the team.** Archiving, restoring, reinstating or accepting an invite queues a
  quantity update on a per-seat plan. It never throws, so a Stripe outage can't stop someone being
  removed.
- **`/signup` and `/signup/verify`.** Step 1 stores the details (the password only as a bcrypt
  hash) and emails a single-use link, valid 24 hours; nothing is made yet. Step 2 asks for the
  password again, then makes the business through the same `createBusinessWorkspace` the console
  uses, on the default plan's modules and trial, and signs the owner in. A mail scanner opening the
  link creates nothing. An address that already has an account gets a "you already have one" email
  and the form answers the same either way. Rate limited per IP, with a honeypot and Turnstile.
  The login page offers "Start a free trial" only while sign-up is on.
- **Platform console:** a **Plans** panel (name, per seat or flat, Stripe price ID, seat limit,
  modules, trial days, default for sign-ups; archived, never deleted) and a **Billing** section on
  each business (complimentary switch, plan, trial end, and Stripe's ids and seats read-only). The
  demo console mirrors both.
- **Settings → Billing** (`/app/settings/billing`), under People & access in the rail so the rail
  stays at ten rows: plan, status, trial end, seats, and **Add card** or **Manage billing**.
  Super Admins of a non-complimentary business only; a 404 for everyone else. The app shell shows
  the banner, with a link only for those who can act on it.

### Known gaps

- **MCP writes are not gated.** The MCP resolves its caller outside `requireAuthedUser`, and a
  tool call can't be told apart from a read by its method.
- **A plan's seat limit is shown, not enforced** on invites.
- Adding a card during the trial starts the paid subscription straight away; Checkout is not given
  the rest of the trial.

### Tests

`src/lib/__tests__/billing-rules.test.ts`, and `stripe`, `stripe-events`, `billing-gate` and
`signup` tests under `src/server/billing/__tests__/`. `billing-gate` runs the real
`requireAuthedUser`: Gitwork and complimentary workspaces write freely, a lapsed trial reads but
gets a 402 on a write. Each was proved by breaking the code it covers: removing the complimentary
early return, a trial that never lapses, the gate not called, the webhook allowed to touch a
complimentary workspace, no idempotency, no signature tolerance, the iOS message carrying the web
text, a business made at step 1, and the schema default flipped. Every one failed the suite.

## §273 — Each business connects its own Slack, Google and GitHub

Gitwork's Slack app, Google client and `GITHUB_TOKEN` are Gitwork's own, so since §270 another
business simply had none of the three. Now each business connects its own, from **Settings →
Integrations**, and Gitwork sees no change: its pasted bot token and signing secret, its `google`
sign-in and stored refresh tokens, its env `GITHUB_TOKEN`, its Scribe organisers and its iOS and
desktop sign-in all take the paths they took before. The setup guides are `docs/setup/slack-app.md`,
`google-oauth.md` and `github.md`.

**Where it is kept.** A new `WorkspaceConnection` row per workspace and provider (status, the
encrypted credential, who connected it, the last error). One per workspace is enforced in code
(`saveConnection`), not by `@unique` (§2). `OAuthConnectState` holds the OAuth `state`: random,
stored hashed, 15 minutes, one use, bound to the person and to an httpOnly cookie scoped to the
callback path, so a callback lured onto someone else's browser connects nothing.

**Slack.** "Add to Slack" installs the shared Foundry app (`/api/integrations/slack/install` and
`/callback`, OAuth v2). The bot token goes in the same `Workspace` fields Gitwork's pasted token
uses, so every Slack reader is unchanged. A Slack team already connected to another business is
refused, and a pasted-token setup is never replaced without the admin confirming it. Signatures
are checked against the workspace's own secret when it has one (Gitwork), else env
`SLACK_SIGNING_SECRET` when the workspace is on the shared app (`slackSigningSecretFor`).
`app_uninstalled`, and `tokens_revoked` for the bot, mark the business disconnected. The button is
greyed with "Slack isn't set up on this server yet" until `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`
and `SLACK_SIGNING_SECRET` are set.

**Google.** Each person at a business clicks Connect Google, on the business client
(`AUTH_GOOGLE_BUSINESS_ID`). Their token is stored encrypted on new `User.googleBusiness*` fields,
apart from Gitwork's. `getUserGoogleAuth` picks the client: Gitwork's people always get Gitwork's.
Calendar and `drive.file` are asked for now; Gmail and reading Drive only once
`GOOGLE_RESTRICTED_SCOPES_APPROVED=1`, and until then a feature that needs them says "not available
yet". The Gmail connect also gained the same state check (it had none), with no change to who can
use it. The iOS sign-in and the desktop hand-off admit someone at a business by the web's business
rules and never provision them into Gitwork.

**GitHub.** A business pastes a fine-grained token and presses Save & check: Foundry asks GitHub
who it is and which repositories it can see, then stores it encrypted. Dispatch's code tools, link
checks and knowledge panel read with it. Gitwork keeps the server's token.

**Also.** Scribe's transcript cron runs each other business after Gitwork, with its members' own
Google, inside its own workspace and within the same per-run cap. Email sent from the server's
account for another business reads "{its name} via Foundry". The Platform console's business
popup shows each business's integration health. `deploy.yml` syncs the four new secrets.

**Every Google reader follows the user's own connection.** The first cut left eight readers on
Gitwork's token alone, so a business user who had connected Google still saw "not connected":
Backstage's calendar overlay and its Mac mail and calendar routes, the CRM mailbox read, the wiki's
client Drive, Dispatch's calendar, Drive and Gmail tools, Commitments, and the Docs/HR Drive backup.
Each now goes through one rule in `google-auth.ts` (`googleAuthForUser` for one person,
`googleAuthFromRow` / `googleConnectionUsable` / `googleConnectedWhere` for readers that load a
workspace's people). Gitwork's path is the same client and the same `googleOAuthRefreshToken` as
before, even for someone who also holds a business token. A business user reads with their own
token; a reader that needs a scope they weren't granted (Gmail or reading Drive before Google's
restricted-scope approval) shows its usual empty state with "not available yet", never a 500. The
Drive backup for a business writes with a Super Admin's own connection holding `drive.file`, else
any member's, which is all it needs: Foundry only touches the folder and files it creates.
`src/server/__tests__/google-readers.test.ts` runs every reader as Gitwork, as a connected business
and as a business without the scope; each reader was broken in turn and a test failed every time.

**Guarded.** `src/server/__tests__/connected-services.test.ts`, the mobile-callback and
meet-transcripts tests and `email-smtp.test.ts` run each path as Gitwork and as another business.
Each fix was broken in turn and a test failed every time.

## §274 — A new business is shown round

Multi-tenant PR 5 of 5. A business that has just signed up is walked through setting itself up,
and the people it invites are told what they can open. Dan's end-to-end test of the whole
programme is `docs/setup/trial-run.md`.

### The rule

**Gitwork, and every workspace that existed before this, never sees any of it:** no welcome page,
no redirect, no HQ card, no panel and no email. `Workspace.onboardingRequired` defaults to
`false`, so every existing row is false the moment the column lands. Only
`createBusinessWorkspace`, shared by the public sign-up and Platform → Add business, sets it true.
Gitwork is also refused by slug (`onboardingEligible` in `src/lib/welcome.ts`), so a hand-set flag
changes nothing for it. Nobody is ever redirected: the new owner arrives at the welcome page
because the sign-up and the owner's invite send them there, once.

### What it adds

- **Schema, additive only, no new `@unique`:** on `Workspace`, `onboardingRequired` (default
  false), `onboardingCompletedAt`, `onboardingDismissedAt` and `onboardingSampleClientId`.
- **`/app/welcome`**, for the business's Super Admins only (a 404 for anyone else). Six numbered
  cards, each Done or To do from real data (`welcomeSteps` in `src/lib/getting-started.ts`, built
  on the HQ checklist so the two agree): Welcome; Your brand (name, logo, colour, the same hooks
  as the Branding card); Invite your team (email and role, the invite emailed and its link shown);
  Connect your tools (Slack, Google, GitHub, each to Settings → Integrations); Turn on AI; Your
  first client (create one, or a **Sample ·** client with one task, removed in one click). Every
  card can be skipped. **Skip for now** or **Done, go to HQ** settles it; all six done settles it
  too. The route is in `UNGATED_APP_PREFIXES`; the page does its own check.
- **Landing.** `/signup/verify` signs the owner in to `/app/welcome`. An owner accepting a
  Platform-made business's invite lands there too (`landingAfterJoin`); everyone else lands on HQ.
- **HQ.** For that owner, until settled, the Getting started card is one line: **Finish setting
  up (n of 6)**. A business being shown round never gets the older checklist; every other
  workspace's card is unchanged.
- **The welcome email** (`src/server/welcome-email.ts`), in the business's own identity: what to
  do first, a link to the welcome page and the trial's end when it is TRIALING. Sent after the
  sign-up makes the business; it never throws. For a Platform-made business the owner's invite
  email becomes the welcome email, with the invite as its button.
- **"What you can see"**, a one-time panel on HQ for people who joined a new business (not its
  owners): their role and the products their business and permissions give them
  (`tourModulesFor`). Dismissed per browser, in `localStorage` behind try/catch. `/api/account`
  carries `memberTour`, false for Gitwork and every existing workspace.
- **`/api/workspace/welcome`**: the page's state, and its actions (sample, remove sample, invite,
  complete, dismiss, reopen). Each asks `requireWelcomeOwner` first, a 404 for anyone else.

### Known gaps

- Connected tools are read from the Slack bot token and members' Google tokens. When the
  Integrations PR lands its own connection records, `loadGettingStartedFacts` should read them.
- Platform has no Delete business; the trial run says how to take a test business out of use.

### Tests

`src/lib/__tests__/welcome.test.ts` (the schema default, eligibility, Gitwork refused even with the
flag set, landing, the member panel, the modules shown, the six steps),
`src/server/__tests__/welcome.test.ts` (as Gitwork, an existing business and a new one: only the
new one gets a page, an HQ offer, a sample, an invite or an email, and nothing is written for the
others), `welcome-email.test.ts`, and the sign-up and Platform creation tests (the flag is set,
the welcome email goes). Each was proved by breaking what it guards: the schema default flipped
to true, the Gitwork slug check removed, the eligibility check removed from `requireWelcomeOwner`,
the Super Admin check removed, the welcome email call removed from the sign-up, and
`onboardingRequired` left off `createBusinessWorkspace`. Every one failed the suite.

## §275 — HQ shows less at once: four figures, Needs you, and one tabbed panel

Dan, 10 Dec 2026, with a screenshot of `/app`: "so much going on in here, I just can't see it
all". Shown three layouts, he picked the one that keeps every card: "I don't mind the cards etc
... just there is so much it just doesn't become useful". So nothing left HQ. It stopped being on
screen all at once.

### What an admin's HQ is now

1. The context strip (date, greeting, who's off, Money · Analytics · Starters), unchanged.
2. **Four plain figures**: My tasks, Care waiting, Pulse health, Next meeting. The Standups
   figure moved into the Standups tab. The coloured side strokes are gone: four of five tiles
   carried one, so none of them stood out. A small dot by the label marks a figure that needs
   you (danger or warning); success and brand stay quiet.
3. **`01 // NEEDS YOU`**, unchanged.
4. **One tabbed panel**: Desk · Standups · Clients · Mail & calendar · Workspace. Its cards
   number from `02`, whichever tab is open.
   - **Desk** is the On your desk card. With nothing waiting it now says so (`whenEmpty`)
     instead of vanishing, which would leave a tab opening on a blank panel.
   - **Standups** is the Daily roll-up and the DevOps broadcast (only for those who could see
     them before: Admin+ or `tasks.publish`).
   - **Clients** and **Mail & calendar** are the old feed tiles; **Workspace** is the summary
     tiles (Pulse, Care, Docs, Launchpad, Team leave, Expenses, HR) and the Agentic workflow
     card. Each tab shows only when it has something the viewer may see.

The open tab is remembered per browser (`foundry.hq.tab.v1`, behind try/catch). Arrow keys move
between tabs. The **My tasks** figure still links to `#hq-desk`, which now opens the Desk tab
from any other; `#hq-rollup` opens Standups.

### What it loads

**Only the open tab is mounted**, so a closed tab's cards make no request. The page used to
fetch for every card at once. Now Gmail, the roll-up roster and its end-of-day preview, the
broadcast history, the Pulse scan list, the Care client list, the HR overview and the automation
data wait for their tab. Some tabs share queries with what is always on screen and still load
up front: the calendar (Next meeting), the client list (HQ reads it for Launchpad), and the
leave, expenses and Docs lists (the Desk). Switching back to a tab is a cache hit. No query was
added. On the demo, the cards on screen at load went from 19 to 6.

### Two things worth knowing

- **An in-page `#` link on a figure tile is a plain `<a>`, not Next's `<Link>`.** `<Link>` moves
  the hash through the router and never fires `hashchange`, so the tab never opened. Found in
  the browser; nothing in the gate would have.
- **The figure row's columns are data** (`TODAY_BAND_GRID` in `src/lib/hq-rows.ts`). The old
  rule put four tiles in three columns between 1024 and 1279px, leaving an empty cell. Four is
  now two-up below `xl` (a 2×2 block on a phone rather than ~450px of stacked figures) and one
  row from `xl`.

### Not changed

The developer HQ (`DevOverview`) keeps its layout and gets the calmer figure tiles. The guest
HQ and the Needs you card are unchanged. `/demo/hq` renders the real `AppOverview`, so the demo
follows on its own.

### The dock bar is hidden on HQ

Dan, asked whether the pinned On Your Desk dock should stay on HQ now that the Desk tab repeats
it: "Hide it on HQ". **Only the collapsed bar goes**, on `/app` and `/demo/hq`
(`isDeskTabPage` in `src/lib/hq-rows.ts`). The drawer itself stays mounted, so **⌘J still
opens it on HQ** for Inbox, Meetings, Alerts and the Brief, and every other page keeps the bar.
On a phone this also frees the 48px the bar covered at the bottom of HQ.

Checking that in the demo turned up a crash: the demo's fake desk-attention response has no
`purgeReview`, so `PurgeReviewBanner` threw and the error boundary swallowed the whole drawer
for an admin. The real API always sends it; the banner now reads it with `?.`.

### Tests

`src/lib/__tests__/hq-today-grid.test.ts`: every tile count fills its rows at every width, each
column count is written into the class it applies, and no figure tile has a side stroke. Proved
by putting the old four-tile rule back (`lg:grid-cols-3`): it failed on the empty cell.
Checked in the browser on `/demo/hq` at 1440 and 1280 (light and dark) and 375 (light and dark):
every tab, numbering, the remembered tab across a reload, the `#hq-desk` link from two other
tabs, and no sideways scroll on the phone. `/demo/dev` was checked for the shared figure row.
The dock: no bar on `/demo/hq` at 1280 and 375, ⌘J opens and closes the drawer there (dark),
and the bar still shows on `/demo/dev`. `isDeskTabPage` is tested, and a source check that only
the bar (not the panel or the phone sheet) depends on it fails if the bar is shown again.

## §276 — Platform moves from the sidebar into Settings → Labs

Dan, 10 Dec 2026: the Platform item in the sidebar footer ("Platform · All businesses", under the
AI spend card and Handbook) should live in Settings instead of cluttering the sidebar.

### Where it went, and why Labs rather than a rail row

**Settings → Labs, in a group of its own at the top, shown only to platform admins.** Two homes
were possible: a row in the Settings rail that links through to `/app/platform`, or an entry in
Labs. Labs won on both rules that apply:

- **CLAUDE.md §4a.** `/app/<name>` with a sidebar item is for a main product. Platform is not one a
  business uses; it is Gitwork's own internal console, and "an experiment or internal-only
  surface → Settings → Labs" is exactly the rule. It keeps its route; Labs is the entry point.
- **The rail is already at its cap.** `settings-rail.test.ts` holds it to 15 rows and it has 15
  (`RAIL_ENTRY_COUNT` counts every row, gated or not). A sixteenth row would break a rule Dan set
  for the rail, and a rail row is meant to open a Settings section, not leave Settings.

The entry follows the other Labs rows: **Open** with the external-link arrow, opening in a new tab.

### What changed

- `src/components/app-shell.tsx`: both sidebar entries are gone (the desktop footer and the
  mobile drawer), with the `BuildingOffice2Icon` import and the `isPlatformAdmin` read they used.
- `src/components/settings/labs-panel.tsx`: a **Platform** group with one entry, **Platform
  console**, linking to `/app/platform`. The group carries `platformAdminOnly` and is filtered on
  `/api/account`'s `isPlatformAdmin`, so a workspace Super Admin who is not a platform admin
  doesn't see it, nor does an older cached account without the flag.
- **The gate is unchanged.** `/app/platform` still 404s anyone who isn't a platform admin on a
  live `isPlatformAdminUserId` read, every `/api/platform` route still calls
  `requirePlatformAdmin`, and the path stays in `UNGATED_APP_PREFIXES`. Hiding the Labs row is
  tidiness, not access control.
- **⌘K never had it.** The command menu's "Go to" list is `primaryNav`, and Platform was in the
  footer, so nothing there changes. Nothing else in `src/` linked to `/app/platform`.
- CLAUDE.md §4 gains a Platform row and §4a names it; ONBOARDING.md's list of where surfaces live
  mentions it; `docs/multi-tenant-roadmap.md` no longer calls it a sidebar item.

### Known gap

Labs is itself Super-Admin-only and part of the `labs` workspace module. A platform admin switched
into a business where they are not a Super Admin, or which doesn't have Labs, has no Settings route
to Platform there; they switch back to Gitwork, where both always hold. `/app/platform` itself
still opens from any workspace.

### Tests

`src/components/settings/__tests__/labs-platform.test.tsx`: a platform admin sees the entry and its
link to `/app/platform`; a Super Admin who isn't one, and an account without the flag, see neither;
and `app-shell.tsx` no longer contains `/app/platform`. Proved by breaking the filter (every group
shown): both hiding tests failed.

## §277 — Care's screens are hidden; its connections keep running

Dan (10 Dec 2026): *"remove all care front end right now... i want to really look at the product
but for now it just doesn't serve much purpose... keep the connections it has etc just don't need it
visible"*. (Asked a moment earlier to move it into Labs; this replaced that.)

### One switch

`CARE_UI_VISIBLE` in `src/lib/care-links.ts` is `false`. Every way into Care reads it, so turning
Care back on is that one line:

- **Sidebar, mobile drawer and ⌘K "Go to"**: the Care item is only added to `primaryNav` when the
  switch is on. The scoped-user query that used to hide it (`shouldScopeCareNav`) is gone; the
  module gate already hides it from anyone without `support`.
- **`/app/care/**`**: a new `layout.tsx` redirects to `/app`, the report print view included.
  `/app/support/**` redirects into `/app/care`, so old links land on HQ too.
- **HQ**: the Care card and the "Care waiting" today tile.
- **Portal**: the Care icon on a client card and the Care pill on a client's page.
- **⌘K record search** no longer searches Care conversations; **Needs you** raises no Care items;
  the **member tour** for a new business doesn't offer Care.

### What did not change

Connectors, ingest, the support crons, every `/api/support/**` route, the MCP's Care tools, Care
alerts and their notification settings, the `support` permission and `MODULE_PATHS`. Alerts still
fire; a link in one now lands on HQ. The components under `src/components/care/` are kept, unused,
for when Care comes back.

### Tests

`src/lib/__tests__/care-hidden.test.ts`: the switch is off, `/app/care` redirects, the tour leaves
Care out, every entry point reads the switch, Labs doesn't list it, and the backend is in place.
`global-search.test.ts` now covers both settings of the switch.
The browser smoke suite (`scripts/smoke.mjs`) no longer visits `/app/care`, which now redirects.

## §278 — Portal's Add client, Add lead and onboarding-link dialogs use the house Modal

Dan (10 Dec 2026), with a screenshot of Add client: *"this pop up is not a house one"*.

All three dialogs on the Portal overview (`src/components/clients/client-management.tsx`) were
hand-rolled: their own backdrop and panel, a shouted strip label (NEW CLIENT) above a second
heading saying the same thing, no Escape, no focus trap and no focus restore. Add client also boxed
its Slack options in a filled fieldset with the legend cut into the border, and its channel-name
pill broke mid-word (`#client-leisuretech-` / `internal`).

### What changed

- **Add client, Add lead, New onboarding link** render through `<Modal>` (`src/components/ui/modal.tsx`)
  with a `title`, so they get the standard header and close button, Escape, the focus trap and
  scroll lock. The duplicate headings are gone. Add client and the onboarding link are 560px
  (DESIGN.md's form width); Add lead keeps its fixed-height two-column 3xl panel.
- **Add client's Slack options** are a plain labelled group, not a boxed fieldset. Each channel name
  is a `SlackChannelName` pill: `whitespace-nowrap`, so it moves to the next line whole instead of
  splitting. The footer is the house one: a top border with Cancel and Save client.
- Errors use `--danger-500` rather than `rose-*`; dividers use `--border-2`.
- Behaviour is unchanged: the same fields, validation, Slack provisioning and submit handlers.

### Tests

`src/components/clients/__tests__/portal-dialogs-use-modal.test.ts`: the file has no hand-rolled
`app-dialog-backdrop`, all three titles go through `Modal`, the strip labels are gone, and the
channel pill is `whitespace-nowrap`.

## §279 — Docs: your own, shared with you, or everyone, and cards that scale

Dan, 10 Dec 2026: "these cards are going to need to have a redesign, i think the more we had the
more unwieldy this is going to become, also make it so that only your created documents are here,
or a doc that is set to view all etc or shared with you, and show that here and what the
visibility is". Every document in the workspace showed to everyone with Docs access, and 23 of them
filled three pages of 152px gradient covers.

### The rule

A document has a `visibility` (`DocumentVisibility`): `PRIVATE` (its owner), `SHARED` (its owner and
the people named in `DocumentMember`) or `WORKSPACE` (everyone with Docs). Decisions, Dan's:

- **Admins and Super Admins see every document**, whatever it is set to. The workspace API key
  (null user) sees everything, as before.
- **People it is shared with can edit it.** Changing who sees it, archiving and deleting belong to
  the owner and to admins (`canManageDocumentAccess`, `requireDocumentManager`).
- **Favourites are per person** (`DocumentFavorite`). `Document.isFavorite` is retired: kept, never
  read, so nothing is dropped. No one had starred anything, so nothing needed carrying over.
- **Existing documents became `PRIVATE`** (the column default). The review: Dan owned 11, Harry 4,
  Syed 1, and the bootstrap "Foundry Owner" account (`owner@gitwork.io`, documents made before
  sign-in or by the API key) 7. Nobody who has left owns one. Dan asked for the 7 to be his; that is
  a one-off SQL update on the VPS, not code.

### Where it is enforced

The pure rule is `src/lib/document-access.ts` (`documentVisibleWhere`, `rowVisibleTo`,
`documentAccessFor`, `visibilityLabel`), so the list serializer and the browser can use it. The
query side is `documentForViewerWhere` / `requireDocumentInWorkspace` in
`server/documents-scope.ts`, which every `api/documents/[id]/**` and `api/proposals/[id]/**` route
already ran, so one change covered them: a document you can't see is a **404**, the same as one in
another workspace. Also: the library list and its counts, the Portal client page's documents,
`documents/delete.ts`, bulk actions, favourites, `templates/from-document`, Needs you, the wiki's
link picker and Docs analytics.

- **MCP**: `documentScopeWhere` and `canReachDocument` add the rule to the client scope (§110), so
  `list_documents`, `get_document`, `update_document` and the document tools all honour it.
- **Dispatch**: in a DM it sees what the asker sees. **In a channel it mentions only `WORKSPACE`
  documents** (`dispatchDocumentWhere`): the room reads the answer, whatever each of them can open.
- **Two holes closed on the way**: `/api/proposals/bulk` took ids with no workspace scope, and
  `templates/from-document/[id]` read any document by bare id.

`GET/PUT /api/documents/[id]/access` reads and sets it. Only active, non-guest members can be named.

### The library

- **`doc-card` rebuilt** (DESIGN.md): type and number, a two-line title, client · owner, updated,
  then status and a visibility tag ("Only you", "Only Harry", "Shared with 2", "Everyone"). 156px
  instead of ~200, one height for every card, the whole card the link. No cover, no colour per card.
  Grid up to four columns; pages of 12 / 24 / 48 so a page fills a row.
- **The rail**: All Docs (yours, shared with you, set to everyone; NOT the ones an admin sees only
  as an admin), Mine, Shared with me, **Whole workspace** (admins), Favorites, Archived.
- **"Who can see this…"** in each card's ⋯, the Table's new VISIBLE TO column, the By client rows,
  and a toolbar button in the editor (`DocumentAccessButton`), all the same dialog.

### Schema

Additive: an enum, a column with a default, two tables, indexes, no `@unique` (one row per person
is kept in code). Proved on a scratch Postgres: main's schema, then this one, applied by
`prisma db push` without `--accept-data-loss`.

### Tests

`src/lib/__tests__/document-access.test.ts` runs the in-memory rule and the Prisma `where` over the
same cases. The MCP document tools, `update_document`, `list_documents`, PATCH and duplicate tests
cover a private document being not-found, a shared one being reachable, a shared person refused a
delete, and an admin reaching anything. `document-routes-scoped.test.ts` accepts the new guards by
name.

## §280 — A card's screenshot opens over the whole window

Dan (10 Dec 2026), with a Wedge board card whose phone screenshot showed a few inches tall: *"it
would be great to actually have the image be bigger, outside of the dialogue etc... client is
sharing and it is quite small"*.

The card dialog's image viewer (`Lightbox` in `wiki-board-card-dialog.tsx`) was `absolute` inside
the dialog panel, so the dialog's size capped every image. It is now portalled to `<body>`, `fixed`
over the whole window at `z-[60]` (above the Modal's z-50), with `role="dialog"`. A click on the
dark area around the image closes it, and so does Escape, leaving the card dialog open. ← and →,
Remove and Open original are unchanged.

Test: `wiki-board-card-dialog.test.tsx`: the viewer's parent is `<body>`, it is `fixed`, and a click
on the dark area closes it without closing the card.

## §281 — The design system page: the jump nav stays put, the brand's fonts load, and logos go in from the Logo section

Dan (10 Dec 2026), on Leisure Tech's design system in its wiki: *"I clicked logo, it kicked me back to
the dashboard... also I have SVGs I want IN... I also have a font that isn't being shown.. why? This
need to be right so it can serve the 'Studio' product"*.

### The jump nav sent you to the dashboard

Inside a client's wiki the URL hash is the page (`#design-system`, read by `readSectionFromHash` in
`wiki-workspace.tsx`). The design system's jump nav was plain `<a href="#ds-logo">` links, so any
click set the hash to a section the wiki doesn't know, and it fell back to the dashboard. That was
true of every item in the sub-nav, not just Logo. The links now cancel the default and
`scrollIntoView` the section, leaving the URL alone. The same change applies on the public
`/brand/[token]` page, where it is harmless.

### The brand's font never loaded

The viewer set `font-family: Archivo` and loaded nothing, so the font showed only on a machine that
had it installed; everyone else got the system fallback. `src/lib/design-system/brand-fonts.ts`
(pure, tested) turns the tokens into Google Fonts stylesheet URLs: one per family at the weights the
type scale uses, skipping system fonts and anything that isn't a plain family name. It uses one URL
per family because Google rejects a whole request over one unknown family, and a proprietary font
must not take the real ones with it. `useBrandFonts` / `BrandFontLoader`
(`src/components/clients/design-system/use-brand-fonts.tsx`) add them to the page once, in both the
token viewer and the guidelines deck.

**Width.** Leisure Tech's headings are Archivo at `font-stretch: 122%`, a cut that Google serves only
when asked for the width axis. A type role can now carry `fontStretch` (`TypographyToken`, the zod
schema, the specimen, DESIGN.md's type table). A family with a stretched role gets a second request
for `wdth,wght@…`; a family without that axis just fails that one request.

### Logos

SVG upload already existed in "Manage logos…", but only in the design system's ⋯ menu. The Logo
section now has its own **+ Add logos** button (**Manage logos** once some exist), where the team
edits it (`onManageLogos`, not on public pages). The section shows for the team even before any
logo is added. Logos are stored in the tokens as `logoRules.assets`, which is what Studio reads.

### Tests

`src/lib/design-system/brand-fonts.test.ts` (URLs, weights, the width axis, one request per family,
system and unsafe names skipped) and `src/components/clients/design-system/__tests__/jump-nav-hash.test.ts`.

## §282 — My work: your own to-dos, and HQ's top becomes one header

Developers and the wider team wanted a list of their own for the day that isn't tied to a client.
The Desk's clipboard was too small for fifteen or twenty things, and HQ's panel too cramped. So
there is now a full page for it, **My work** (`/app/my-work`), and HQ's top was rebuilt so you can
get there.

### HQ's header

The date, the greeting, who's off, the strip of mono links and the figure cards were separate rows.
They are now one header, like a wiki page's (`src/components/dashboard/hq-header.tsx`): the date as a
mono line, the greeting as the title, who's off on the right, then HQ's places as small icon cards
(**Dashboard · My work · Money · Analytics · Starters**), then the figures, then one rule. Each card
keeps the permission its link had (`hqPlaces`, tested): Money for Super Admins and
`clients.viewFinancials` where the business has Portal, Analytics and Starters for Super Admins where
the business has them, Dashboard and My work for everyone inside. It is drawn on the admin HQ, the
developer HQ and My work. The no-login demo's developer HQ gets the two everyone has.

### My work

- **Private.** New models `MyWorkItem` and `MyWorkList` (additive), not `Task`. A Task belongs to a
  client and feeds its board, wiki, Timeline, budget, Dispatch and the daily Slack update, so a
  client-less Task would need filtering out of each of those, and one missed filter would put
  someone's personal list on a client's wiki. `src/server/my-work.ts` scopes every query to
  `userId` + `workspaceId`; another person's id reads as a 404. Guests and a Super Admin viewing as
  someone are refused. `src/server/__tests__/my-work-private.test.ts` checks the scoping, and fails
  if any other file in `src/` reads the tables. Both are in the isolation suite's fixtures.
- **Places.** Inbox (no day, no list), Today (today and anything still open from before),
  Upcoming (grouped by day), and your own lists. The rules are pure and tested
  (`src/lib/my-work/views.ts`).
- **Quick add** reads plain text: "Call Harry fri 3pm #Hiring" gives Friday, 15:00, the Hiring list
  (`src/lib/my-work/quick-add.ts`, tested). What you don't say comes from where you are: Today gives
  today, a list gives that list.
- **An item** has a title, notes, a day, a time and a list. Click it to edit. Done items stay under
  "Completed" for 14 days.
- **Client tasks.** Your assigned, open client tasks show in Today and Upcoming with the client's
  name on them and open their real card. They are read, never written, and "Only mine" hides them.
- **Elsewhere.** A My work row in the Desk drawer's Today (quick add and today's items), and in ⌘K
  "My work" and "Add to my work" (whatever you typed becomes the to-do). The demo shell gets neither.
- `/app/my-work` is in `INTERNAL_ONLY_PREFIXES`; it has no module and no sidebar item.

Not yet: Board and Calendar views, repeats, "Make it a task", Dispatch reading your own list, and
folding the Desk clipboard and Slack `/desk` into it. Personal items never go in the daily Slack
update.

### HQ's tabs use the width

Full-width, single-column cards stretched rows across the screen. **Desk**: tasks on the left,
approvals, sign-offs and who's away on the right (`on-your-desk-card.tsx`). **Standups**: the
broadcast card sits beside the roll-up instead of under it. **Clients**: two or three across, by the
card's own width (a container query in `clients-widget.tsx`). Mail & calendar and Workspace are as
they were.

## §283 — My work: Board, Calendar, repeats, and the Desk clipboard folded in

The second half of §282's "not yet".

- **List · Board · Calendar.** A switch at the top of the pane (`?mode=board|calendar`). **Board**
  is the place you're in (Today, a list…) as To do · Doing · Done, your own items only; drag a card
  with `@dnd-kit/core`, or use its arrows, which are always there on a phone and appear on hover or
  keyboard focus with a mouse (`my-work-board.tsx`). **Calendar** is every list's dated items, and
  your client tasks unless "Only mine": Week shows each day's whole list with times (a column a day
  from `lg`, a block a day below it); Month shows three a day and "+n more", which opens that week.
  The month grid scrolls sideways on a phone rather than squeezing seven columns
  (`my-work-calendar.tsx`). The rows come from `calendarRows`, `weekStart` and `monthGrid` in
  `src/lib/my-work/views.ts`, tested. On Board and Calendar an item opens its editor in the house
  Modal; on the list it opens in place, as before.
- **Repeats.** Daily, weekdays, weekly or monthly, only on an item with a day (`MyWorkItem.repeat`,
  additive). Ticking it off adds the next one, on the first step after both its own day and today,
  so a daily to-do left for three days comes back tomorrow, not three times. The repeat moves onto
  the new item; the done one keeps its day. Monthly on the 31st lands on the last day of shorter
  months (`src/lib/my-work/repeat.ts`, tested). "Today" is the owner's day, sent by the browser.
- **Make it a client task.** In the item's editor: pick a client, and it becomes a Task on that
  client's board, assigned to you, with the notes as its description and the day as its due date,
  through the normal `/api/tasks` route and its checks. Then it leaves your list.
- **Dispatch** has `my_todos`: the asker's own list (today and late, coming up, no day, done today),
  read as them through `myWorkForDispatch` in `src/server/my-work.ts`. It refuses in a Slack
  channel, like `my_calendar`, and a "view as" preview is refused by the module itself. It is listed
  under the Foundry source, and appended at the end of `DISPATCH_TOOLS` so the cached prefix holds.
- **The Desk clipboard is gone.** Its 7-day reminders were a second, smaller to-do list. The drawer
  header's clipboard button now opens My work, with today's count on it. Open `DeskReminder` rows
  move into the owner's Inbox the first time they open My work (`carryOverDeskReminders`, keeping
  their source and date), and are deleted in the same transaction. The `/api/desk/reminders`
  routes stay for older iOS builds; anything they add is carried over the same way.
- **Slack `/desk`** now adds to the person's My work, read like quick add ("chase DPA fri" gives
  Friday), with "today" in the recipient's own timezone. "Needs you today" in the drawer lists what
  others sent with `/desk` (My work items with source `SLACK`), and its tick marks the item done; the
  drawer's My work row leaves those out so nothing shows twice.

The privacy test now also checks repeats and the carry-over stay scoped to the owner, and that
`my_todos` refuses a channel and reads only `scope.user`.

## §284 — Back to the Dashboard from Money, the Desk's empty half, and adding on a calendar day

Three things found on the live site after §282 and §283.

- **Money, Analytics and Starters had no way back.** They lost their mono links in §282 and have
  their own page titles, so they didn't draw HQ's header either. Each now opens with HQ's cards on
  their own (`HqPlacesNav` in `hq-header.tsx`): the same places and permissions as HQ, with the page
  you're on marked.
- **A large gap on HQ's Desk tab.** §282 split the card into two columns, but the Overdue and Doing
  lists were still separate grid children, so Overdue went to the right column and Upcoming fell
  under an empty Tasks header on the left. Tasks, Overdue and Doing are now one column
  (`on-your-desk-card.tsx`).
- **Adding a to-do on a calendar day.** The Calendar only had the quick-add box above it. Each day in
  Week now has "+ Add": type, Enter, and it lands on that day, with any time or #list read as quick
  add reads them. In Month, the + beside a day's number opens that week with the box ready.

## §285 — The bell has tabs, and only what's for you counts

The bell had become a list nobody could keep on top of. Most of it was one thing: a client editing
their own Board (renaming a release, moving its dates, hiding a card, adding a page) was sent as
`tasks.client_request`, the same event as a new request, with a phone push and a place on the
badge. A client tidying their plan for an hour was a dozen rows. Delivery watch, staging monitors
and "stable again" sat at the same weight beside them.

- **Three tabs** (`src/lib/notifications/tabs.ts`, tested), in a panel widened to 540px.
  - **For you**: an @mention, a task given to you or commented on, a client's new request or
    feedback, an approval waiting on you, a decision on your leave or expense, a document
    signed, accepted or declined, a production service down or a certificate expired, a feed or
    the platform stopping, the AI budget. The only tab the badge counts.
  - **Clients**: the client's plan changes, a task moving, notes ready, a document viewed, a
    client onboarded, a new member.
  - **Monitoring**: staging monitors, recoveries, renewals coming up, monitors that stopped being
    checked, Delivery watch, Pulse, Provenance, the HR digest.
  Clients and Monitoring rows count as read after two days, so those tabs can't pile up. "Mark
  read" works on the tab you're on. The Desk drawer's Notifications and its unread count are For
  you only.
- **A client's plan changes are their own event**, `wiki.board_activity`: in-app only (no push),
  and one row a person a client a day: "Luke made 7 changes to the plan today", the latest change
  underneath (`src/server/board-activity-notify.ts`). The dispatcher gained `groupWindowMs` and
  `bodyForCount` for it. New requests and new cards stay `tasks.client_request`, in For you.
  Settings → Notifications lists it as "Client plan changes", so it can be switched off.
- **Monitor alerts say whether they're urgent** (`metadata.urgent`): production down or degraded,
  or a certificate or domain expired. Older rows are judged from their title (🔴 and not
  staging).
- `GET /api/notifications?tab=` and `POST /api/notifications/read { all, tab }`;
  `/api/notifications/unread-count` returns `unread` (For you) and `byTab`.

## §286 — HQ's five places share one header, drawn once

§284 gave Money, Analytics and Starters HQ's cards so there was a way back, but each still had its
own title bar and no date or greeting, and every page drew its own copy of the header, so moving
between them redrew the top of the page while it loaded.

- **One layout for the five.** `src/app/(app)/app/(hq)/layout.tsx` is a route group holding
  Dashboard, My work, Money, Analytics and Starters' library. It draws the "Foundry HQ" title bar
  and HQ's header (date, greeting, the cards; who's off on the Dashboard) once, in
  `hq-layout-header.tsx`. Moving between the five keeps it on screen; only what's underneath
  changes. The URLs are unchanged.
- **The pages draw only their content.** The Dashboard's figures now sit just under the header
  rather than inside it. A page that 404s for someone (Money without the permission) still 404s.
  Starters' other pages (a starter, New, Recipes) stay outside the group with their own title.
- **The card outlined follows the URL** (`hqPlaceForPath`). Nothing is drawn for a guest, whose
  /app is GuestOverview with its own header. The no-login demo's developer HQ still draws its own
  header (`DevOverview showHeader`).
- The sidebar keeps Foundry HQ lit on all five. §284's `HqPlacesNav` is gone.

## §287 — Settings: your profile banner, Appearance in pictures, and a calmer People & access

Four Settings pages that read as unfinished.

- **Profile** shows the banner from the top of your own profile (`settings-profile.tsx`), so the
  basics are done in place: change your photo from the camera, edit your public page, and, for
  a password sign-in, your name and password from the ⋯ menu. "Edit your full profile" goes to
  Backstage → Me for the rest. With no Staff record yet, a plain row links there instead.
- **Appearance** draws each choice as a small picture of Foundry in that look. It now holds your
  own mode too (Light, System, Dark, with the switch's sound), the same setting as the switch in
  the profile menu, beside the workspace's seasonal theme (Off, Halloween, Christmas).
- **People & access**: Add people says what it's for in its heading and lays its fields out in
  two columns, with the button on a footer row. Merge accounts is one quiet row whose button opens
  a dialog to choose the two accounts and then confirm, instead of a red box filling the page
  for something used a few times a year.
- **Roles & permissions**: the role columns are wider, each label sits on one line in the house's
  small caps, and Super Admin carries a padlock instead of a second line saying "always all".

## §288 — The knowledge base opens on its diagram, and the Library stops looking risky

Dan, 10 Dec 2026, on Settings → Knowledge base: "marginally smaller, open all the time, and at the
top it is a nice visual, maybe a small animation to show in the ingest… then all the toggles for
sources, could be better designs and live underneath". And on Settings → Library: "not nice
visually and i am scared to upload anything because i think the ui will look bad".

**Knowledge base** (`src/components/settings/knowledge-base-panel.tsx`)

- **The diagram comes first and is always open** — no fold. It is drawn at its own size
  (`maxWidth` 760px) instead of stretching to the page, so it reads smaller, and on a phone it
  scrolls sideways inside its frame rather than shrinking to nothing.
- **A small packet travels along every working line** into Foundry or Dispatch, so you can see what
  flows where. Lines that are off or not set up are dashed and still. The animation is a CSS class,
  `motion-flow-packet` (`globals.css`, `docs/motion.md`), hidden under reduced motion.
- **The legend uses the lines themselves** (Working / Partly connected / Off or not set up, each
  with its count) — it used to show a green dot for lines drawn in blue.
- **Sources are cards underneath**, two to a row: an icon, the name, what it covers, the switch,
  and a footer with its state, when it was last used and its fix link. Details (who it's read as,
  how, last synced, the figures, and Figma's token) open in a dialog. The Settings control table
  in `DESIGN.md` gains a row for this pattern.

**Library** (`src/components/settings/knowledge-library.tsx`)

- **An empty library is inviting**: the drop zone beside "Worth adding" (handbooks, contracts,
  prices, manuals), and who files are read for as two cards that say what each means — "Admins
  only" (the default; never in a Slack channel) or "Everyone". The "same name" choice only shows
  once there are files a name could clash with.
- **With files**: four figures in one frame (Files, Passages, Ready, Needs a look — the last two
  filter), the table with a file-type tile per row, "Read for" as a word and an icon rather than a
  toggle on every row, and each row's rare actions (Preview, Download, Read again, change who it's
  read for, Delete) in one `⋯` menu. A file that needs a look says why under its name.
- **The selection bar** is the brand surface with secondary buttons, not a dark slab.
- **How Dispatch uses them** is three steps: you upload, it's read once into passages, Dispatch
  quotes it by name.
- **Every dialog on both pages is padded.** `Modal` leaves the body to its caller, and these had
  none, so their text ran into the edges.

Tests: `knowledge-base-panel.test.tsx` rewritten for the new order and the cards;
`knowledge-library.test.tsx` is new (empty state, the menu per row, the "Needs a look" filter).
Checked in the browser on `/demo/knowledge` at desktop and 375px, light and dark.

## §289 — Starters for everyone, and a Roles page you can read

**Starters is open to everyone inside the business.** It was Super Admin only, by a role check
in the middleware, so it never appeared on the Roles page and nobody else could reach it.

- Opening, reading, copying and downloading are for everyone inside (`canUseStarters`); a guest
  never. Adding, editing, duplicating, adopting and deleting starters and recipes are the new
  grantable `starters.manage`, shown on the Roles page under its own heading, and always a Super
  Admin (`canEditStarters`). `/app/starters/new` and `/app/starters/recipes` send anyone else back
  to the library. The Curator and the MCP's starter tools stay Super Admin (`canManageStarters`).
- **The download no longer fills in records for a viewer.** Filling a starter from a client,
  document or scan read those records by id with no check that the caller could see them, which
  was safe only while every caller was a Super Admin. Now only an editor's download is filled in;
  everyone else gets the starter as stored. The on-screen editor still fills it, through routes
  that check access.
- The Starters card in HQ's header shows for everyone inside, and the Pulse panels that suggest
  starters show them to everyone who can open Pulse.

**The Roles page, rebuilt.**

- Four cards at the top, one per role: what it's for, and how many of the permissions it has on,
  with a bar.
- A search finds a permission by name, description or product, and opens the groups it's in.
- The table is one bordered table rather than a stack of floating boxes, its role columns stick
  to the top as it scrolls on a desktop, and each product's header says how many permissions it
  holds. A permission that needs its module first shows a dash, with the reason on hover, instead
  of a faded box.
- "Not set here" lists what the roles can't change, so the page is the whole picture: Starters
  and My work for everyone, Handbook editing for Admins, Analytics, the Curator and this page for
  Super Admins, the Platform console for platform admins, and HR, personal details and expenses
  one person at a time.

## §290 — My work, calm: one list first, everything else when you want it

Dan, on the live page: "This doesn't feel super intuitive to use … this whole section is just a
bit shit and naff to use". Then: keep the options and the nice-to-haves, but make it "clean,
minimal and just a joy". He picked, from three sketches, **one calm list** with the extras out of
the way, over a week planner or a tidy-up of what was there.

**What was wrong.** Five rows of controls stood before the first to-do: HQ's header, the rail, a
List · Board · Calendar switch, a "Mine + client tasks / Only mine" switch, then the add box, and
each place had a line explaining its rules. Today showed four things while Board on Today was three
empty columns, because Board left client tasks out. The Calendar ignored the rail, so nothing in it
was picked. An open item was a raw form: the title again in a box, a big empty Notes box, time and
repeat greyed out until there was a day, and Delete, "Make it a client task" and "Done" (which
closed it, not ticked it) as three equal buttons. Rename and Delete list were full buttons above
every list. The add box drew two blue rings, and every textarea in Foundry two resize grips.

**What it is now** (`src/components/my-work/my-work.tsx`).

- **The page is a title and an add box.** No explainer lines. Board and Calendar sit behind a
  small icon switch by the title; Rename list, Delete list and "Show client tasks" are in its ⋯
  menu. "n" anywhere on the page (not while typing) jumps to the add box, and the box says what
  it read as you type ("Fri", "3pm", "# Hiring") before you press Enter. A press anywhere in the box
  puts the cursor in it, and on hover its edge darkens, a shadow comes up and the + turns brand blue
  (and a quarter turn, unless reduced motion is on).
- **Your to-dos first, client work after.** Your own rows, then a **Client work** section with the
  client tasks assigned to you, capped at five with "Show all". They open their real card and are
  never ticked here, as before. The rail counts your own to-dos only.
- **An item opens in place, as chips.** Click a row: the title edits where it is, notes sit under
  it with no box, and below that **Day · Time · Repeat · List** are quiet chips that read "Day",
  "Time"… until set. Day opens Today · Tomorrow · Next week and a calendar; Time and Repeat only
  appear once there's a day; "Make it a client task" and Delete are in the item's ⋯. There's no
  Done button: Enter, Escape or a click anywhere else saves and closes. On Board and Calendar the
  same editor opens in the house Modal.
- **Rows say less, more quietly.** Day, time, repeat and list are one muted line ("3pm · # Hiring"),
  late days in red, and on a phone they go under the title so it keeps the width.
- **Board** shows the client tasks too, read only and dashed, in To do or Doing by their own
  status, so Today's board isn't empty when Today isn't. Empty columns say "Nothing here".
- **Calendar** keeps the rail: in a list it shows that list, otherwise every list's days. Week
  titles wrap to two lines instead of cutting to a word. Every mode uses the full width: the list
  first shipped capped at 880px, which on Dan's wide screen left an empty band to the right of a
  header that runs edge to edge, so the cap came off the next morning.
- Days and times are said one way everywhere: `dayLabel`, `timeLabel` and `nextMonday` in
  `src/lib/my-work/labels.ts`, tested (`labels.test.ts`). "15:00" reads "3pm".

**Two app-wide fixes found on the way.**

- **Two focus rings.** `src/app/layout.tsx` sets a global `:focus-visible` outline in an unlayered
  `<style>`, which beats any Tailwind utility, so `outline-none` on the add box's field did nothing
  and the field drew a ring inside the box's. Fields whose wrapper draws the ring now use
  `!outline-none`. Written into DESIGN.md beside the focus-ring note.
- **Two resize grips.** `.app-textarea` painted a grip as a background image on top of the one the
  browser draws. It's gone, for every textarea.

Nothing on the server changed: same routes, same privacy rules, same `?view=` and `?mode=` links.

Checked in a browser against sample data (a throwaway page, not committed, since `/app/my-work`
needs a login and a database): light and dark at 1440px, and a phone at 375px with no sideways
scroll; opening an item, moving its day, adding with "fri 3pm #Hiring", the ⋯ menus, Board and
Calendar.
## §291 — My work never goes to an AI: Dispatch stops reading it

Dan, 10 Dec 2026, turning down a Claude-powered quick add for My work: "I don't want private
things coming to us or Claude." My work is private to its owner by design (§282), and he wants
that to hold for AI too, not only for other people.

One thing already broke it. §283 gave Dispatch a `my_todos` tool: ask "what's on my list today?"
in the app or a DM and it read your own to-dos (titles, days, lists) and sent them to Claude to
phrase the answer. It never read anyone else's and refused in a channel, but the text still left
for a model.

- **`my_todos` is gone** from Dispatch's tools and from the knowledge-base page's Foundry source,
  and `myWorkForDispatch` is gone from `src/server/my-work.ts`. Dispatch's `my_work` tool (client
  tasks assigned to you) now says it can't see private to-dos, so it doesn't offer to.
- **A test keeps it that way.** `my-work-private.test.ts` fails if Dispatch's tools mention My
  work, if the server module grows a "ForDispatch" export, or if anything other than My work's own
  API routes and Slack `/desk` imports `src/server/my-work.ts`. `/desk` only adds an item, through
  the rule-based parser in `src/lib/my-work/quick-add.ts`; nothing in it calls a model.

No AI features will be built on My work. Matching a to-do's text to a client name, with no model,
is still fair game.
## §292 — Studio Canvas: templates saved in Foundry, a Logo tool, Figma-style guides, a tidier rail

Harry, 12 Dec 2026: Canvas templates lived in the browser (localStorage), so clearing it or
changing computer lost them.

- **Templates are rows now.** `StudioTemplate` (additive: no drops, no `@unique`), filed under a
  client or under the workspace's own brand (`clientId` null), shared with everyone in the
  workspace who has the `studio` permission. `src/server/studio-templates.ts` holds the rules:
  `canUseStudio`, workspace-scoped (another workspace's id is a 404), `assertClientAccess` for a
  client's templates, and the canvas checked for shape and capped at 8MB because uploaded images
  ride inside as data URIs. Routes: `GET/POST /api/studio/templates?client=`, `PATCH/DELETE
  /api/studio/templates/[id]`. Tests: `src/server/__tests__/studio-templates.test.ts`.
- **Browser templates move up by themselves.** The first time a client's gallery opens, each
  template still in that browser is posted, oldest first with its original date, and removed
  locally only once Foundry has it. A failed one stays and is tried next time.
- **Clicking the grey area around the artboard deselects**, as it does in Figma.
- **A Logo tool on the left rail.** One click adds the brand's logo; a brand with several opens a
  menu of them. Each press adds another, offset a little, so several versions can sit on one canvas.
- **Snapping works like Figma.** A dragged layer's left, centre and right (top, middle, bottom)
  snap to the artboard's edges and centre and to every other layer's; each matching line shows in
  red while dragging. Guides sit outside the export node, so no download carries them. Shift still
  turns snapping off. `snapMove` in `canvas/geometry.ts`, tested.
- **The right rail is two tabs**, Design and Layers, instead of one long scroll, and Design is in
  blocks: the layer's name and actions, its own settings, Align to canvas, Position & size, Layer
  (rotation, opacity, to front/back).
- `/demo/studio` keeps templates in memory, so saving works in the demo too.
## §293 — Studio Canvas: several layers at once, copy and paste, zoom, safe areas

The first of the Studio pass Harry asked for on 12 Dec 2026 ("make this a nice editor").

- **Several layers at once.** Shift-click (on the canvas or in the Layers list) adds or removes a
  layer; a drag from empty space, or from the grey around the artboard, draws a marquee that
  catches every unlocked layer it touches. ⌘A selects all. The selection drags as one box, and that
  box is what snaps. The inspector shows a Selection panel: align to each other or to the canvas,
  space evenly across or down (three or more), and lock, duplicate or delete them together.
- **Copy, cut and paste** (⌘C, ⌘X, ⌘V), between designs and tabs. The copy is kept in the browser's
  storage, not the system clipboard; one too big for storage still pastes within the page. Repeated
  pastes step down and right. Duplicate, delete and the arrow keys work on the whole selection.
- **Zoom and pan.** ⌘= / ⌘− / ⌘0, ⌘-scroll or a pinch, and the − / Fit / + control in the corner;
  zooming keeps the middle of the view in place. Scroll pans, and Space-drag pans like Figma.
- **Safe areas.** A toggle beside the zoom shades what to keep clear: a story's top 250px and
  bottom 340px (the app's own controls), a 5% margin on every other size. Like the snap guides,
  it is drawn outside the export node, so no download carries it.

The maths (union box, marquee hits counting rotation, align, distribute, clipboard parsing, safe
areas) is pure in `canvas/selection.ts`, tested in `selection.test.ts`.
## §294 — Studio Canvas: one design in every size, and pictures you can crop and adjust

- **Changing the size re-lays the design.** The Size menu used to keep every layer where it was,
  so a portrait design switched to a story left a gap and one switched to a banner fell off the
  edge. `adaptDoc` in `canvas/resize.ts` now places each layer per axis: a layer spanning the
  artboard stretches to the new one, a layer near an edge keeps to it (its margin scaled), and the
  rest keep their relative centre. Sizes, type, corners and strokes scale by the smaller of the two
  ratios, so nothing new overlaps or spills; a very different shape (portrait to banner) fits but
  comes out small, and is a starting point to adjust. One undo puts it back. A saved template
  dropped onto a different size is re-laid the same way.
- **Download → All sizes (.zip).** Every size at once, each re-laid by the same rule, drawn
  off-screen at true size (`ArtboardView`) and zipped with the existing exporter, named
  `<title>__<w>x<h>__<scale>x`. Fonts and pictures are waited for before each is rasterised.
- **Pictures: crop and adjust.** Frame or circle; zoom in up to 400% about a focus point you
  move left–right and top–bottom; brightness, contrast, colour (with a black and white switch);
  and a colour wash from the brand's colours or any other. The fields are optional, so designs
  saved before load unchanged (`imageLook` fills the defaults). Checked in a browser: a filter
  survives export (brightness 0 exports black).

Tested in `resize.test.ts`.
## §295 — Studio Canvas: carousels

- **Slides.** A strip under the canvas holds the design's slides: click one to open it, + adds a
  blank slide (same background) after the open one, and each thumbnail's ⋯ duplicates, moves or
  deletes it. Thumbnails are the real design drawn small, so they match the export.
- **One size for the whole carousel.** Changing the size re-lays every slide (§294), and a brand
  switch re-skins every slide. Adding, duplicating, moving and deleting slides are undoable like
  any other edit: history now holds the whole deck.
- **Download → All slides (.zip)**, numbered in order (`<title>__01__1080x1350__2x.png`). "This
  slide" and "All sizes" act on the open slide.
- Saved in the browser as `{ slides, index }`; a design saved before carousels (`{ doc }`) loads
  as one slide (`readPersistedDeck`, tested in `deck.test.ts`). Templates save and load one slide.

A background that runs across slides (a panorama) is not done; each slide has its own.

## §296 — Studio: App Screenshots and App Icons designs saved in Foundry

- **Saved** in the App Screenshots and App Icons headers opens a list of designs saved in
  Foundry for the selected client (or Gitwork): save what's open under a name, open one to carry
  on, double-click to rename, delete. Shared with everyone who uses Studio, like Canvas templates.
- **One store.** `StudioTemplate` gains `kind` (`canvas` · `screenshots` · `icons`, default
  `canvas`, plus an index): additive only, so existing rows are Canvas templates and the deploy's
  `db push` applies it. `GET/POST /api/studio/templates` take `kind`; an unknown kind is a 400.
  Non-canvas designs are checked for being an object and for the 8MB limit, nothing more.
- **Opening an older design still works:** each mode's localStorage loader became an exported
  normaliser (`normalizeScreenshotState`, `normalizeIconState`) that merges what was saved over
  today's defaults, and an opened design goes through the same one.

## §297 — Studio App Icons: home screen, small sizes, safe zone, compare, and four more platforms

- **The preview has four views.** *Shapes* (as before, plus a **Show Android safe zone** toggle
  that draws the 66dp circle, 66/72 of the visible icon, and warns when the artwork is wider);
  *Home screen*, the icon top-left among placeholder apps on a light and a dark wallpaper with the
  **App name** under it; *Small sizes*, at the real 16–60px it is seen at; *Compare*, up to three
  pinned versions beside the current one, each with **Use this**. Pins stay in memory only (each
  carries its artwork; a few would fill the browser's storage); Saved (§296) keeps one for good.
- **Web, macOS and watchOS** join iOS and Android as platforms (off by default):
  - Web: `favicon.ico` (16/32/48, PNG-in-ICO), favicon PNGs, `apple-touch-icon.png`, 192/512,
    a maskable 512 with the art inside the middle 80%, and `site.webmanifest` named after the app.
    The `<head>` lines are in the README.
  - macOS: the full `AppIcon.appiconset`, the art on Apple's 824/1024 rounded tile with
    transparent corners (macOS doesn't mask icons). No drop shadow.
  - watchOS: the single-size 1024, square and full-bleed (the watch crops it to a circle).
- The formats are pure and tested (`icons/icon-formats.ts`): the ICO writer, both Contents.json
  files and the manifest.

## §298 — Studio App Screenshots: edit on the preview, a panorama background, store checks

- **Edit on the preview.** Drag a headline to move it; click one to open its card in the rail;
  double-click to edit the words in place (Enter or clicking away keeps them, Shift+Enter breaks
  the line, Esc undoes). The pointer is captured only once a drag starts, so a double-click still
  lands on the text. "Upload screenshot" became a small pill so it no longer covers the card.
- **Run it across all scenes (panorama)**, under Background: the background is drawn as wide as
  every scene side by side and each scene shows its slice, so a gradient flows from one
  screenshot to the next in the store. A scene with its own background stands alone.
- **Store checks.** A header button reads *Store-ready* or *N to check* and opens the list.
  Fix: over a store's maximum, Google Play with fewer than 2 phone screenshots. Check: Play
  without a feature graphic, a scene missing its screenshot, a headline over 60 characters,
  text under 44px, text off the edge (estimated from the words, not the box), contrast under
  3:1 against the worst background stop. Pure and tested in `screenshots/checks.ts`.

## §299 — Studio App Screenshots: headlines in every store language

- **Languages**, above Scenes: add store languages (App Store Connect locale codes; Play takes
  the same), then click one to show and edit its headlines, on the preview or in the rail. Only
  the words are per language (`TextLayer.i18n[code]`); layout, colours and sizes are shared. A
  headline not yet translated shows the default copy, and the store checks list it per language.
- **All languages** downloads one zip with a folder per language (`default/`, `de-DE/`, …). Each
  language is shown in turn and rasterized, then the language that was showing comes back.
  File names keep the default headline's slug so the same shot matches across folders.
- Right-to-left languages are not offered yet: the text layer doesn't set a direction.
- Pure and tested: `screenshots/i18n.ts` (`textOf`, `localize`, `localizePatch`,
  `missingTranslations`). `export.ts` gains `rasterizeAll` + `downloadZip` so passes share a zip.

## §300 — Studio Canvas: brand checks, and templates that pass them at every size

- **Brand checks** in the Canvas top bar read *On brand* or *N to check*, across every slide.
  Clicking a finding opens its slide and selects the layer. They are checks, never blocks:
  text hard to read on what's behind it (the topmost solid shape under it or the background,
  4.5:1, or 3:1 from 36px; a picture behind can't be judged so isn't), a font that isn't the
  brand's, a colour outside the palette (text, shape fill and stroke, background; a little
  tolerance), text off the canvas or in the size's safe area. Pure and tested
  (`canvas/brand-checks.ts`).
- **The templates now pass their own brand's checks at every size**, which they didn't:
  - Story: drawn in the band between the safe areas (app controls top and bottom), with
    anything edge to edge stretched back to full height. Text had sat under the reply bar.
  - Landscape (Wide, the LinkedIn banner): drawn in a square column the canvas's height (left
    for Wide, right for the banner, clear of the profile photo). The templates size type by the
    width and space it by the height, so Wide crowded and the banner ran off the canvas.
  - Call to action: the button label is the first brand colour that reads on the button
    (Gitwork: navy on blue, 4.9:1; white was 3.7:1). Title: a small eyebrow uses the accent only
    where it reads on the ground. Feature: the body follows the headline instead of a fixed
    share of the height, so the two can't overlap.
  - Switching brand now also maps the old brand's ground colour to the new one's.
- `canvas/build.ts` holds `buildDoc` (out of `model.ts`, to keep `resize.ts` and `selection.ts`
  out of a cycle). `build.test.ts` builds every template at every size for two brands and
  requires no findings, no overlapping text and nothing off the canvas.

## §301 — Studio: clearer rail tabs, tighter icon previews, a sectioned icon rail, and a spotlight

- **Rail tabs** (`RailTabs` in `studio-ui.tsx`): equal-width tabs, the active one in full ink with a brand bar under it and a filled count; the inactive one sits on a very soft grey (`--surface-1`). Canvas's Design/Layers tabs use it; the old pill was hard to tell apart.
- **App Icons previews** lose the checkerboard tile round each shape, and sit closer together (104px, 16px gaps). The checkerboard stays only on the upload thumbnail, where transparency matters.
- **App Icons rail** is three tabs (Artwork · Background · Export) instead of one long scroll; Background edits Light or Dark mode, one at a time.
- **Spotlight** (`Fill.spotlight`, `spotlightCss` in `screenshots/config.ts`): a soft white glow over any fill, placed by dragging a dot on a small preview (arrow keys move it), with a strength slider. It's on the shared `BackgroundEditor`, so Canvas, App Screenshots and App Icons all get it, and it exports because it's part of the fill's CSS. Changing swatch or gradient type keeps it. The store contrast check ignores it (`fillCss`), since its see-through white would otherwise read as a white background.

## §302 — Draft with Dispatch on a task, and a task drawer you can read

**Draft with Dispatch.** Developers wanted Dispatch to write a task's description or acceptance
criteria in one click, from what's already known about the client, without getting in the way.

- A small "✦ Draft with Dispatch" (or "Improve with Dispatch" when the field has text) beside
  Description and Acceptance criteria, in the task drawer and in the task form. It shows only for
  people who have the Dispatch assistant (`useDispatchAvailable`). Nothing runs until it's pressed.
- `POST /api/dispatch/draft` (`src/server/dispatch/assistant/draft.ts`). The model starts from a
  compact pack gathered without AI: the task, its parent, the product card it delivers (with the
  card's own description and criteria), the card's other dev tasks, subtasks, the last notes, the
  block ask and the Scribe source, plus which repositories and Drive folder the client has. It may
  then make one or two lookups with **read-only** Dispatch tools only (`DRAFT_TOOL_NAMES`: project
  search, task, wiki, meeting, document, the client's guide and Drive, repo files and code). No
  `propose_*`, no Slack, no switching client, nothing admin-wide. Runs as the person, through
  `openScope`, with access re-checked on every tool call, like the panel.
- **Token friendly:** Claude Haiku 5.5 (`DISPATCH_MODELS.everyday`), thinking off, effort low, 900
  output tokens, at most three calls (the last may not look anything up). The system prompt and
  the tool subset are fixed, with a cache breakpoint, so a second draft within five minutes reads
  them from the cache. A draft costs a fraction of a cent; logged under `DISPATCH`, operation
  `draft`. 40 drafts per person per hour.
- **Only when it can help.** `GET /api/dispatch/draft?taskId=` (`draftReadiness`, no AI, cached
  five minutes) says whether Dispatch has anything besides the title: the card it delivers, related
  dev tasks, the parent, subtasks, notes, the call, the client's reply, the client's code or Drive.
  With none of those, and the other field not written either, no button renders at all. It also
  hides once a field is properly written (`WELL_WRITTEN_CHARS`, 240). The tooltip says what it
  would draft from. Pinned by `components/dispatch/__tests__/draft-button.test.tsx`.
- **One Dispatch icon.** `src/components/dispatch/dispatch-icon.tsx` (`DispatchIcon`,
  `DispatchMark`) is drawn by the panel, "Ask Dispatch" and the draft button, so Dispatch's look
  is swapped in one place. Foundry's other AI features keep their own icons.
- **Not in the way:** nothing is saved without a second click. The drawer shows the draft as a
  preview with Save to task / Try again / Discard and the sources it used; the form's "Put it in"
  fills the box, saved with the form. When there's nothing real to go on the model answers
  `NOT_ENOUGH:` and the person sees one quiet, dismissable line saying what would help, never a
  padded guess or a red error. Facts it couldn't find go under "Open questions".
- Pure and tested: `src/lib/dispatch/draft.ts` (prompt, context pack, reply parsing),
  `assistant/__tests__/draft.test.ts` (tool subset is read-only and in a fixed order, the prompt
  carries nothing per task, Haiku with thinking off).

**The task drawer, reorganised** (`task-detail-drawer.tsx`). The cream ten-row meta table took the
first screen, so the description was below the fold.

- Header: client, ref, title, and status as one menu (Headless UI `Listbox`) instead of six chips
  over two lines, with the subtask count beside it. A copy icon puts the task on the clipboard as
  Markdown (title, ref, description, criteria, blocked ask, subtasks as a checklist), for a PR or
  an AI coding tool.
- Properties: a compact two/three-column grid of small mono labels over values. Who, Priority and
  Due always; Release, Category, Label, Estimate and the card only when set. Unset optional fields
  fold into one line ("No category, release or label yet · Set"). Created by and Updated moved to
  a quiet line at the foot.
- Flag for follow-up and Mark blocked are one row of small outlined buttons; each opens into its
  full-width panel when used.
- Description and acceptance criteria come straight after, each with an empty state that opens the
  editor, and the Dispatch draft. Then dev tasks (on a card), subtasks, client feedback,
  attachments and notes.

## §303 — Dispatch's library takes links: sources of truth, tied to a client, with a weight

Dan, after §302: "I want the dispatch engine to allow me to add resources, not only files, but
URLs, sources of truth I want it to reference. This will help the devs." Then, with Afterdesk's
Hitch v2 designs (Figma, "Depot · Tuning"): "see what we can bring into Foundry".

- **Add a link** (Settings → Dispatch → Library, Super Admins, beside Upload files). The page is
  fetched straight away and read like an upload, so the dialog says at once whether it worked;
  then `/api/cron/library-refresh` (daily, `deploy/crontab`) fetches every link whose copy is over
  a week old. `LibraryFile` gains `sourceUrl`, `fetchedAt`, `clientId`, `priority` (all additive;
  the same address again refreshes the one entry). "Read again" on a link means "Fetch again"; its
  menu opens the page instead of downloading it.
- **Safe to fetch.** `src/server/dispatch/library-web.ts` goes through Pulse's SSRF guard
  (`fetchScannableUrl`): http(s) only, private and metadata addresses refused before any request,
  every redirect hop re-checked and the connection pinned. No cookies or keys are sent; 5 MB and
  20 seconds at most; 401/403/404 and other refusals come back as a sentence the person can act
  on. A non-HTML link is checked by its own bytes (`detectKind`), exactly as an upload is.
- **Readable pages.** `htmlToText` (`src/lib/dispatch/web-page.ts`, pure): scripts, styles, forms
  and the site's navigation dropped, `<main>`/`<article>` preferred, headings kept as `#`, lists as
  `-`, each table row as one `| a | b |` line. A page with almost no text without JavaScript is
  kept and marked "needs a look", saying so. A weekly fetch that only changed the HTML (nonces,
  timestamps) isn't a new version: links compare their readable text.
- **A source can be one client's** (any library entry, from the link dialog or the preview). Dispatch
  reads it only for someone who can open that client (the same `assertClientInScope` check as every
  client tool), never in another client's channel, and ranks it first in that client's chats.
  Draft with Dispatch (§302) may now use `library_search`/`library_read`, and "its sources of
  truth" counts as something to draft from, so the button shows for a task whose client has one.
- **A weight, from Afterdesk's Source priority.** Pin (searched first, the authority), Normal,
  Lower (only when nothing better matches), Exclude (kept, never read). In each row's ⋯ menu, as a
  tag beside the title when it isn't Normal, and as a segmented control in the preview. Kept out of
  the row itself: §288 settled on one ⋯ menu per row, and its test holds that.
- Tested: `server/dispatch/__tests__/library-links.test.ts` (page text, response kinds, the guarded
  fetch and its refusals, weights), the Library page test (a link row), and the existing library
  tool tests now pass the reader. Checked by hand against a local database: a GitHub page and a
  raw README added and read, `localhost`, `169.254.169.254` and a 404 refused with reasons, a
  re-fetch of an unchanged page kept its version, a client from another workspace refused.

- **`effect` pinned to 3.22.6** (`overrides`, under `@prisma/config`). A high-severity ReDoS
  advisory (GHSA-7589-6fvf-x4pw, effect ≤ 3.22.0) landed while this was being built and failed
  `audit:dependencies` on `main` as well; npm's own fix was a breaking Prisma downgrade. The patch
  release in the same 3.x line is a drop-in: `prisma generate` and `db push` were run with it.

Not brought in from Afterdesk yet, and why: the Answer audit (needs Dispatch answers to be rated
first, which they aren't), Vocabulary, Answer rules, Approved answers and Test questions with a
Publish step. Each is worth doing; together they are their own piece of work (a "Tune Dispatch"
tab) and are written up in the PR for Dan to choose from.

## §304 — Tune Dispatch: answers are rated, and Super Admins fix what went wrong at the source

Dan, after §303: "merge it, then start the Tune Dispatch tab". The first slice of Afterdesk's
"Depot · Tuning" (Review → Fix the cause): rating, and the Answer audit.

- **Thumbs up / down under every answer** in the panel (after Copy and Simpler, once the chat is
  saved). A thumbs down opens a short "What was wrong? (optional)" box that says, before anything
  is sent, who sees it: "Your question and this answer go to your Super Admins … The rest of the
  chat stays private." The tooltip on thumbs up says the same. Rating the same answer again
  replaces the rating (one per person per answer, enforced in code: no new `@unique`, §87).
- **Chats stay private.** `POST /api/dispatch/ratings` reads the caller's OWN chat
  (`getOwnConversation`), splits it into turns (`chatTurns`, `src/lib/dispatch/tuning.ts`, pure),
  and copies onto `DispatchAnswerRating` that one question and answer (clipped to 8,000
  characters), the tools it ran and the library entries it read. The audit reads ratings only,
  never chats. A test checks a private follow-up in the same chat is not copied.
- **The right answer, even when the count drifts.** The panel counts questions on screen, which
  can run ahead of what was stored (a question refused before it was saved still shows). It sends
  the opening of the answer too, and `matchTurn` picks the matching turn nearest the one counted,
  ignoring whitespace (streamed text has no paragraph break where stored turns are joined).
- **Settings → Dispatch → Tuning** (Super Admins; a tab on the Dispatch row, so the rail stays at
  its 15-row cap). Four figures for the last 90 days (rated, helpful %, needs review, resolved),
  filters (Needs review · Thumbs down · Thumbs up · Resolved) and the list. Opening one shows the
  question, the answer, the rater's comment, what Dispatch did (each tool's own status line) and
  the library sources it read, **each with its weight control right there** (Pin · Normal · Lower ·
  Exclude, the §303 PATCH), then "Why it went wrong" (Outdated source · Wrong source · Missing
  from Dispatch · Misread the question · Something else) with what to do about that cause, a note,
  and Resolve / Reopen. Reviews are audited (`dispatch.rating_review`).
- **Kept a year.** A rating is a copy its rater chose to share, so it outlives the 90-day chat
  purge: `purge.ts` deletes ratings after 365 days (`RATING_RETENTION_DAYS`).
- **Fixed on the way:** `chatTimeline` showed the "That was your last lookup" nudge, which rides
  on a tool-results row, as if the person had asked it. It now uses the same `isQuestionRow` as
  the ratings, so the panel's questions and the stored turns line up.
- Tested: `lib/dispatch/__tests__/tuning.test.ts` (turns, the nudge, `matchTurn`, the summary,
  and that the timeline counts the same questions), `server/dispatch/__tests__/tuning.test.ts`
  (own chat only, one turn copied, a re-rating replaces and reopens), the purge test (a year) and
  the settings rail test (the new tab).

Not in this slice, from the same designs: Slack ratings (a reaction on Dispatch's reply), the
"low confidence" and "no answer" queues (need a signal from the loop), Vocabulary, Answer rules,
Approved answers, and Test questions with a Publish step.

## §305 — Tune Dispatch: rating from Slack, two queues, Vocabulary, Answer rules, Approved answers and Test questions behind a Publish

Dan, after §304: "build these next: … rating from Slack, queues for low-confidence or unanswered
questions, Vocabulary, Answer rules, Approved answers, and Test questions with a Publish step."
And, on the Library: "can we make sure we can group these things too… and do multi upload for
URLs… also the modal needs to close after I have added a link".

- **Rating from Slack.** Dispatch's reply in Slack ends with "👍 Helpful" and "👎 Not helpful"
  (`DISPATCH_SLACK_ACTIONS.RATE_UP/RATE_DOWN`, value `<conversationId>:<turn>`). Buttons, not
  reactions, so the Slack app's configuration doesn't change: they go through the existing
  interactions endpoint. Each asks first, with the same share notice the panel shows (a test
  checks they match). Only the asker can rate (`rateAnswer` reads their own chat; anyone else gets
  an ephemeral "Only the person who asked…"), and the buttons are replaced by what happened.
- **Two queues: No answer and Low confidence.** `answerSignal` (`src/lib/dispatch/tuning.ts`,
  pure) reads an answer: "couldn't find / don't have" in its opening is *no answer*; two or more
  hedges is *low confidence*; one hedge is just how people talk. The panel shows a line under such
  an answer ("Dispatch couldn't answer this. Send to Super Admins" / "…wasn't sure… Flag for
  review"), which opens the same thumbs-down form with its share notice. **Nothing is sent
  automatically**: chats stay private, so a gap reaches the audit only when the person sends it.
  The rating stores the signal (`DispatchAnswerRating.signal`), and the audit has two new filters
  with open counts.
- **Vocabulary, Answer rules, Approved answers** (new tabs on Settings → Dispatch → Tuning,
  `tuning-editors.tsx`). Edited as a **draft** (`DispatchTuningVersion`, status `draft`); live
  Dispatch reads only the latest **published** version (`liveTuning`). Vocabulary (term, meaning,
  other names) and the rules (five switches: name the source, never guess, flag information older
  than N days, answer first, British English; plus up to 20 of your own) go to Dispatch as a
  **second, separately cached system block** (`tuningPromptBlock`), so the shared prompt's cache
  is untouched. An approved answer is matched to a question by shared words, with vocabulary folded
  in (`matchApproved`, 0.6 overlap, at most two, client-filtered) and added beside the question as
  `<approved_answers>`; `isAddedBlock` keeps it (and the Slack context) out of what the panel and
  the ratings treat as the person's words. A rated answer opens straight into "Add to approved
  answers" or "Add to test questions".
- **Test questions and Publish.** A test is a question, the client it's asked in, what a right
  answer must say and must not say (case and markdown ignored, `checkTestAnswer`). Run one or all,
  on the draft: each really asks Dispatch (`runTurn` with the draft's tuning; it counts against the
  AI budget like any question), then deletes the chat it made, in `finally`. The **publish bar**
  over every tab says how many changes the draft has, and how many tests pass on it (a run only
  counts if it came after the draft last changed). Publish takes an optional note; History puts an
  earlier version back in the draft. Publishing an unchanged draft is refused (409). Audited:
  `dispatch.tuning_publish`, `dispatch.tuning_restore`.
- **Library: groups, several links, and the dialog closes.** Any entry can go in a named group
  (`LibraryFile.group`); the table shows each group under its own heading, folded or open, with a
  group filter, "Add to a group" on the row's ⋯ menu and in the bulk bar. "Add links" takes one
  link per line (up to 20), read one after another with a line each; when every one went in, the
  dialog closes and says so, and any that failed stay, with why. Dispatch's library list shows the
  group.
- **Fixed before merge, from a second review:** a test run passes `dryRun` to `runTurn`, so it
  neither reads nor writes the runner's memories (`remember`/`forget` are left out and refused);
  Slack's buttons carry the turn counted when the question was stored (`wantTurn`), so a second
  message in the thread can't move them onto another answer, and a failed Slack rating says why;
  the editors apply each edit to the latest draft and save one at a time, so quick edits don't
  undo each other; editing a test clears its last run; re-adding a link with no group keeps its
  group; an approved answer can't close the block it's quoted in.
- Schema, additive only: `DispatchAnswerRating.signal`, `LibraryFile.group`, and the
  `DispatchTuningVersion` and `DispatchTestQuestion` tables. Every function is scoped by
  workspace; the isolation fixtures seed both new tables per business (0 leaks).
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` (limits, the prompt block, matching,
  changes, the test check, `answerSignal`, `isAddedBlock`, `splitLinks`, the share notice),
  `server/dispatch/__tests__/tuning-config.test.ts` (publish refuses no change; a test run uses the
  draft and deletes its chat even when Dispatch fails), and the Slack rating blocks in
  `slack-format.test.ts`.

## §306 — Dispatch reviews reach Super Admins in Needs you, and Slack in numbers

After §305 the Answer audit filled up with thumbs-down ratings and answers Dispatch couldn't give,
but nothing told a Super Admin they were waiting: Tuning is four clicks deep in Settings.

- **A "Dispatch" source in HQ's Needs you inbox** (`dispatchItems`, `src/lib/needs-you.ts`,
  pure). One item, not one per rating: "3 Dispatch answers to review", with how many Dispatch
  couldn't answer or wasn't sure of, dated from the oldest, linking to Settings → Dispatch →
  Tuning. Its fingerprint is the count, so a snoozed or dismissed item comes back when another
  rating arrives (the §151 rule).
- **Super Admins only**, like the Tuning page; it reads open thumbs-down ratings of the last 90
  days in the person's own business, at most 200.
- **In Slack this week** (Settings → Dispatch → Assistant): asked, answered, couldn't answer,
  the typical reply time, and how many were turned away by the per-channel limit, over the last
  7 days (`slackHealth`, `src/lib/dispatch/slack-health.ts`, pure). Status and timing only: the
  `DispatchExchange` rows' question and answer are never read for it, because chats stay private.
- **docs/dispatch.md's "Deliberate limits" rewritten**: it still said Dispatch doesn't read Slack,
  doesn't act and has no Settings UI. The older responder's four JSON options keep no UI on
  purpose: they only apply when the assistant is off.
- Tested in `src/lib/__tests__/needs-you.test.ts` and `src/lib/dispatch/__tests__/slack-health.test.ts`.

## §307 — Tune Dispatch shows which approved answers get used

An approved answer was a guess until now: you couldn't tell whether a question ever matched it.
The Approved answers tab now says, under each one, "Used 3 times in 90 days · last 2d ago",
"Not used in the last 90 days", or "Not live yet: publish to use it" when it is only in the draft.
An answer nobody asks for can be taken out; one that is used a lot is worth keeping right.

- `runTurn` writes a `DispatchApprovedUse` row (workspace, approved answer id) for each matched
  answer it hands Dispatch. Test runs (`dryRun`) never count: they ask with the draft, not what
  people asked. The write is fire-and-forget and logs on failure; it never holds up an answer.
- `tuningState` adds `approvedUse` (a `groupBy` over the last 90 days, the caller's workspace
  only) and `liveApprovedIds` (the ids in the published version). The purge deletes rows older
  than 90 days, alongside the source-use rows.
- Schema, additive only: the `DispatchApprovedUse` table, indexed by workspace, answer and time.
  No unique constraint. The isolation fixtures seed one row per business, keyed by a marker, so
  a leak through the tuning reply would show.
- Tested: `server/dispatch/__tests__/tuning-config.test.ts` (counts scoped to the business,
  nothing live before the first publish), `lib/dispatch/__tests__/tuning-config.test.ts` (the
  line's wording).

## §308 — Tune Dispatch, reviewed: phrases match, counts agree, publishes queue

A review of §305–§307 found six bugs and one smaller one. No route was ungated and no query
crossed businesses; these were wrong answers and wrong numbers.

- **Phrase aliases never matched.** The vocabulary only folded single-word aliases, so
  "statement of work" never counted as "SOW", which the dialog's own example promises. Terms and
  aliases are now matched as runs of words, longest first. A term that is all stopwords ("IT") is
  skipped rather than folding everything onto nothing.
- **A one-word question matched everything.** "Acme?" scored 1.0 against every approved answer
  mentioning Acme, and each counted as a use (§307). With two or more words on either side, a
  match now needs at least two in common.
- **The audit listed what it didn't count.** Counts covered 90 days and open ratings, but the
  Needs review list had no window and the No answer / Low confidence queues showed resolved ones.
  All lists now use the 90-day window, and the queues are open only, like their badges.
- **A snoozed Needs you item could stay hidden.** Its fingerprint was the count, so one resolved
  plus one new kept it snoozed. It is now the count plus the newest rating's time.
- **A test could count for a draft it never saw.** `lastRunAt` was stamped when the run ended (up
  to two minutes later), so a draft saved mid-run looked tested. It is now when the config was
  read.
- **Two publishes at once both became v4.** Publishing now takes a per-business
  `pg_advisory_xact_lock` in a transaction and reads the latest version and the draft inside it.
  No unique constraint, which the deploy's `db push` would refuse (CLAUDE.md §2).
- **Slack health counted undelivered answers.** An `answered` exchange whose post or DM failed
  (`error: "slack:…"`) now counts as one it couldn't give.
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` (phrase alias, stopword term, one-word
  question), `server/dispatch/__tests__/tuning-config.test.ts` (the lock is taken before the
  write), `lib/__tests__/needs-you.test.ts` (same count, new rating), `slack-health.test.ts`.

## §309 — The Settings rail stays put

Changing section in Settings moved the left rail. Measured across all 18 sections in a browser,
it sat 24px lower on every page tall enough to scroll than on short ones (Account, Onboarding,
Appearance, API, Audit log), so it jumped up and down as you moved between them.

- The cause was `sticky top-6` on the rail inside `<main>`, which is the scroll container and
  already has its own top padding. On a page that can scroll, the sticky offset pushed the rail
  24px down before any scrolling; on a page that can't, sticky did nothing. It is now `top-0`:
  the rail sits in one place on every section and still stays in view as the page scrolls.
- `<main>` keeps the scrollbar's room whether or not the page scrolls (`scrollbar-gutter:
  stable`). Where scrollbars always show (a Mac with a mouse, Windows), content no longer moves
  sideways between short and long pages, in Settings or anywhere else using the default shell.
- Checked in Chromium with classic scrollbars at 1440px: the rail is at x 312, y 108 on all 18
  sections, before and after scrolling 400px.

## §310 — Tune Dispatch: Preview what the draft tells Dispatch

Vocabulary and answer rules were edited blind: nothing showed what Dispatch would actually be
told, or which approved answers a question would bring in. The publish bar now has **Preview**.

- It shows the exact block the draft's vocabulary and rules become (`tuningPromptBlock`, the
  function `runTurn` uses), or "Nothing yet" on an empty draft.
- **Try a question** lists every approved answer the question would match, best first, with how
  alike it is and which client it's for (`previewMatches`: the same scoring as `matchApproved`,
  across all clients). Worth it after §308 made matching stricter.
- Worked out in the browser from the draft: nothing is sent, no AI is called.
- Tested: `components/settings/__tests__/tuning-preview.test.tsx`. Checked in a browser at 1440px
  and 390px: no page errors, no sideways scroll.


## §311 — Tune Dispatch: discard a draft

A draft could be restored from an old version, but there was no way to throw it away and go back
to what's live, short of undoing each edit by hand. The publish bar now has **Discard** while there
are unpublished changes.

- `discardDraft` saves the live config (or the empty one, before anything is published) over the
  draft. `POST /api/dispatch/tuning/discard`, Super Admin only, audited as `dispatch.tuning_discard`.
- It's an Undo toast: Undo PUTs the discarded draft back through the ordinary save, so the inverse
  is real and goes through the same validation.
- Like any draft edit, it makes earlier test runs on the draft stale.
- **Fixed after review:** Discard and its Undo now wait in the same save queue as every editor, so
  an edit still saving can't land after the discard and bring the old draft back. Undo is refused
  ("Couldn't undo: the draft has changed since it was discarded") once anything has been edited
  after the discard, rather than putting the whole old draft back over that edit.
- Tested: `server/dispatch/__tests__/tuning-config.test.ts` (caller's business only, empty when
  nothing is live) and `components/settings/__tests__/tuning-discard.test.tsx` (not offered with
  no changes; Undo sends the old draft).

## §312 — Tune Dispatch: the publish dialog lists what changes

Publishing said "3 changes" and nothing more, so a Super Admin publishing someone else's edits
had to open every tab to see what would go live. The dialog now lists each change, grouped as
Vocabulary, Answer rules and Approved answers: **Added**, **Removed**, **Edited**, or a rule
switched **On**/**Off** (and a new age for "Flag old information").

- `changeList(draft, live)` in `src/lib/dispatch/tuning-config.ts`, worked out on the server and
  returned with the tuning state as `changeList`. It compares exactly as `configChanges` does; a
  test holds the list to the same length as the count.
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` and
  `components/settings/__tests__/tuning-discard.test.tsx`. Not checked in a browser: it's a plain
  list inside the existing dialog.

## §313 — Tune Dispatch: paste a list of terms

Vocabulary took one term at a time through a dialog, which is slow for a business with a glossary
already written down somewhere. **Paste a list** sits beside Add a term.

- One term a line: `SOW — Statement of work`, `SOW: …`, or rows copied from a spreadsheet (term,
  meaning, other names in tabbed columns). Other names can also go in brackets after the term:
  `SOW (statement of work, scope doc) — …`.
- A live preview shows what will be added and, by line, what's skipped and why: no meaning, a term
  that's already there (case ignored, including twice in the same paste), too long, or over the
  200-term limit. Nothing is overwritten.
- `parseVocabPaste` in `src/lib/dispatch/tuning-config.ts`. It runs again on the latest draft when
  the save's turn comes, so a term added meanwhile is skipped, not duplicated. It goes into the
  draft like any edit.
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` and
  `components/settings/__tests__/tuning-vocab-paste.test.tsx`. Checked in a browser at 1280px and
  390px: no page errors, no sideways scroll, the dialog closes and the terms list on Add.

## §314 — Tune Dispatch: run the tests from the publish dialog

The publish dialog warned that test questions hadn't been run on the draft, or failed on it, but
running them meant cancelling, finding the Test questions tab and coming back. The warning now
has **Run all N now**.

- It runs every test on the draft, one call each as the Test questions tab does (`useRunTests`,
  now shared by both), then refreshes the counts. When they all pass the warning goes; when some
  fail it says how many. Publish waits while they run.
- The test list is fetched only once the dialog opens, and only if the business has tests.
- Tested: `components/settings/__tests__/tuning-discard.test.tsx`. Checked in a browser at 1280px
  and 390px: no page errors, no sideways scroll. That also checked §312's change list in place.

## §315 — Tune Dispatch: make a test from an approved answer

An approved answer already says what the right answer is, which is exactly what a test question
needs. Each approved answer now has **Make a test** (a beaker icon on a phone, so the question
keeps its width).

- The test dialog opens with the answer's question and client, and "A right answer must say"
  filled with the facts in the answer: money, percentages, durations and other numbers of two
  or more digits, at most three (`suggestMustInclude` in `src/lib/dispatch/tuning-config.ts`).
  An answer with no such facts leaves it empty. Everything stays editable before Save.
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` and
  `components/settings/__tests__/tuning-approved-test.test.tsx`. Checked in a browser at 1280px
  and 390px: no page errors, no sideways scroll; the phone row first squeezed the question, hence
  the icon.

## §316 — Tune Dispatch: find a term or an approved answer

Vocabulary and Approved answers each hold up to 200 entries, and the paste from §313 makes a long
Vocabulary easy to get. Once either list has more than eight entries it gets a **Find** box.

- Every word typed must appear somewhere in the row, ignoring case and accents: a term, its
  meaning and its other names; an approved answer's question, its answer and its client's name
  ("Every client" for one that applies to all). It says how many it is showing, and says so
  plainly when nothing matches (`matchesFind` and `FIND_FROM` in
  `src/lib/dispatch/tuning-config.ts`).
- It only hides rows on screen. Edit and Take out still act on the row they sit on, and saves
  still go through the draft queue as before.
- Tested: `components/settings/__tests__/tuning-find.test.tsx`. Checked in a browser at 1280px
  and 390px with sixteen terms: one row left for "meaning 4", "1 of 16", no sideways scroll.

## §317 — Tune Dispatch: History says what each version changed

History listed published versions by number, date, who and note, so "Put in draft" was a guess
about what you would get back. Each version now has **N changes**, which opens the same list the
publish dialog shows (§312): what that version added, took out, edited or turned on or off,
compared with the version before it.

- `tuningState` reads one version more than it lists (21 for 20), so the oldest listed version
  is compared with its real predecessor. The very first version is compared with an empty
  config, so it lists everything it added. A version that changed nothing says so.
- Tested: `server/dispatch/__tests__/tuning-config.test.ts` and
  `components/settings/__tests__/tuning-history.test.tsx`.

## §318 — Tune Dispatch: copy the vocabulary as a list

Paste a list (§313) brought terms in; nothing took them out again. Vocabulary now has **Copy as a
list**, which puts every term on the clipboard in the format Paste a list reads: one term a
line, tab-separated term, meaning and other names. It drops straight into a spreadsheet, and it
pastes back as the same terms.

- `vocabToText` in `src/lib/dispatch/tuning-config.ts`. A line break inside a meaning becomes a
  space, since a paste reads one term a line. Pasting back into the same vocabulary skips every
  term as "Already a term"; take them out first to replace them.
- Tested: `lib/dispatch/__tests__/tuning-config.test.ts` (the round trip) and
  `components/settings/__tests__/tuning-vocab-paste.test.tsx` (the clipboard).

## §319 — Tune Dispatch: find a test question

Test questions (up to 50) get the same Find box as Vocabulary and Approved answers (§316) once
there are more than eight: question, client ("Any client" for one that applies to all) and the
facts it must or must not say.

## §320 — Tune Dispatch: run only the tests that failed

After fixing what made a test fail, Run all asked Dispatch every question again. **Run N that
failed** runs only the ones whose last run didn't pass. It isn't offered when every test failed,
since Run all then does the same.

## §321 — Tune Dispatch: approved answers nobody is using

Approved answers already said "used N times" (§307). When a published answer hasn't been handed
to Dispatch in the last 90 days, the list gets **All / Not used in 90 days**, to find the ones to
reword or take out. An answer only in the draft isn't counted, since it can't have been used yet.

## §322 — Tune Dispatch: a name two terms share is flagged

Dispatch searches for every name a term has, so a name given to two terms points it at both.
A Vocabulary row now warns when one of its other names is another term, or is also another
term's other name ("“brief” is also a name for Brief"), case ignored (`vocabClashes` in
`src/lib/dispatch/tuning-config.ts`). It only warns; saving is unchanged.

- §319–§322 tested in `components/settings/__tests__/tuning-lists.test.tsx` and
  `lib/dispatch/__tests__/tuning-config.test.ts`.

## §323 — Tune Dispatch: a test that could never pass is refused

A phrase in both "must say" and "must not say" fails every run, whatever Dispatch answers. The
test dialog now says so and won't save it. It also said nothing when a list went past ten
phrases and quietly kept the first ten; it now says which list is cut (`testPhraseProblems` in
`src/lib/dispatch/tuning-config.ts`).

## §324 — Tune Dispatch: two approved answers to one question are flagged

Two approved answers with the same question, where both could apply (the same client, or one of
them for every client), left Dispatch to pick between them. Each now says "Another approved
answer asks the same", naming the other's client. Case, punctuation and apostrophes are ignored
(`approvedClashes`, `sameQuestionKey`); the same question for two different clients is fine.

## §325 — Tune Dispatch: your own rules can be edited, and aren't doubled

- A rule already there (case ignored) can't be added again, and says so.
- Taking out a rule took out every rule with the same words. It now takes out that row only.
- Each rule has an Edit button that turns it into a field: Enter saves, Escape cancels.
- §323–§325 tested in `components/settings/__tests__/tuning-checks.test.tsx` and
  `lib/dispatch/__tests__/tuning-config.test.ts`.

## §326 — Studio Canvas: flip a layer

A layer can be flipped horizontally or vertically: Flip buttons in the inspector's Layer block
(and on a multi-selection), or ⇧H / ⇧V. A flip is `flipX` / `flipY` on the layer, drawn as a
`scale(-1, 1)` after the rotation (`frameTransform` in `canvas/tools.ts`), so the stage and every
download show the same thing. An image's crop is untouched; only the frame is mirrored.

## §327 — Studio Canvas: hide a layer

Each row of the layers list has an eye. A hidden layer stays in the list, greyed, but is not
drawn, not caught by a marquee, not brand-checked and not in any download (`hidden`,
`visibleLayers`). ⇧⌘H hides or shows the selection.

## §328 — Studio Canvas: YouTube, Pinterest and Facebook sizes

Three more sizes: YouTube thumbnail (1280 × 720), Pinterest pin (1000 × 1500) and Facebook cover
(1640 × 624). Every template passes its brand checks at all three (the §300 test covers every
size), and "All sizes" now downloads nine.

## §329 — Studio Canvas: make a selection the same size

With several layers selected, Same size → Width, Height or Both matches them to the first one
selected. Each keeps its centre, so layers already lined up stay lined up; locked layers are left
alone (`matchSizePatches`).

## §330 — Studio Canvas: copy and paste a style

Copy style (⌥⌘C) keeps one layer's look: type settings and highlight for text; corners, fit and
adjustments for an image; fill, corners and border for a shape; opacity for all. Paste style
(⌥⌘V) puts it on every selected layer: the whole look onto the same kind, only the opacity onto
a different kind, nothing onto a locked layer (`styleOf`, `stylePatch`). The copy is kept in
localStorage, so it pastes onto another slide or design. Shortcuts go by key code, because ⌥
changes the character on a Mac.

## §331 — Studio Canvas: fill or fit the canvas

An image or shape has Fill canvas (edge to edge) and Fit canvas (as large as fits at its own
shape, centred) under Align to canvas. Both straighten it (`fillCanvasPatch`, `fitCanvasPatch`).

## §332 — Studio Canvas: a thirds grid

A grid button beside the safe-area toggle draws the rule-of-thirds lines over the artboard.
Like the safe area, it sits outside the export node, so no download carries it (`thirdsLines`).

## §333 — Studio Canvas: forward and back from the keyboard

⌘] and ⌘[ move the selection one step forward or back; with ⇧ they go to the front or the
bottom. A multi-selection moves together and keeps its order, as one undo step (`restack`,
`restackMany`).

## §334 — Studio Canvas: a highlight behind text

A text layer's Highlight toggle puts a band of colour behind each line, marker-pen style. It
starts in the brand's accent colour, follows the line breaks (`box-decoration-break: clone`) and
scales its padding with the type. Brand checks measure the text's contrast against the highlight
instead of whatever is behind the layer (`highlightStyle`).

## §335 — Studio Canvas: the keyboard shortcuts in one place

"?" or the rail's new Keys button opens a dialog listing every Canvas shortcut, grouped into Edit,
Arrange and View. The list is `SHORTCUTS` in `canvas/tools.ts`, and a test checks the dialog shows
every entry.

- §326–§335 tested in `components/studio/canvas/tools.test.ts` and `shortcuts-dialog.test.tsx`.

## §336 — Studio Canvas: the inspector, shorter again

§326–§335 added two rows of buttons and a third switch, so a text layer's panel grew by about a
screen's worth of scrolling. They now take no rows of their own:

- Flip horizontally / vertically and Copy / Paste style are icons in the Layer block's header,
  beside Send to back and Bring to front, with a pressed state for a flip and a disabled Paste
  until a style is copied (`HeadIcon`). On a multi-selection they sit in the Selection header,
  which retires the "Flip and style" block.
- Fill canvas and Fit canvas are two more buttons on the Align to canvas row, drawn the same way.
- Caps, Shadow and Highlight are three chips on one row (`ChipSwitch`, still `role="switch"`)
  instead of three switches over two rows.

A text layer's panel is 126px shorter (1096 → 970, measured in the browser at 1280px); an image or
shape layer also loses the Fill / Fit row.

## §337 — Docs: the business suite, Press templates for the documents a business runs on

Dan wanted a small business suite in Docs: invoices, contracts and the rest, on brand and editable,
built on Press rather than Blocks (which is to be retired over time), linked to whichever business
holds the Foundry licence, and for Admins and Super Admins only for now.

**Business suite** is a third card above the library, shown only to Admins and Super Admins. It opens
a gallery of 24 templates in five groups. The list came from the documents Gitwork actually keeps in
Drive (proposal and handover templates, mutual NDAs, the service and contractor agreements, the
deposit-invoice and sign-request emails, PRD and tech-spec templates, a feedback form), plus what a
small UK business needs alongside them:

| Group | Templates |
|---|---|
| Sales | Proposal · Quote · Statement of work · Change order |
| Finance | Invoice · Deposit invoice · Credit note · Payment receipt · Payment reminder |
| Legal | Mutual NDA · Master services agreement · Service level agreement · Data processing agreement · Terms of business |
| People | Contractor agreement (with the off-payroll rules) · Offer letter · Letter |
| Delivery | Kickoff brief · Status report · Meeting minutes · Product requirements · Technical specification · Handover · Project feedback |

Pick a client (or none) and a template, and Foundry writes a real .docx and opens it in Press:

- **On brand, for any business.** The house Press template, with the business's own name,
  registration, address and accent from its workspace identity (§271). Another business's documents
  never say Gitwork; a test checks all 24.
- **Both parties filled in.** The client's legal name, billing address, VAT number, contact and invoice
  email come from its Portal record. What Foundry does not hold is a visible `[placeholder]`. No
  bank details are stored anywhere, so an invoice says `[Sort code]` rather than inventing one.
- **Letterhead or cover.** Invoices, quotes, receipts, letters and minutes have no cover page
  (`noCover`, which also drops `titlePg` so page one gets the running header); proposals, SOWs,
  briefs and specs keep one.
- **The contracts are not re-drafted.** The NDA, MSA and DPA reuse the reviewed Blocks wording,
  converted by `press-suite/from-blueprint.ts`, so a clause fixed once is fixed in both. Everything
  else was written for Press. Every contract ends with a "not legal advice" line.
- **Numbering.** A template sharing a Blocks type (proposal, SOW, NDA…) takes that type's counter.
  Invoices (`INV`), quotes, credit notes and the rest run their own series after the highest number
  already used that year, retrying on a clash.

The body writer (`press-body.ts`) learnt what these documents need: ruled tables with a header row,
widths from the separator's dashes, right-aligned money and a ruled total row; borderless layout
tables for letterheads and signature blocks; shaded callouts; eyebrows (also inside table cells);
hanging contract clauses `1.1` with `(a)` sub-clauses; small print; rules; page breaks. Paragraph
properties are now written in schema order: the running header wrote its alignment before its
tab stops, which Word tolerates but the schema forbids, so the header part of the Gitwork template's
golden hashes (`press-template.gitwork.sha256.json`) was updated, three lines, header1.xml only.
A `\t` in body text is now a real `<w:tab/>`: it was a tab character inside `<w:t>`, which readers
treat as a space, so a bullet's or a clause number's gap varied line to line. A hanging indent also
gets an explicit tab stop, because the editor (unlike Word) does not treat the indent as one.

The gate is `canUseBusinessSuite` (Admin or above, by role, not a grantable permission), checked in
`POST /api/proposals` before anything is written; the library hides the card from everyone else.

- Code: `src/lib/press-suite.ts` (the catalogue, shared with the browser),
  `src/server/documents/press-suite/` (context, templates, from-blueprint, build, numbering, create),
  `src/components/docs-suite/business-suite-gallery.tsx`.
- Tests: `documents/__tests__/press-suite.test.ts` (every template builds and opens in the editor's
  parser, carries the client, resolves its merge variables, never says Gitwork for another business),
  `__tests__/business-suite-access.test.ts`.

## §338 — Press documents can be shared, and every page and link click is tracked

The second half of Dan's request: page and click tracking you can see, per document, for Admins and
Super Admins.

- **Share from Press.** The Press editor's toolbar has **Share** (anyone with `docs.share`) and
  **Analytics** (Admin and Super Admin). Share mints or reuses the document's `/docs/[token]` link,
  the same link every document shares through, with Copy, Open and Stop sharing.
- **A shared Press document is readable.** `/docs/[token]` used to render only Blocks sections, so a
  shared Press document showed an empty page. It now draws the .docx with the Press editor, read only
  and with no chrome (`press-viewer.tsx`), under a bar with the business, the number and a
  **Download .docx** button. The bytes come from `GET /api/docs/[token]/file`, which answers only
  for a shared, live Press document (`private, no-store`).
- **Per-page tracking.** The viewer tags each drawn page `data-doc-section="page-N"` (again on every
  redraw), and tells the tracker to look again (`SECTIONS_CHANGED_EVENT`), so the existing dwell
  tracking times each page.
- **Click tracking, for every shared document.** The tracker records any link clicked inside the
  document, with the page or section it sat on, and sends it at once. Clicks are stored in a new
  table, `DocumentLinkClick` (additive). Only `http(s)` and `mailto` links are kept.
- **Analytics.** The per-document analytics gain `pages` (every page in order: time, average,
  share of opens that reached it) and `links` (clicks, distinct visitors, which pages). The panel
  shows them as Time per page and Links clicked. Below Admin, the API and the MCP tool strip both,
  and drop page keys from `sections`, so the per-page view is Admin and Super Admin only.
- **Links in Press bodies.** `[text](https://…)` and `[text](mailto:…)` in the body writer are now
  real Word hyperlinks with external relationships, replaced whole when the body is rewritten;
  `[placeholder]` on its own stays text. The suite's letterheads link the business's email and
  website, so there is something to click from day one.

Checked end to end in the browser: an invoice shared, opened at 1280 and 390 (no overflow, no
errors), its website link clicked from each, and Analytics showed page 1's time and 2 clicks from 2
visitors on p.1.

- Tests: `app/docs/[token]/__tests__/press-tracking.test.tsx` (late pages observed once, clicks
  reported with their page, page tagging, the routes' gates), `__tests__/document-link-clicks.test.ts`,
  and links in `documents/__tests__/press-suite.test.ts`.

## §339 — Studio: icon buttons show a label when you point at them

The inspector's small icon buttons (flip, copy and paste style, send to back, bring to front,
duplicate, delete, the align row) were hard to read and had only a native `title`, which takes
about a second to appear and is easy to miss. Every one of them now has:

- **a visible hover fill**: `--surface-2` instead of `--surface-0`, which was the same white as the
  panel, and a 28px target instead of 24px;
- **a label straight away**: `HoverTip` in `studio-ui.tsx`. It also shows on keyboard focus. It is
  drawn through a portal in fixed position and kept inside the window, so the inspector's scrolling
  panel can't clip it, not even for the icons at its right edge.

`IconBtn` uses it, so every Studio mode gets the same behaviour. Test:
`studio/__tests__/hover-tip.test.tsx`.

## §340 — Press: bank details in Settings, priced lines, invoice a quote, next invoice

The business suite's invoices said `[Sort code]` because Foundry had nowhere to keep bank details.
Now it has, and the money documents are filled in properly.

- **Settings → Documents → Bank details** (Super Admin): account name, bank, sort code, account
  number, IBAN, BIC, days to pay and the VAT rate. Saved with an explicit button (a half-typed
  account number should never be live), validated (`BillingSettingsSchema` in
  `src/lib/press-billing.ts`), stored in one spelling (`12-34-56`, a grouped IBAN) and **encrypted**
  on the new nullable `Workspace.billingDetails` with `src/lib/encryption.ts`. A value that can't be
  decrypted reads as the defaults, never an error page. `/api/settings/billing`: a Super Admin reads
  and writes everything; an Admin reads only the terms and whether details exist, which is all the
  gallery needs, and never sees the numbers.
- **The templates use them**: the "How to pay" box prints the saved details (an IBAN-only business
  isn't asked for a sort code), and every "payable within N days" and "VAT at N%" across the 24
  templates follows the settings. Until something is saved, the placeholders stay.
- **Priced lines** (feature 1): choosing a quote or an invoice in the gallery asks for its lines
  (description, quantity, unit price) and a VAT rate, shows the totals as you type, and writes them
  into the table with real sums. Sums are done in pence (`suiteTotals`), so they never drift by a
  penny. "Skip, fill in later" still gives the placeholder table. The lines are kept on
  `metadata.pressSuiteMoney`.
- **Invoice this quote** (feature 2): a toolbar button on a suite quote. It writes an invoice for the
  same client with the quote's lines, a fresh number, today's date, and the quote's number in its
  details.
- **Next invoice** (feature 3): the same on a suite invoice, for monthly retainers: same client and
  lines, next number, today's date.

Both follow-ups go through `POST /api/documents/[id]/suite-follow-up` (Admin+, from a document the
caller can open, inside its workspace) and `createSuiteFollowUp`. They use the lines the source
was created with, not edits made in Press afterwards; the button's hint says so.

Tests: `lib/__tests__/press-billing.test.ts`, `api/settings/billing/__tests__/route.test.ts`,
`api/documents/[id]/suite-follow-up/__tests__/route.test.ts`,
`documents/__tests__/press-suite-follow-up.test.ts`, and the money cases in `press-suite.test.ts`.
Checked in a browser: bank details saved through Settings, an invoice with two lines (£7,200.00,
the saved sort code, no placeholders), then Next invoice gave the same total under the next number.

## §341 — Docs: New Document is the Press gallery, and Blocks can no longer be started

Dan: the three cards above the library go; "+ New Document" is the way in, and it opens the Press
template gallery. Blocks is to be retired: nothing new can be made in it, but every document that
already uses it still opens, edits, shares and signs.

- **`NewDocumentGallery`** (`docs-suite/business-suite-gallery.tsx`) replaces both the products
  strip and the Blocks "Create document" wizard. Everyone who may create documents gets **Blank
  document** (Press) and **Slide deck**; Admins and Super Admins also get the 24 suite templates,
  with the client picker. The wizard's ~400 lines, the strip and the unused `TemplateGallery` are
  deleted. `?new=1` still opens it. No UI path creates a Blocks document now; the API still accepts
  one (the MCP and integrations use it).
- **The gallery, refined**: the summary had no room under the title bar (it was `pt-1`); each card
  has an icon tile tinted for its group and a soft shadow; on a phone the dialog fits the window
  (`100dvh`), the client picker is full width, the lines step stacks with each number field
  labelled, and nothing scrolls sideways (measured at 390px).
- **Library cards get a little colour**: a dot by the eyebrow and a faint wash from the top in the
  document kind's hue (`src/lib/doc-tone.ts`; alpha tints, so they sit right in dark mode too), and
  a resting shadow, to lift them off the page.
- **The footer's page number sits at the far right, in the footer's face.** The .docx was always
  right (a right tab stop, and the number in the mono run style); the vendored editor drew it wrong
  in every Press document. Two fixes in `vendor/docx-editor`: measuring a right or centre tab now
  counts a following field (PAGE, NUMPAGES) as text, where it used to stop at it, so the tab took
  the whole line and pushed the number onto a line of its own; and a field run now carries its own
  formatting into layout (`toFlowBlocks`), where it used to lose it and fall back to the default
  face. The vendored tests run on bun outside CI, so this was checked in a real browser: one line,
  number flush right, JetBrains Mono.

## §342 — Press: open a .docx, mark invoices paid, and an invoice's next steps

Dan asked for five more Docs/Press features once §340/§341 were in. All five build on the suite
invoice, apart from the first.

1. **Open a .docx.** The New Document gallery gets a third start card. It makes a Press document
   named after the file, uploads the bytes through `PUT /api/documents/[id]/file`, and opens it. A
   file that isn't `.docx`, or is over 25MB, is refused before anything is made. If the upload
   fails, the empty document is deleted, so nothing half-made is left behind. The file route now
   returns 415 for bytes that aren't a zip, where it used to store them.
2. **Mark paid, and a badge in the library.** Each suite invoice gets a **Mark paid / Paid** switch
   in the Press toolbar (`PATCH /api/documents/[id]/suite-payment`, Admin+, only on a document the
   caller can open). It is stamped on `metadata.pressSuitePaidAt`, so it needs no new column.
   Invoices made from now on record `pressSuiteDueAt` (the date plus the saved payment terms).
   Library cards show **Paid**, **Overdue** or **Due 13 Jan** beside the status. Overdue starts on
   the London day after the due date (`paymentState`). Older invoices have no due date and show
   only Paid.
3. **Payment reminder from an invoice.** It writes the reminder letter with that invoice's number,
   date, due date and total. It greets the client's contact by first name, and gives the invoice
   number as the payment reference.
4. **Receipt and credit note from an invoice.** The receipt is for the invoice total, and creating
   one marks the invoice paid. If the invoice was already marked paid, its paid date is kept. The
   credit note starts from every line of the invoice, with a note to delete any line that isn't
   being credited.
5. **Email it to the client.** The Share dialog gets an **Email it** link next to "Open as the
   client sees it". It is a `mailto:` addressed to the client's accounts address for an invoice,
   or to their main contact for anything else. It carries a subject, a short note with the link,
   and the sender's name (`src/lib/share-email.ts`). The person's own mail app sends it, so Foundry
   sends nothing. An address that could add recipients or headers is dropped.

An invoice has four next steps (next invoice, reminder, receipt, credit note), so on an invoice
they move into a **Next step** menu, each with a one-line hint. A quote keeps its single button.
`FOLLOW_UP` in `press-billing.ts` is the one table of what each step starts from and writes. The
editor menu (`followUpsFor`) and the server (`createSuiteFollowUp`) both read it.

Tests:
- `lib/__tests__/press-payment.test.ts`
- `api/documents/[id]/suite-payment/__tests__/route.test.ts`
- the receipt, reminder and credit cases in `press-suite-follow-up.test.ts` and
  `press-suite.test.ts`
- the import cases in `new-document-gallery.test.tsx`

Checked in a browser at 1280 and 390, with no page errors:
- a non-.docx upload got 415;
- Mark paid → Paid;
- the four-item menu appeared;
- the email link was addressed to the invoice address;
- Credit note opened a new document;
- the library showed Paid with no sideways scroll;
- a receipt marked its invoice paid.

## §343 — The New Document gallery: a title, a search, and what you used last

Harry liked how the old Blocks wizard let you name a document before it was made, and asked for a
few small improvements to the gallery that replaced it (§341), with a search and some
organisation.

- **Title (optional)**, at the top beside the client picker. It names whatever is made: a blank
  document, a deck, an imported .docx (in place of the file name) or any suite template. Left
  empty, each one names itself as before ("Invoice INV-2026-004", "Untitled document"). A line
  under the field says which. Up to 200 characters, trimmed.
- **Search templates** (Admins and Super Admins, who have the 24 suite templates; the three start
  cards need none). Every word typed has to match the card's name, what it's for or its group, so
  "gdpr" finds the data processing agreement and "overdue letter" finds the payment reminder. If
  nothing matches it says so, and offers all templates when a group tab is narrowing the search.
  The first Escape clears the search and the next closes the dialog.
- **Recent**: the last four things you started, shown first. They are kept in your own browser,
  never sent anywhere.
- **Counts on the group tabs** (All 27, Finance 5 …), and on a phone the hint sits under the field
  it explains.

**`Modal` now leaves an Escape alone if something inside it has already handled it**
(`event.defaultPrevented`). React and the Modal both listen on `document`, so a control inside a
dialog cannot use `stopPropagation` to keep its own Escape. A menu or search that calls
`preventDefault` on Escape now keeps the dialog open, as it should.

Tests: the title, search, Recent and Escape cases in `new-document-gallery.test.tsx`. Checked in
a browser at 1280, 768 and 390: a search for "invoice" gave the five invoice-family templates;
Escape cleared the search and the dialog stayed open; a titled NDA was created under that title
and came back under Recent; no sideways scroll and no page errors.

## §344 — Press: signatures through DocuSeal, house blocks, a style check, and templates that are their own

Harry asked for the Press templates to be unique, for a way to add a DocuSeal signature from the
editor's menus, and for Press to make the Gitwork design system (the shared design-system
artifact) easy to follow.

**The templates.** Every pair of the 24 suite templates was compared line by line. Only the quote
and the invoice were close (two thirds the same): the quote opened its line table with the
invoice's "What was delivered, and the period it covers", totalled it as "Total due" and ended on
the Late Payment Act note, none of which fits work not yet done. The quote now asks "What is being
quoted for, and when it would be done", totals as "Total quoted (GBP)" and has no late-payment
note. `press-suite-unique.test.ts` fails if any two templates share more than 60% of their
wording.

**Insert → Signature** (in Insert, where Cover already is, not View): both parties side by side,
the client, or us. Each writes DocuSeal text tags (`{{Client signature;role=Client;type=signature}}`,
plus a name and a date field) under a mono, signal-purple eyebrow, in quiet grey so the page reads
as a signing block. They are ordinary text, so they survive every edit and save, and a user can
type their own (`role=Witness`) and it is honoured. Pure helpers: `src/lib/press-signature.ts`.

**Sign** (toolbar, `docs.share`): saves the editor, reads which roles the saved .docx asks for
(`GET /api/documents/[id]/press-sign`), prefills the client's contact and you, and creates a
signing link per person (`POST`). The .docx goes to DocuSeal as it is (`/templates/docx`, then
`/submissions`, in `createDocuSealDocxSubmission`), so there is no PDF to render. Sending again
withdraws the links in flight; a fully signed document is never resent. Signers land on the usual
`/sign/[token]` page, which embeds DocuSeal, and the existing webhook completes the request. With no
`DOCUSEAL_API_KEY` it answers with mock submitters, like the Blocks route. ⚠️ The text-tag syntax
and `/templates/docx` were written from DocuSeal's documented API, not run against a live key from
here: try one real send before relying on it.

**Insert → House blocks**, from the design system: eyebrow and heading (Fraunces with a bold italic
signal accent), three figures, steps i. to iv. (Playfair numerals), pull quote, arrow list (→ in
signal) and a price table that totals "excluding VAT" on a 2px rule. Every figure and quote is a
`[bracketed]` placeholder; nothing is invented. `src/lib/press-house-blocks.ts`.

**Check** (toolbar): the house copy rules run over the document on screen: `[placeholders]` left
in, em dashes, "free" (say "at no charge"; "free of/from/to", "royalty-free" and "feel free" are
left alone), common American spellings, and a second, different house tagline. Each finding jumps
to where it is. It reports and never edits. `src/lib/press-style-check.ts`.

Both inserts go in at the cursor through the editor's own paste path (`view.pasteHTML`), so nothing
unsaved is lost, unlike the server-side cover insert.

Two fixes found on the way:
- **The editor dropped the colour of pasted text.** Its colour rule accepted only `#hex`, but the
  browser hands it the normalised `rgb(…)`, so colour pasted from any web page came out black. It
  now reads `rgb()` and `rgba()` too (vendored `TextColorExtension.ts`, pinned by
  `press-paste-colour.test.ts`).
- **No dialog over Press closed on Escape.** §343 made `Modal` ignore an Escape that had
  `defaultPrevented`, and Press's editor prevents every Escape on `document`, so Share, Analytics
  and the new dialogs stayed open. The check is gone. A field that uses Escape itself calls
  `nativeEvent.stopImmediatePropagation()`, as `suggest-input` already did; the gallery search now
  does. Pinned by `modal-escape.test.tsx`.

Checked in a browser at 1280 and 390: the Insert menu lists the signature and house entries; a
both-parties block and a price table went in at the cursor in colour; Check listed the NDA's
placeholders and jumped to them; Sign read Company and Client from the saved file, made two links
in mock mode, and showed them with "Send again"; Escape closed it; no page errors.

## §345 — MCP tools for Dispatch and Press

Before this the MCP had no Dispatch tools at all, and for Press it could only create a document and
write its body. It now has 50 more: 37 for Dispatch and 13 for Press, which brings the registry to 194.
Each tool calls the server function the app already uses, behind the app's own gate.

**Dispatch** (`src/server/mcp/dispatch-tools.ts`). Gated like the web: assistant tools need
`assertAssistantAvailable` ('Use Dispatch' plus Portal, and the workspace switch, which Super Admins
pass), and everything in Settings → Dispatch needs `assertSuperAdmin`.
- Anyone Dispatch is on for (Admins included):
  - `ask_dispatch`: the whole answer, its sources, and any change it proposes. A change is only made
    through `decide_dispatch_action`.
  - Your own chats: list, read and delete. Reading numbers the questions as the `turn` that
    `rate_dispatch_answer` takes.
  - Memories: list, add and forget.
  - `get_dispatch_brief` and `draft_task_with_dispatch`.
- Super Admins only:
  - `get_dispatch_settings` and `update_dispatch_settings`: the switch, the budget, and the
    knowledge sources switched off.
  - `get_dispatch_knowledge`.
  - The library: list, read, add a link, change, refresh, remove.
  - Reviews: list, read, record a cause, resolve.
  - Tune Dispatch: read; vocabulary, answer rules and approved answers, edited in the draft; publish,
    discard and restore; test questions, including running one on the draft or live.
- Every write a route audits is audited here under the same action name.
- No tool reads or writes the Figma token or the Anthropic Admin key. They are only ever reported as
  connected, and the settings schema refuses them.
- The settings view moved out of its route into `src/server/dispatch/settings-view.ts`, so both use
  it.

**Press** (`src/server/mcp/press-tools.ts`). Every document goes through the same `reachable()` as the
other document tools.
- The business suite, Admins and Super Admins only:
  - `list_press_templates`.
  - `create_press_from_template`, with priced lines and VAT for a quote or an invoice.
  - `create_press_follow_up`: invoice a quote, next invoice, reminder, receipt, credit note.
  - `list_invoices`, with payment state.
  - `set_invoice_paid`.
- Reading: `read_press_text` gives the text, the money and the signing roles. `check_press_style`
  is the Check button.
- Writing, which needs 'Manage documents':
  - `append_press_content` adds to the end, a .docx someone opened included.
  - `add_press_signature` adds the DocuSeal fields.
  - `set_press_cover`.
  - `replace_press_file`, the MCP's File → Open.
- Signing, which needs 'Share documents': `get_press_signing` and `send_press_for_signature`.
- Two pieces of shared code are new:
  - `appendPressBody` in `press-body.ts` inserts before the body's closing section properties, or
    before `</w:body>` when there are none. It numbers new link relationships after the ones already
    there, so earlier links keep working.
  - The sending code from §344 moved into `src/server/documents/press-sign.ts`, which the route and
    the MCP both use.
- A /sign link made over MCP uses `NEXT_PUBLIC_APP_URL`, because there is no request to read a host
  from.

Registered in all four places that must agree:
- `handler.ts`.
- The Settings → MCP catalogue, which gets a new Dispatch area. Tasks and Care skip names containing
  "dispatch".
- `scripts/mcp-smoke.ts`.
- `tool-modules.ts`: Press goes under `proposals`, and Dispatch stays with Portal.

Tests: `dispatch-tools.test.ts` checks every tool against the gate it should have, and that secrets
and tuning edits are handled correctly; `press-tools.test.ts` covers the gates and the reach check;
`press-body-append.test.ts` works on the bytes.

## §346 — Dispatch: Admins can ask about the whole company, not one client

Every Dispatch chat used to belong to a client, so a question about the business as a whole, its
staffing or its week, was filed under whichever client the picker happened to be on.

- Admins and Super Admins now get **Whole company** at the top of the client picker, with a building
  in place of a logo. The chooser asks "Which client are we looking at, or the whole company?".
  Anyone below Admin sees no change.
- No schema change: the chat is stored with `clientId` set to `""`, and the picker and the API use
  the slug `_company` (`src/lib/dispatch/company.ts`). A rating on such a chat already stored
  `clientId || null`, so it has no client.
- `openScope` refuses it below Admin, and `assertStillAllowed` checks the role again before every
  tool, as it checks client access for a client chat.
- Only the tools that don't work on one client run in it (`COMPANY_TOOLS`); the rest, and
  `switch_client`, answer with a refusal that says which to use. The tool list sent to the model
  doesn't change, so its cache still holds. The chat context says there is no current client.
- The brief covers every client's open tasks and those done this week, worded for the company. Each
  task now carries its client's slug, so its link opens its own board.
- Over MCP, `ask_dispatch`, `get_dispatch_brief` and `list_dispatch_conversations` take
  `client: "company"`, and a followed-up company chat no longer counts as "no client" (`""` was
  falsy).
- Earlier chats: the list for a company chat shows only company chats, and opening one puts the
  picker on Whole company.

Tests: `company-chat.test.ts` covers the role check, the tool refusal, the chat context and the
brief's task links.

## §347 — Press: a shorter Insert menu, in groups

The Insert menu had grown to 28 rows: the editor's own, then three covers, three signatures and six
house blocks, each on a row of its own.

- It now has three headed groups. **Content**: Image, Table, Text box, Shape, Special characters,
  Building blocks. **Layout**: Break, Horizontal line, Watermark. **References**: Table of
  contents, Field, Footnote, Bookmarks.
- Anything with variants sits behind an arrow, as Field and Shape already did. **Break** holds the
  page break and the four section breaks; **Table** holds the grid and Convert to table / text;
  **Text box** holds the plain box and the callout.
- Foundry's own entries come last under **Ready-made**: **Cover**, **Signature** and **House
  block**, each behind one arrow.
- The vendored menu gained two options, so a host can add these without JSX: a `heading` row, which
  is not a menu item and is skipped by the keyboard, and `children`, a submenu given as plain
  entries.
- The page-break shortcut (⌘↵) still works; it is no longer printed in the menu.

Tests: `insert-menu.test.tsx` renders a heading and a plain-entry submenu, and checks the menu's
groups.

## §348 — Studio: colours can be see-through, and the shape buttons look like their shapes

- Every Studio colour (`ColorField`: a gradient's From and To, a solid fill, text, a highlight)
  now has an opacity slider under it, drawn over a checkerboard, with the percentage beside it.
  The colour is stored as `#rrggbbaa` when it isn't fully opaque, and as six digits when it is, so
  existing designs are unchanged. The swatch shows the checkerboard through a see-through colour.
- Brand contrast checks read only six-digit colours, so a see-through colour is not scored: how
  readable it is depends on what's behind it.
- Canvas's rail: Rect was a grid of four squares and Ellipse a rounded square, so people picked
  the wrong one. They are now drawn as a rectangle and a circle, and Ellipse is labelled Circle.

Tests: `color-alpha.test.ts` reads and writes the hex forms.

## §349 — A see-through gradient stop really is see-through

§348 let a gradient stop be see-through, but a shape filled from black to clear still drew solid
black. `resolveFill` painted the gradient's first colour underneath it as a background colour, so
every clear part of the gradient showed that colour.

- A gradient now paints nothing underneath it (`backgroundColor: transparent`). A solid fill keeps
  its colour.
- Opaque gradients look exactly as they did.
- An export still uses the design background's first colour as its backdrop (`fillBase`), as
  before.

Tests: `config.test.ts` checks that a gradient's under-colour is transparent and that a clear stop
is passed through.


## §350 — A client's Slack channels are named for the client, without "client-"

Adding a client with Slack channels made `#client-<slug>-internal` and `#client-<slug>`. The
prefix is gone: they're now `#<slug>-internal` (private, the team) and `#<slug>` (Slack Connect,
with the client), and the Add client dialog previews the same names. Nothing matched channels by
the prefix, so existing `#client-…` channels keep working as they are; only new ones change. A
custom name typed in still wins, and if the plain name is already taken in Slack the error says so
and the client is still created, as before.

## §351 — Edit client in sections, and Slack channels you can search

The Edit client dialog was one long two-column form that scrolled inside the dialog, and both
Slack fields were native selects of every channel in the workspace, with no way to search.

- **Sections, not a scroll.** A rail down the side picks one short section at a time: Client,
  Contact, Engagement, Slack & Drive, Product team and Notes. The pane keeps one height, so moving
  between them doesn't resize the dialog, and every section still saves together with one Save. On
  a phone the rail is a row of tabs along the top. The header shows the client's logo and name as
  they stand in the form.
- **Slack channels are searched, not scrolled** (`slack-channel-picker.tsx`). Type part of a name
  and the list narrows. Channels Foundry is already in come first, the ones it would need inviting
  to sit under their own heading, and each shows its member count. A private channel carries a
  padlock icon instead of an emoji. Escape closes the list without closing the dialog.
- It is now built on the house `Modal`, so it has the focus trap and Escape-to-close the
  hand-rolled one lacked, and Retainer uses the shared `Switch`.
- `/demo/portal` gets a mock Slack channel list, so the picker can be seen there.

## §352 — DocuSeal refuses to sign, and its webhook refuses events, until production is set up

DocuSeal has not yet been tried with a live key, and two of its fallbacks were unsafe in
production:

- **No `DOCUSEAL_WEBHOOK_SECRET`:** the webhook accepted every event with only a warning, so
  anyone who could reach `/api/webhooks/docuseal` could post `form.completed` and mark a document
  signed. In production it now refuses every event with a 401 until the secret is set. Local dev
  and tests still accept them, with the warning.
- **No `DOCUSEAL_API_KEY`:** Press **Sign**, Blocks e-sign and MCP `send_press_for_signature`
  made mock links that looked real but that DocuSeal would never complete. In production
  `createDocuSealSubmission` and `createDocuSealDocxSubmission` now throw `DocuSealNotConfigured`
  (503, "Signing isn't set up on this server yet"), before anything is revoked or recorded. Local
  dev still gets mock submitters (`docuSealMockAllowed()`).

`.env.example` and `docs/fasthosts-secrets-recovery.md` say both are required in production, and
`.env.example` now lists `DOCUSEAL_WEBHOOK_URL`.

Tests: `server/__tests__/docuseal-not-configured.test.ts`, and two cases in
`docuseal-webhook.test.ts`. Both fail with the production checks switched off.

## §353 — Nine fixes from the platform review: backups, fail-closed API, outbound addresses, GitHub per business, stuck jobs, silent 500s, sign-in throttle

A read-only review of the whole platform (15 Dec 2026) found these, each checked in the code and,
for the backup and ops-alert points, against the production `.env`:

1. **Off-site backups were off and nothing said so.** No `BACKUP_S3_*` or `BACKUP_ENCRYPTION_KEY`
   is set on the VPS, so `runDbBackup` answered `{ skipped }` every day, and the cron watchdog
   counts a call as a run. The only copy was the weekly one on the same disk. In production a
   skipped backup now alerts Gitwork's admins daily (`db-backup-off`). **The fix that matters is
   still the bucket:** set the six secrets in GitHub Actions and the next deploy writes them.
2. **No snapshot before a schema push.** `deploy.yml` now runs `pg_dump` into
   `backups/pre-deploy/<time>-<sha>.dump` on the box before `prisma db push`, keeps the newest
   three, and stops the deploy (old release still running) if it can't take one.
3. **The API failed open without `API_KEY`.** Every check sat inside `if (apiKey)`, and routes read
   "no caller" as the server key in Gitwork's workspace. The caller checks now always run; the
   shared key is only accepted when it is set, and `NEXT_PUBLIC_API_KEY` is no longer accepted as
   the master key anywhere (a `NEXT_PUBLIC_` value is meant for the browser).
4. **A business Admin could point the server inside the network.** The local AI server URL and the
   custom SMTP host took any string; the server posted prompts to that URL and returned the reply.
   `src/server/outbound-url.ts` now refuses private, loopback and metadata addresses on save
   (settings PUT), on the model list, and in `completeText` when the workspace is known. Gitwork's
   own workspace may still use a private address. Pulse's own LOCAL call sites build the URL
   themselves and are covered by the save check only.
5. **Gitwork's `GITHUB_TOKEN` was used for any business.** `src/lib/github.ts` reads its token
   through `githubToken()`, and `src/server/github-scope.ts` runs work inside a per-workspace scope
   (`withWorkspaceGithub`): the server token for Gitwork, the business's connected token, or none.
   Wrapped: Pulse `runAnalysis` (repo checks and the code-health clone), Hiring profile and
   placement analysis, DevSignal's footprint stage, the fix agent (which now needs the workspace's
   own GitHub access to open a PR) and the MCP `pulse_scan` tool. Outside a scope nothing changes.
6. **Background jobs could stick for ever.** A job left RUNNING by a restart was never recovered,
   and `enqueueJob` skips any key with a RUNNING row, so Foreman, the Curator, retention and client
   archive could stop permanently with every cron still answering 200. `recoverStaleJobs` runs at
   the start of each drain: RUNNING for over 30 minutes goes back to PENDING, or FAILED when out
   of attempts.
7. **Caught 500s were invisible.** `fromError` returned the raw message, logged nothing, and never
   reached `onRequestError`. It now logs, reports through the same rate-limited error alert
   (registered from `instrumentation-node.ts`), and replaces a Prisma error's text with a generic
   line. Other messages pass through as before, because many routes throw a sentence meant for the
   person.
8. **The web password sign-in had no throttle.** `passwordSignInAllowed` applies the iOS limits
   (30 per IP, 10 per email, 15 minutes) before the password is checked; a throttled try fails
   with the same generic message.
9. **Every business's AI spend went to Gitwork's ops Slack.** The budget alert now posts to the
   webhook for Gitwork's workspace only; each business's Super Admins still get it in Foundry.

**Found in the production `.env`, not fixable in code:** `SLACK_OPS_WEBHOOK_URL` holds a 64-character
hex string (the same value as `MONITOR_PROBE_SECRET`), not a `hooks.slack.com` URL, so
`postOpsWebhook` has refused it and **no ops alert has reached Slack**; admins only saw them in
Foundry. The value comes from the GitHub Actions secret of the same name. `ANTHROPIC_ADMIN_KEY` is
empty, so §159's billing read can't work.

Tests: `outbound-url.test.ts`, `github-scope.test.ts`, `jobs-stale-recovery.test.ts`,
`api-response-500.test.ts`, `password-signin-throttle.test.ts`, `fail-closed-guards.test.ts`, a
production case in `db-backup.test.ts` and a snapshot-order case in `deploy-scripts.test.ts`.

## §354 — The demo stays in the demo, names no real client, and matches the live app

From the same review as §353. The `/demo` suite renders the real components on sample data, but
its edges let prospects down:

- **Links leaked or did nothing.** `demoHrefFor` only handled links starting `/app/`, so HQ's
  Dashboard card (`/app`) left the demo for the login page. Money, Monitors, Inbox, Studio,
  Backstage (and Commitments) and Staff (a person, Suppliers) were swallowed, a dead click, though
  each has a demo page. All now map. A test checks every HQ card the demo shows has a demo page.
- **Real clients and people in a white-labelled demo.** "Big Wedge app API is down", end-user
  complaints "From Big Wedge Golf", "Care analytics — Fellas Loaded", a client called Freeway, a
  Dispatch check on `bigwedge/backend`, two Wedge-only cron names in the Platform popup, and Dan's
  own address as a meeting attendee. Replaced with the demo's own clients (Fairway Nine, Orrery
  Health, Tidewater Cover). `demo-no-real-clients.test.ts` fails on any of them in a line that
  renders. Gitwork OS (`src/lib/demo/os/`) is left out on purpose: it is Gitwork's own sales site
  and its case studies name clients deliberately. The demo team keeps the agency's email domain,
  because meeting attribution reads that domain as "us".
- **Care was sold, Monitors wasn't.** The hub and demo sidebar listed Care, whose screens are hidden
  in the real app (§277). `DEMO_MODULES` now includes Care only while `CARE_UI_VISIBLE` is true,
  and adds Monitors. Old links with `?modules=care` simply show nothing for it.
- **The demo HQ had no HQ header.** `/demo/hq` rendered `AppOverview` alone, without §286's
  greeting and place cards; `/demo/money` had a different title bar. Both now draw the header
  (`DemoHqHeader`), showing only the places with a demo page (`DEMO_HQ_PLACES`: Dashboard, Money),
  so no card is a dead click.
- **`/context` is deleted.** Noindex, no inbound links, it listed Proof and Care as live and was
  dated September. Removed from the baseline seeds and snapshot (`/demo`'s snapshot now has
  Monitors in place of Care) and from the advertised-count test. `npm run test:baseline` was not
  re-run here: it needs a database and a running server.

## §355 — One business can't assign, notify or reach past its own boundary

The three multi-tenant quick wins from the §353 review. None of them leaked another business's
data (the isolation suite covers reads), but each let one business act across the line.

- **Task assignees are members of the task's workspace.** Create, update and batch took
  `assigneeIds` straight from the request body, so a user id from another business could be put on
  a task, and that person was then notified about it. `assertAssigneesInWorkspace` in
  `src/server/tasks.ts` now checks every id against `WorkspaceMember` for the task's workspace and
  refuses the request with a 400 ("Only people in this workspace can be assigned"). Archived members
  still pass, so an old task that names a leaver can still be edited. The CSV import already did
  this.
- **Notifications to named people go to members only.** `dispatchNotification` with
  `target: { kind: "users" }` skipped every check on the grounds that being named was the
  authorisation. It now keeps only the named ids that are active members of `input.workspaceId`.
  Broadcast audiences were already built from the workspace's own roster.
- **Five API trees now belong to a module.** `workspaceAllowsPath` lets through any path no module
  owns, so a business without the module could still call the API behind it:
  - `/api/dispatch` and `/api/foreman` → **Portal** (`clients`). Dispatch's own permission already
    needs Portal, and Foreman watches client delivery.
  - `/api/curator` → **Starters**, beside `/app/settings/curator`.
  - `/api/studio` and `/api/costing` → **Labs**. `/api/costing` serves Studio's Costing tool, not
    Docs costing (that reads `/api/rate-card`, which stays shared).

  Gitwork is unrestricted, so nothing changes for it. A business on the default bundle keeps
  Dispatch and Foreman (it has Portal) and loses Studio, costing and Curator, which it was never
  meant to have.

**Not done here:** `/api/agents/pulse-scan` still runs a Pulse scan without resolving the caller's
workspace or checking billing, and Care's `supportConversation.assigneeId` is not checked against
the roster (Care's screens are hidden, §277).

Tests: `task-assignees-workspace.test.ts`, `notifications-named-members.test.ts` and a §355 case
in `workspace-modules.test.ts`.

## §362 — Two Care crons pause while Care is hidden, and the Desk's mail tab is called Mail

The ops quick wins from the §353 review. Two of the four turned out to be wrong once the code was
read, so they were left alone on purpose.

- **`care-digest` and `embed-conversations` pause while `CARE_UI_VISIBLE` is false.** The digest
  is an internal Slack post about a product nobody can open, and the embeddings are used only by
  Care's own search and reply drafts. Both routes now answer with `CARE_PAUSED_REASON` and do
  nothing. Their crontab lines stay, so they resume by themselves when the flag flips back.
  `embed-conversations` then catches up 50 conversations per workspace a run, newest first.
- **`support-sync` is NOT paused**, though the review said to. The client wiki's Support page
  (`wiki-support.ts`) and the monthly Care report emailed to clients are both built from the mail
  it brings in, so pausing it would leave clients looking at stale figures. A test fails if the
  route starts reading `CARE_UI_VISIBLE`. Course requests no longer depend on it (they come from
  the Wedge API feed, §60), and wiki Metrics has its own `analytics-snapshot` cron.
- **The Desk's Inbox tab is called Mail.** It shows Gmail and Slack, and "Inbox" now means Needs
  you only. The tab id stays `INBOX`, because the drawer remembers a person's last tab by id in
  localStorage. HQ's tab was already "Mail & calendar". My work's Inbox (the capture list, §290)
  is a different idea and was left as it is.
- **`/api/desk/reminders` stays.** The review called it dead, but §283 kept it for older iOS
  builds, and `carryOverDeskReminders` moves anything they add into My work. Delete it once the
  newest `DeskReminder.createdAt` on production is weeks old.
- **No CLAUDE.md count drift was left to fix.** The demo count was corrected in §354, and the
  1,170 test-file figure no longer appears in CLAUDE.md, ONBOARDING.md or the build checklist.

Tests: two cases in `care-crons-per-workspace.test.ts`, which now mocks the flag so its
per-workspace cases still run.

## §357 — Dispatch finds by words, reads the client timeline, and can stop at the budget

The AI second-brain quick wins from the §353 review.

- **Library search ranks before it cuts.** `searchLibrary` used to load up to 400 passages that
  matched any word, in no particular order, and rank only those. With more than 400 matches the
  best passage could be left out, and the answer changed between runs. `candidatePassages`
  (`src/server/dispatch/library.ts`) now counts how many of the words each passage holds in SQL,
  orders by that (then file and position, so ties are stable) and only then takes 400. Checked
  against a real Postgres with 600 one-word passages and one passage holding every word: the old
  query missed it, the new one returns it first every time.
- **`search_project` searches each word, not the whole phrase.** "invoice reminder copy" used to
  match only text containing that exact phrase. Tasks, meetings, wiki pages and text pages now
  match any of the words and are ranked by how many they hold (`searchTerms` in
  `src/lib/dispatch/library.ts`, which falls back to the whole query when every word is a stop
  word).
  - **Meetings** are searched in their transcript as well as title and summary.
    `listClientMeetings` takes `{ match: "any" }` for Dispatch; Portal and the MCP keep `"all"`,
    so their search still narrows as you type.
  - **Wiki pages**: the newest 150 are read, most recent first. It was the first 60 in no order.
  - **Documents** are searched in their section text, not only their title.
    `searchClientDocuments` counts word hits across a document's sections in SQL, inside the same
    visibility rule as `list_documents` (`dispatchDocumentWhere`). **Press documents store a
    .docx, not text, so only their title and summary are searched.**
- **`client_timeline` is a Dispatch tool.** The week-by-week timeline Portal shows (§142):
  what shipped, what was decided, who's waiting on whom, the next release. Built on
  `loadDeliveryTimeline`, with quiet weeks folded. Documents the asker can't open are dropped and
  contacts are named without their email address. It is last in `DISPATCH_TOOLS`, so the cached
  prefix of the earlier tools is untouched, and it is listed under Foundry in `sources.ts`.
- **An optional hard stop on the AI budget.** Settings → Dispatch → AI spend has a "Stop Dispatch
  at the budget" switch (`budgetHardStop`, off by default; also on `update_dispatch_settings` in
  the MCP). When it's on and spend reaches the budget, Dispatch says so and stops answering until
  the budget is raised or the next period starts. Checked in `runTurn` (panel, Slack, MCP and
  test runs), task drafts and small talk. **It stops Dispatch only**: Pulse, Scribe and anything
  a client sees carry on, because stopping those would break things clients rely on. If spend
  can't be read, it fails open.

Tests: `library-candidates`, `search-project-words`, `meetings-search-words`, `client-timeline`
and `budget-hard-stop`.

## §363 — Money reads Press: quotes are deals, invoices are billing

Deep bet 2 from the §353 review. Since §341 new deals are written as Press quotes and invoices,
which keep their priced lines on `metadata.pressSuiteMoney`, and Money and Projects read only
Blocks cost lines. So every new deal was invisible to Money. The rules are in
`src/lib/money-press.ts` (pure, tested); the reads are in `src/server/money.ts`.

- **A Press quote is a deal**, worth its lines before VAT, earned once. It is **won** the first
  time it is accepted, signed through DocuSeal or **invoiced** ("Invoice this quote", §340).
  Invoicing is the clearest sign it was agreed, and most quotes are agreed by email, not in
  Foundry. An undecided quote shared or sent for signature in the last 120 days is pipeline.
- **Invoices are billing, never revenue.** Money's revenue figures come from what documents
  commit to, so adding invoices would count a quote and its invoices twice. A new **Billing**
  card shows outstanding, overdue, invoiced and paid (with VAT, because that's what is owed) and
  lists unpaid invoices, overdue first. Every invoice is read whatever its age, so an old debt
  never drops out of "outstanding". Overdue follows `paymentState` (§342): from the day after
  the due date, London time. "Copy as an update" adds an outstanding line.
- **Projects**: a project can link a Press quote once it's won, and takes its budget from the
  quote's lines (`termsOf` in `projects.ts`). "Link a document" lists invoiced quotes.
- **Not counted**: credit notes are written without priced lines, so they don't reduce
  "invoiced"; an invoice written without priced lines is counted but its amount isn't known, and
  the page says how many. Suite money is in pounds.

Checked on a real Postgres: the JSON-path reads return the right rows, a business's invoice
can't mark another business's quote won, and an invoiced quote can be linked to a project.

Tests: `src/lib/__tests__/money-press.test.ts`.

## §364 — The knowledge layer: one search over what Foundry holds, by words and by meaning

Deep bet 1 from the §353 review, first phase. Dispatch searched four places four ways: a
substring match per source in `search_project`, the library's own passages, live Drive and live
Slack. pgvector held one embedding, for Care, whose screens are hidden.

- **`KnowledgeChunk`** (new table): every meeting (summary, decisions, action items, transcript),
  wiki page, Page, task and document (Blocks sections, and Press text read from the .docx) of
  every client, split into passages of about 250 words (`chunkText`, `src/lib/knowledge.ts`).
  Each passage has a full-text vector (`tsv`, English, title weighted) and, when the workspace has
  an OpenAI key, an embedding (`text-embedding-3-small`, 1536 dimensions). Both columns are
  `Unsupported(...)` in Prisma and written only by raw SQL in `src/server/knowledge/index.ts`.
- **Indexing**: the `knowledge-index` cron, every ten minutes, reads what changed per kind with a
  cursor kept as a system marker. A source is re-split only when its hash (title, text, client,
  facts) changes. Rows that share one `updatedAt`, as a bulk update leaves them, are never
  skipped: the cursor re-reads its own instant, and a page that never moves past it is read
  whole. Archived and client-less sources lose their passages; a daily sweep removes passages
  whose source was deleted outright. Up to 400 passages a run are embedded, newest first, with
  the workspace's OWN key, never another business's; embedding pauses under the Dispatch budget
  hard stop (§357). My work is never read (§291).
- **Search**: `searchKnowledge` (`src/server/knowledge/search.ts`) ranks by words (how many of the
  question's words a passage holds, then `ts_rank_cd`) and by meaning (cosine distance, at most
  0.6), merged with reciprocal rank fusion, at most two passages per source. Every query is
  bounded by workspace and the clients passed in; passages carrying prices (a priced Blocks
  section, a Press quote or invoice, or Press text naming an amount) are left out for anyone who
  can't see money.
- **Dispatch's `search_knowledge` tool**, last in `DISPATCH_TOOLS` so the cached prefix doesn't
  move, and in the whole-company chat (§346) across every client the asker can see. Documents
  are re-checked against the asker's document access. `search_project` stays for now.
- **Test questions run nightly** on what's live (`dispatch-tests` cron, 02:40), as the test's
  author while they're still a Super Admin, else the longest-standing one. Failures show in
  Super Admins' Needs you ("N Dispatch test questions are failing"). Not while the budget hard
  stop is on.
- **pgvector before the schema push.** `db push` can't create an extension, so `deploy.yml`,
  `deploy/staging-deploy.sh`, `scripts/isolation-db.sh` and `scripts/smoke-db.sh` create it first.
  Production and CI already run `pgvector/pgvector:pg17`. A local test database needs
  `postgresql-16-pgvector` installed (build checklist §4b, ONBOARDING).

**Not yet (the rest of the bet):** Slack history and Drive aren't indexed; the client fact sheet
and decisions log; one assistant across the web, Slack, the phone and the MCP. Also found and
left alone: Care's `SupportConversation.embedding` is added by raw SQL outside the Prisma schema,
so `db push` would drop it whenever it holds no data, and refuse to deploy once it does.

Checked on a real Postgres with pgvector: indexing, 150 tasks sharing one `updatedAt`, workspace
and client bounds, the private client-less meeting left out, prices hidden, archive and delete
removing passages, unchanged sources left alone, the meaning search and a second `db push`
finding nothing to change.

Tests: `knowledge.test.ts`, `search-knowledge.test.ts`, a case in `needs-you.test.ts`.

## §365 — One inbox: Needs you takes the Desk's lists, Commitments land in My work, the Desk is Today and Meetings

The third deep bet from the platform review. There were five places that said "this needs you":
Needs you, the bell, the Desk's own "Needs you today", its Tasks tab and its Alerts tab, plus a
second to-do list in Commitments and two separate ways a client learned what we were waiting on.

- **Needs you is the inbox.** Two sources join it: **Slack** (unanswered @mentions in the client
  channels you can see, from the last day, which the Desk listed with dismissals kept in the
  browser) and **Leads** (sales follow-ups you own, once due; warn once a day overdue, and a
  snoozed one comes back each extra day). Both are the person's own, so neither is read while
  viewing as someone. Slack is read with a six-second limit: a slow Slack shows as "couldn't
  check Slack", it doesn't hold up the inbox. `src/lib/needs-you.ts` (`slackItems`, `leadItems`)
  and the readers in `src/server/needs-you.ts`.
- **The Desk is Today and Meetings.** Tasks, Mail and Alerts are gone. Your work is in My work
  (your client tasks already sit there, under your own, §282), so Today's four figures open My
  work; notifications are in the bell, which already had the same "For you" list; mail is in your
  mail. Today's "Needs you today" became a peek at Needs you itself (the top four, then a link),
  and the broadcast moved from Alerts to the top of Today. A remembered tab that's gone opens on
  Today. The `/api/desk/slack`, `/mentions` and `/lead-actions` routes stay: older iOS builds and
  the demo still call them.
- **Commitments land in My work.** "Add to My work" on a suggested commitment in Needs you makes a
  My work to-do with the quote, who it was to and the link to where it was said, and marks the
  commitment done with "Moved to My work.", so it's never on two lists. Undo on a dismissal does
  the same. It's `createMyWorkItemFromCommitment` in `src/server/my-work.ts`, behind
  `POST /api/my-work/items/from-commitment`, scoped to the caller's own commitment like every
  other My work write. The Commitments page in Backstage still has its own list: Foundry for Mac
  uses it as a to-do list, so it wasn't folded in here.
- **One place for what we're waiting on from the client.** The decision: a blocked task
  (`Task.blockedReason`) is how we ask for something during delivery, and Launchpad is the setup
  checklist. Neither replaces the other: a blocked task is tied to the work it holds up, and
  Launchpad takes files and account details a task can't. What changed is where the client sees
  them: the Requests page's "Action needed" card now lists Launchpad's outstanding items under the
  blocked tasks, counted in its "waiting on you" total, with a button to Launchpad when that page
  is shared. Both wiki views; nothing new is loaded, the wiki already carried both.

Tests: Slack and lead items, their headlines, and the commitment move (own commitment only, never
in a preview, note contents, the commitment closed) in `needs-you.test.ts` and
`my-work-private.test.ts`.

## §366 — Demo Co: a demo business inside the real app, and demo seeds stay out of Gitwork's workspace

The fourth deep bet from the platform review. `/demo` is a fully mocked copy of the app; it can't
show the AI working on real data, and it drifts from the live screens. And every demo seed route
wrote invented records (a Pulse scan, a Study, DevSignal candidates, six countermarks, a proposal
for an invented client) straight into Gitwork's own workspace, where Money, Dispatch, the
knowledge index (§364) and the weekly emails read them as real.

- **Demo Co** is a real workspace marked `Workspace.isDemo` (additive column). A platform admin
  makes it from **Settings → Labs → Platform → Demo workspace**; they're added as its Super
  Admin, so it's in their business switcher, and **Open Demo Co** switches to it.
  `src/server/platform/demo-workspace.ts`, behind `GET`/`POST /api/platform/demo-workspace`
  (`requirePlatformAdmin` on both).
- **What it holds**, dated from the moment it's made: three clients with fifteen tasks (some
  yours, one overdue, two blocked on the client), two leads with a follow-up each (one overdue),
  two summarised calls with action items, two suggested commitments, the Pulse scan, the Study
  and the DevSignal candidates. `src/lib/demo-workspace-data.ts`. Every name is invented and every
  address is on an `.example` domain; it has no Slack, Google or GitHub connection, so nothing in
  it can reach a person.
- **AI**: it may use the platform's keys (`platformAiKeysAllowed`), so Dispatch can be shown. A
  customer business still never can; Demo Co is Gitwork's own, run by Gitwork.
- **Reset** deletes Demo Co and makes it again. The delete names `isDemo: true` and the demo's
  slug, so it can't reach another business, and a real business that holds `demo-co` is refused
  rather than reset.
- **Every demo seed route writes into Demo Co**: `seed-demo` (Pulse), `seed-study-demo`,
  `seed-devsignal-demo`, `seed-provenance-demo` and `seed-block-gallery`. The Pulse and Study seed
  bodies moved to `src/server/demo-seeds/` so the builder can call them. `seed-team` and
  `seed-starters-demo` stay where they were: one is Gitwork's real roster, the other the Starters
  catalogue every business gets. The buttons that call them (Provenance, Study, DevSignal, the
  gallery in Labs) say "Seeded into Demo Co" when you're in another business, instead of opening a
  link that would 404. Records the old routes already wrote into Gitwork's workspace are still
  there; this doesn't remove them.

Checked on a real Postgres with the two-business fixtures: Demo Co made with the counts above, a
second call adds a member without seeding again, Needs you in Demo Co shows the overdue follow-up
and both suggestions, accepting one makes the My work to-do and closes it, another member can't
take it, reset removes everything added during a demo (My work included), and neither other
business changes. Tests: `demo-workspace.test.ts` (every demo seed route targets Demo Co, the one
guarded delete, `.example` addresses only, the "elsewhere" answer).
## §356 — Team: a client's leads and developers as an org chart and profile cards

Dan, for Nomos: "when we assign a dev and leads I want to link all their profiles … we don't want
their socials", then "show Harry at the top, me and Syed, then Shahab, then Waqar and Fahad …
family tree like … look at the Dispatch graph in Settings".

- **A new wiki section, Team** (Overview group, `wiki-team-section.tsx`). Off until added from
  **+ Add new**, like Delivery: `ClientWiki.teamEnabled`, `PATCH /api/clients/[slug]/wiki/team`,
  and `team` in the MCP's `enable_wiki_section`. The client's link shows it only when somebody is
  on the team. The people are the ones the wiki already loads: the product team (Portal → Edit
  client → Product team) and the developers with an open placement.
- **The org chart** is drawn like the Dispatch diagram in Settings → Knowledge base: a dotted
  canvas, curved brand lines with a packet running down each, the top of the tree in the solid
  brand box. Each person hangs under who they report to on this project, from
  `ClientWiki.teamChart` (set with **Edit chart** on the page: a "reports to" picker per person
  that never offers someone's own reports), else their Staff manager when that person is on the
  team too, else the top. A loop in a saved chart is broken rather than hiding everyone in it
  (`src/lib/wiki-team-chart.ts`). A lead who is also placed appears once. On a phone the same tree
  is an indented list, since the diagram would only scroll off the side.
- **A card per person**, in chart order: the top of their public profile (§139), with the banner
  in their card's colour, photo, name, headline, location, one-liner and About. **Never their links,
  socials or share panel.**
- ⚠️ **Privacy.** The wiki is read by the client, and a public profile is off until its owner
  switches it on. So the profile's own words are used only while that page is live; otherwise the
  card is name, photo and job title (`src/lib/wiki-team-profile.ts`). Leads are Users, so their
  card reads the Staff record their membership links to, preferring the one whose profile is live
  when there are two (§121). Photos on the client's link go through the wiki's own avatar route,
  which already served both product leads and placed developers.

Schema: two additive columns on `ClientWiki` (`teamEnabled Boolean @default(false)`,
`teamChart Json?`). Tests: `src/lib/__tests__/wiki-team.test.ts`.

## §358 — Assign developers from Portal and Pipeline; deleted records stay deleted; Team as tiles

**Team tiles.** The §356 profile cards were large and wide. Each person is now a small,
near-square tile (banner, photo, name, role, where they are) in a 2 → 5 column grid, and the
whole profile opens in the house `Modal`. The chart's nodes open the same dialog instead of
scrolling. At the top of the tree, whoever leads the most people comes first, so the head of the
chart is tile 01 even before every line is set (Harry, for Nomos). Ties keep team order.

**Deleted developer records came back.** `ensureSampleCodeClearCandidates` ran on every start-up
and created a record for each roster handle in `rate-card.ts` it couldn't find. Deleting one in
Staff only lasted until the next deploy, which brought it back as a "no login" copy of someone who
already had a real record (Shahab, Waqar, Hassaan). It now seeds a new workspace only: once a
workspace has any developer record, the team is managed in Staff. Records already recreated still
need deleting once more; after that they stay deleted.

**Pipeline shows developers with a login.** A new `signedIn=1` filter on
`/api/codeclear/candidates` keeps records linked to a non-archived membership. Pipeline asks for
it, so leftovers and duplicates aren't offered for placement. List items also carry `photoUrl`
(the person's Foundry photo, else the card's) and `signedIn`, both additive for the iOS app.
Cards show the photo; the board and its menus use surface tokens instead of `bg-white`; and the
Schedule dialog is the house `Modal`.

**Assign developers.** One dialog, `src/components/codeclear/assign-developers-dialog.tsx`,
lists developers with a login, searchable by name or stack, with who's on the client first. Ticking
adds or ends just that client's placement and keeps the developer's other clients, through the same
`current-clients` route Pipeline's drag uses (`code.manage`). It opens from a person icon on each
client column in Pipeline and from **Assign developers** on Portal's Developers card, which until
now could only link to Staff.

Tests: `src/server/__tests__/developer-records.test.ts` (the filter, Pipeline asking for it, and
the seed guard), `src/lib/__tests__/wiki-team.test.ts` (root order).

## §359 — Staff → People: group by client, filter by client and login, place people from their card

The top of People grouped by Foundry role (Admins, Staff, Developers, Guests, No login) and
filtered by Department and Type, HR fields that are mostly empty for developers. Nothing grouped
by client, nothing found the no-login leftovers, and a card listed someone's clients but couldn't
change them.

- **Group by** Role (as before), **Client** or **Department** (`groupStaffBy` in
  `src/lib/staff.ts`). By client gives one heading per client, A–Z, then "Not on a client".
  Someone on two clients is under both, because the view answers "who works on what".
- **Client** and **Login** filters on the main row (`filter.client`, including `NO_CLIENT`, and
  the existing `presence`, which had no control). Department and Type moved behind **More**, which
  stays open while either is set, with Clear filters.
- **Clients** on a developer's card (`code.manage`) opens `PersonClientsDialog`: the person's
  clients as a tick-list, saved through the same `current-clients` route as Pipeline. Ticks come
  from a new `placedClientIds` on `StaffPerson` (open placements by client id), not
  `currentClients`, which also lists clients a member leads.
- One toolbar: search, Group by, Client, Login, Sort, More. On a phone, Group by takes the full
  row and the rest go two-up.

Tests: `src/lib/__tests__/staff-cards.test.ts` (grouping by client and department, the client
and login filters).

## §360 — Team tiles stay small, and a chart with no lines wraps

The §358 tiles were square and four across, so on a wide screen each was ~450px tall and mostly
empty. They're now a fixed size (`repeat(auto-fill, minmax(176px, 1fr))`, two-up on a phone),
with a shorter banner and a smaller photo, and no longer forced square.

A chart where nobody reports to anyone yet was laid out as one long row, which ran off the card
(Nomos, five people, before its lines were set). A one-level chart now wraps, and an editor sees
"Nobody reports to anyone yet. Use Edit chart to draw the lines."

## §372 — Other businesses' email gets its own sender, My work's Inbox is Unsorted, two dead tables go

Three follow-ups from the §353 review, decided by Dan on 15 Dec 2026.

- **A platform sender for other businesses.** A business that hasn't set up its own Resend or
  SMTP sender (Settings → Integrations → Email) used to send through Gitwork's own Gmail, as
  "Acme via Foundry" (§273). `platformSender()` in `src/server/email.ts` reads Foundry's own
  sending account from the environment: `PLATFORM_EMAIL_FROM` plus either
  `PLATFORM_EMAIL_RESEND_API_KEY` or `PLATFORM_SMTP_HOST`/`_PORT`/`_USER`/`_PASSWORD`. When it is
  set, every other business's mail, and a sign-up's mail before the business exists, goes through
  it as "Acme via Foundry" <the platform address>. Gitwork's own mail stays on `SMTP_*`. Until it
  is set, nothing changes, and the Platform console's Email fact says "Gitwork's mailbox (set the
  platform sender)" so it is visible. `deploy.yml` syncs the Resend key and the from address from
  GitHub Actions secrets of the same names. Tests in `email-smtp.test.ts`.
- **My work's Inbox is called Unsorted.** Needs you is the only inbox (§365). Only the label
  changed: the view is still `kind: "inbox"` in code and URLs, so links and saved views keep
  working. The empty state reads "Nothing unsorted."
- **ChannelToken and CustomerIdentity can be dropped.** CustomerIdentity had no code at all.
  ChannelToken was only read (Care's connection list and sync included it, to show a connected
  address from an OAuth token), and nothing has written one since the OAuth connector went. The
  reads are gone; a connection's address now comes only from its own config.
  `scripts/drop-dormant-tables.sh` shows the row counts, snapshots both tables with `pg_dump` and
  drops them in one transaction, on the VPS, by hand: `db push` refuses drops (CLAUDE.md §2). The
  models stay in the schema until that has run; then a follow-up PR removes them.
- **Not dropped, and why.** `WikiSheet`, `WikiSheetRow` and `WikiSheetFile` are not unused, which
  the review got wrong: Board cards moved from Sheets (§127) show their images through
  `/api/wiki/files/<key>`, which reads `WikiSheetFile`, and the MCP's sheets-to-board tools still
  read the sheets. `DeskReminder` stays while older iOS builds still write it; check the newest
  row's `createdAt` on production before removing its routes.
- **Agent worktrees are out of the type check and git.** `.claude/worktrees/` (one checkout per
  Claude Code agent) is now in `.gitignore` and `tsconfig.json`'s `exclude`, so `tsc` in the main
  checkout no longer type-checks every agent's copy.

## §371 — Dispatch gets its own page, and the old /app addresses are config redirects

Two tidy-ups from the platform review.

**Dispatch's page.** Its switch and AI spend, knowledge base (§244, §288), library (§245, §303) and
Tune Dispatch (§304 to §325) were four tabs on a Settings row (§250). They are now one page:

- **`/app/dispatch`** opens on **Settings** (the switch, the budget and spend, the Anthropic Admin
  key, Slack's week); **`/knowledge`**, **`/library`** and **`/tuning`** are the other three tabs,
  each its own URL, drawn as the Settings rail's segmented control (it wraps on a phone). An "Ask
  Dispatch" button beside the tabs opens the panel. There is no full-page chat to give a tab to:
  the assistant is the panel every page opens, and this page is where it's set up. `?view=tests`
  on Tuning opens on Test questions. The tabs and their URLs are one list in
  `src/lib/dispatch/page.ts`; the panels themselves didn't move (`src/components/settings/`).
- **Who sees it: Super Admins, as before.** The page reads the role live from the database, as
  the Settings row did, and shows a "Super Admins only" card to anyone else. At the gate it's
  Portal's, in `MODULE_PATHS` and in the workspace-module map: Dispatch reads the client book, its
  own permission needs Portal (`tool-modules.ts`) and `/api/dispatch` was already Portal's (§355).
  That keeps a guest, or a developer without Portal, off it before the page is reached.
- **No sidebar item.** The sidebar is products only (§40) and Dispatch is a feature. It's reached
  from where people already looked: the **Settings rail keeps its Dispatch row**, now a link out
  (`linkOut` on a rail entry), because that row exists precisely so it could be found (§250); the
  **AI spend card** in the sidebar footer; a **cog in the Dispatch panel's header** (Super Admins,
  not in the demo); and **⌘K** ("Dispatch", Super Admins in a business with Portal). CLAUDE.md §4a
  now says how a feature that needs a whole page is placed (My work, Money, this).
- **Old links still land.** `/app/settings/dispatch`, `/knowledge`, `/library` and `/tuning`
  redirect to the new tabs in `next.config.ts`, query string included (an old `?tab=library` on
  the knowledge base still ends on the Library). The Settings page no longer opens them itself.
  Every link in the app now names the new place: Needs you's review item and its failing-tests item
  (which opens on Test questions), the AI spend card, the knowledge sources' "connect at" links, and
  the knowledge base's own Library hop. No Slack message, email or MCP tool linked to the old URLs;
  their text ("Settings → Dispatch", "Settings → Knowledge base → Figma") now says "Dispatch →
  Settings" and "Dispatch → Knowledge base → Figma", including what Dispatch tells someone when the
  budget stops it and the budget alert's body. Snoozed Needs you items keep their fingerprints.

**The redirect stubs.** 25 of the 90 pages under `/app` did nothing but call `redirect()`. 20 are
now `next.config.ts` redirects (`LEGACY_APP_REDIRECTS`) and their files are gone; 5 stay.

| Old path | Lands on | Now | Why |
|---|---|---|---|
| `/app/settings` | `/app/settings/account` | config | plain |
| `/app/account-settings` | `/app/settings/account` | config | plain |
| `/app/team` | `/app/settings/people` | config | was two hops, via `/app/settings/team` |
| `/app/clients` | `/app/portal` | config | plain |
| `/app/clients/[slug]` | `/app/portal/[slug]` | config | plain |
| `/app/proposals` | `/app/docs` | config | plain |
| `/app/proposals/[id]` | `/app/docs/[id]` | config | plain |
| `/app/proposals/[id]/preview` | `/app/docs/[id]/preview` | config | plain |
| `/app/proposals/[id]/print` | `/app/docs/[id]/print` | config | plain |
| `/app/code` | `/app/staff` | config | its stale "Code" link-preview image went with it |
| `/app/staff/hiring` | `/app/staff/hiring/pipeline` | config | Hiring opens on Pipeline |
| `/app/codeclear` | `/app/staff/hiring/pipeline` | config | was two hops, via `/app/staff/hiring` |
| `/app/codeclear/pipeline` | `/app/staff/hiring/pipeline` | config | query-preserving stub (§87.1); config keeps the query too |
| `/app/codeclear/candidates` | `/app/staff/developers` | config | as above |
| `/app/codeclear/candidates/[id]` | `/app/staff/hiring/candidates/[id]` | config | as above |
| `/app/codeclear/devsignal` | `/app/staff/hiring/devsignal` | config | as above |
| `/app/codeclear/devsignal/[assessmentId]` | `/app/staff/hiring/devsignal/[id]` | config | as above |
| `/app/codeclear/devsignal/challenges`, `/model`, `/notice` | the same names under `/app/staff/hiring/devsignal` | config | one rule with the assessment's: the names didn't change |
| `/app/codeclear/archived` | `/app/staff?view=archived` | **stub** | its target has its own query; the stub appends the old link's, a config merge would let the target's win |
| `/app/messages/[id]` | `/app/messages?open=[id]` | **stub** | not a legacy path: every notification links here, and it turns the id into a query |
| `/app/support` | Care's section for `?client=&tab=&panel=` | **stub** | translates the query, not copies it (§42.16); Care is hidden, so it ends on HQ (§277) |
| `/app/support/[...rest]` | as above | **stub** | as above |
| `/app/support/reports/[reportId]` | `/app/care/reports/[id]` | **stub** | translates the query too |

What a config redirect is, against the stub it replaced: also 307 (`permanent: false`, as
`redirect()` was), so nothing is cached for good; the query string is carried across, where 11 of
these stubs dropped it; nothing renders, so there's no server render per hit. It runs before the
middleware, so the old path itself is never gated: it only sends you on, and the new page is gated
exactly as before. Signed out, sign-in now returns you to the new address. Next's matching is
case-insensitive, so `/app/Clients` now redirects too, where it was a 404.

Kept on purpose: `MODULE_PATHS` and the workspace-module map still list the legacy prefixes (they
gate the stubs that remain, and would gate any that came back); `src/server/proof.ts`'s absolute
`/app/proof?…` URLs are a real page, untouched. **Nothing was deleted without a redirect in its
place**: a link shared with a client lives for years, and every one of these could be in a Slack
message, an email or a bookmark. Not done: the Settings page's own section aliases
(`/app/settings/team`, `/roles`, `/branding`, `/content`, `/connected-apps`, `/agents-checks`,
`/analytics`) are still `redirect()` calls inside its dynamic page, and still drop the query; they
were never page files, and moving them is a separate change. Internal links that used a legacy path
(the Docs sign-off card, the old Code widget, a Slack-token prompt) now use the canonical one.

Checked: `src/__tests__/legacy-app-redirects.test.ts` reads `next.config.ts`'s own list and checks
every old path lands on its canonical page with its query string, in one hop, on a page that exists,
with nothing left at the old path, no rule shadowed by an earlier one, and the same module gate as
before (or a narrower one: `/app/codeclear` and its candidates were Staff's and land in Hiring, as
their stubs did). The same list was loaded through Next's own config loader and run through Next's
own matcher (`getPathMatch` and `prepareDestination`): a repeated query parameter survives, an
unmatched path is left alone. `src/lib/dispatch/__tests__/page.test.ts` covers which URL opens which
tab and fails if anything in `src` links to the old Settings tabs; `module-gate.test.ts`,
`settings-rail.test.ts`, `needs-you.test.ts`, `demo-href.test.ts`, `workspace-modules.test.ts`,
`legacy-redirect.test.ts`, `staff.test.ts` and `page-title-wiring.test.ts` were updated to match.
Not seen in a browser: `/app/dispatch` is behind sign-in and there is no staging. To check by hand,
as a Super Admin at 390px, 768px and 1280px: the four tabs wrap without clipping and "Ask Dispatch"
drops under them on a phone; each tab's panel loads; the Settings rail's Dispatch row, the AI spend
card, the panel's cog and ⌘K "Dispatch" all open the page; `/app/settings/tuning?view=tests` lands
on Tuning's Test questions; and as an Admin, `/app/dispatch` shows the "Super Admins only" card.

## §368 — No side doors: one workspace gate for every way in, seat limits enforced, and a business can be suspended

The billing gate (§272) lived in `requireAuthedUser`, so it covered the browser, the iOS app and
workspace API keys, and nothing else. A lapsed business carried on as normal through the MCP,
Slack, Dispatch and `/api/agents/pulse-scan`, and that route ran every caller's scan as Gitwork,
with Gitwork's GitHub token. A plan's seat limit was shown in Settings → Billing and enforced
nowhere. And there was no way to stop a business at all.

**One gate.** `src/lib/workspace-gate.ts` holds the rule (pure) and
`src/server/workspaces/gate.ts` the server side: `assertWorkspaceUsable(workspaceId, { use })`,
`workspaceRefusal` (the same, as a sentence for Slack) and `assertRequestUsable` (the per-request
form `requireAuthedUser` and the Foundry OS phone routes use, with the state already read
alongside the membership). The answer, in order:

1. **Gitwork** is never refused, whatever its columns say.
2. **Suspended**: refused for everything, reads included (403). Only `/api/auth` (signing in and
   out) still works. Billing is refused too: lifting a suspension is a platform admin's decision,
   not something a card can undo.
3. **Read-only for billing** (a lapsed trial, a cancelled plan, overdue past grace, as §272):
   reads work and writes are refused (402). It may still pay (`/api/billing`), sign in and out,
   change its own account and take people out of the team, as before. Billing only refuses while
   Stripe is set up.

Who calls it: `requireAuthedUser` (browser, iOS, workspace API keys); `/api/mcp` on every request
and `handleToolCall` on every tool call, where a tool that only reads (`mcpToolUse` in
`tool-modules.ts`: `list_`, `get_`, `read_`, `find_` and a short named list) stays open to a
read-only business and every other tool is a write, a new one included; Slack events, slash
commands and interactivity, which answer a lapsed or suspended business with one plain line (the
events handler in the thread, commands as an ephemeral reply; interactivity drops the click);
Dispatch's `runTurn` and `draftTaskField`, where the panel, Slack, the MCP's `ask_dispatch` and
test runs all meet, so an answer that costs AI money is refused before the model is called; the
Foundry OS routes (`withOsActor`); and `/api/agents/pulse-scan`.

**The Pulse agent route** now resolves its caller like every other route: a workspace key acts as
its creator inside its own business, a person needs `pulse.manage`, and the env `API_KEY` (no
person behind it) is still Gitwork, so `scripts/pulse-gate.mjs` works unchanged. The route is in
Pulse's `apiPrefixes`, so a business without Pulse is refused, and the scan uses that business's
own GitHub token (§353) and check settings. It still persists nothing. The MCP's quick
`pulse_scan` passes the business's check settings too.

**Seat limits.** `src/server/billing/seats.ts`: `countActiveSeats` counts every active member,
guests included (`...ACTIVE_MEMBER` and nothing else), and is now the one count behind Settings →
Billing, the Stripe seat sync and the limit. Gitwork, a business with no plan and a plan with no
`seatLimit` are unlimited. Checked before creating an invite (so nobody is sent a link that can't
work), accepting one signed in or with a new password, a business Google sign-in that would make a
new member, Settings → People's direct add, restoring an archived member and reinstating a removed
one. The refusal is a 409 that says the plan's seats are all in use and to archive someone or ask
Foundry support; an invite page shows its own line for it (`seats_full`).

**Suspend a business.** Two additive columns, `Workspace.suspendedAt` and `suspendedReason`.
Platform console → a business → **Suspend business** asks for a reason (only platform admins see
it) and confirms in a modal; **Lift suspension** confirms too. Both write an audit entry
(`platform.workspace.suspended` / `unsuspended`). `PUT /api/platform/workspaces/[id]/suspension`,
`requirePlatformAdmin`, rules in `planSuspension`: Gitwork is refused outright, Demo Co needs an
extra tick so it can't be suspended by accident, and a second click is a no-op. A suspended
business shows a Suspended badge in the list. Its members see one plain page in place of `/app`
("This business is suspended", contact Foundry support, never the reason), with Sign out and a
button for any other business they belong to. Scheduled work skips it: `forEachWorkspace`, the
job queue's claim, Curator, Foreman, the docs backup reconcile, Pulse monitors, wiki uptime
monitors, Jira syncs, CRM lead syncs, AI search runs and the HR digest. `/demo` mirrors the
controls.

**Left out, on purpose or for now.**

- Public token pages (`/docs/[token]`, the client wiki, the client intake API and the like) are
  not gated: they are the business's clients' view, and the billing gate never covered them
  either. A suspended business's shared links keep working until someone decides otherwise.
- Crons that don't go through `forEachWorkspace` or the queue and weren't listed above
  (commitment sync, countermark rechecks, AI budget checks, library refresh, the availability
  digest, task auto-archive, absence cover, the Big Wedge jobs, which are Gitwork's) still run for
  a suspended business. None of them sends anything to a suspended business's clients.
- The seat check is not atomic: two people accepting the last seat in the same instant can both
  get in. One seat over at worst, visible in Settings → Billing.
- A business Google sign-in that adds a member doesn't queue a Stripe seat sync (it didn't
  before either; importing billing there risks an import cycle through `auth.ts`).
- A refused Slack button click is logged and dropped rather than answered.

Checked on a real Postgres with the two-business fixtures (`tests/isolation/workspace-gate.test.ts`,
run with `npm run test:isolation`): as business B, suspended is refused on the browser path, a
workspace API key, every MCP tool, Slack, Dispatch's turn and the Pulse agent route; lapsed keeps
its reads and its billing route and is refused writes on each; Gitwork with the same columns set is
refused nowhere; `forEachWorkspace` skips B and still runs Gitwork; a full plan refuses an invite
and never limits Gitwork; suspending Gitwork or without a reason is refused, and both directions
write an audit entry. The whole isolation suite still reports no leaks. Tests:
`src/lib/__tests__/workspace-gate.test.ts` (the rule, `planSuspension`, `seatLimitRefusal`),
`src/server/billing/__tests__/seats.test.ts` (the count), `billing-gate.test.ts` (suspended
through `requireAuthedUser`), and `src/server/__tests__/workspace-gate-entry-points.test.ts`,
which fails if any entry point above, any member-adding path or any listed cron stops calling
its check.

## §369 — Isolation tests that prove writes, and a business can be exported and deleted

From the platform review: "The isolation tests are weaker than they look. They send empty write
bodies, so they don't prove that writes are blocked", and "No way to suspend, export or delete a
business". This covers the tests, export and delete. Suspension is separate work.

**Writes carry real bodies.** The suite sent `{}` to every write, so any route that validates its
body before it checks whose row it is answered 400 (`rejected`), and that proved nothing. Now:

- `tests/isolation/bodies.ts` holds a realistic body for every write whose path names the other
  business's row (63 routes): JSON, a multipart form (the image uploads, with a real PNG) or
  raw bytes (the Press `.docx` PUT). Ids in a body point at the other business's records too, so
  "assign my task to their person" is attacked as well as "edit their task".
- Fixture ids are cuid-shaped (`cisoa…`, `cisob…`), because Zod's `cuid()` refused the old
  `iso-a-…` ids before any check ran.
- `routes.test.ts` now fails if any write ends `rejected` or `error` (`UNPROVEN_WRITE_CEILING = 0`).
  **A new write route needs a body in `bodies.ts`**, or the suite fails and says so.
- `tests/isolation/writes.test.ts` is the stronger check for the main writes: tasks (create,
  update, batch create, edit and delete, assign), clients, documents and the Press file, comments,
  wiki pages and Pages, meetings and their action items, My work, Needs you, monitors, releases,
  requests, the Dispatch library, expenses, commitments and Dispatch proposals. Each case attacks in both directions,
  requires a refusal and reads the target rows straight from the database to prove they didn't
  change. Then the owner sends **the same body** at their own row and it must work and change it,
  so a refusal can't come from a broken body. 37 cases, about 20 seconds.

**What it found.** Two real cross-business writes, both fixed in `src/server/meetings.ts`:

- `reassignMeetingClient` moved a meeting onto any client id, including another business's, and
  that business's client page then listed the call. It now checks the client is in the meeting's
  own workspace.
- `linkActionItemTask` linked a meeting's action item to any task id. It now checks the task is
  in the same workspace.

Both answer 404, like a record that doesn't exist. Also `updateDeskReminder` threw a plain `Error`
for a reminder that isn't yours, which answered 500; it throws `NotFoundError` now (404).

**Export a business.** **Settings → Labs → Platform → a business → Data → Download export**, or
`GET /api/platform/workspaces/[id]/export` (platform admins). A zip, streamed and read 500 rows at
a time, so memory stays flat:

- `data/<Model>.jsonl` for every table with the business's rows, `files/<Model>/<id>/<field>.<ext>`
  for stored bytes (Press documents, receipts and other stored files), referenced from the row, `people.jsonl`
  (the members' names and emails, archived members included) and `manifest.json` (counts, and what
  was left out and why).
- **Which tables** comes from the Prisma schema itself (`src/server/platform/workspace-scope.ts`):
  a model is the business's if it has a `workspaceId`, or a required relation to a model that is.
  A few loose parent ids (no relation in the schema) and 17 models that aren't business data
  (User, OAuth, caches, Plans) are listed with a reason each. **A test fails if a new model is
  neither scoped nor listed**, so a new table can't be missed silently.
- **Secrets are left out**: any column named like a token, secret, password, hash, key or
  credential, plus a named list (bank details, wiki share tokens, monitor headers, connector
  config, HR's encrypted payload). A test fails if a new secret-looking column is in neither list.
  Caches and embeddings that can be rebuilt are skipped. Nothing from another business goes in.
- Each download writes `platform.workspace.exported` to the business's activity.

**Delete a business.** Same Data section, or `GET` (what would go, and whether it may) and `POST
{ confirmSlug }` on `/api/platform/workspaces/[id]/delete`.

- Refused for Gitwork's workspace and for Demo Co (it has its own reset, §366). Refused until there
  is an export from the last 24 hours. If `Workspace.suspendedAt` is in the schema, the business
  must be suspended first as well; this is read from the schema, so it starts to apply when the
  suspension work lands, with no change here.
- The button opens the house `Modal`, where the business's slug has to be typed.
- `platform.workspace.deleted` is written to **Gitwork's own activity** before anything is
  deleted, with the counts, and marked done afterwards. A failure writes
  `platform.workspace.delete_failed`.
- Every row goes in **one transaction**, children before parents, in an order worked out from the
  schema. People keep their accounts, since one person can belong to several businesses; their
  membership of this business goes.

Checked on `foundry_isolation`: `tests/isolation/business-data.test.ts` exports business B and
compares every table's line count with the database, finds the `.docx` in the zip, and finds
nothing of A's and no secret; then deletes B and counts every table before and after (through the
schema, through raw SQL over every `workspaceId` column, and by the ids B had). B ends empty, A is
unchanged apart from the one audit row, and a person in both keeps their account and their A
membership. Removing one model from the delete makes it fail. Unit tests:
`src/server/platform/__tests__/workspace-scope.test.ts`.

## §367 — Demo data names nobody real, old demo records can be cleared, and the Docs demo shows Press

Three pieces of the demo work that §354 and §366 left open.

**The demo seeds were scrubbed of real-looking names.** The Pulse seed scanned "Estato" at
`estato-hq/estato-platform`, the DevSignal candidates had plain GitHub handles a real account
could hold (every candidate card links to `github.com/<handle>`), the block gallery was signed by
Dan with his own address, and the provenance scenarios used repo owners that could exist. Now:

- Pulse scans **Keyhaven** at `keyhaven-demo/keyhaven-platform`, on `keyhaven.example`.
- Every DevSignal handle starts `demo-`, and every candidate address is on `example.com`
  (`devSignalDemoEmail`).
- Every provenance repo owner ends `-demo`. The block gallery is from Alex Rivera at
  `alex@demo-co.example`. The demo Staff card's `githubHandle` is `octocat`.
- `prisma/seed-demo.ts` is gone. It was a stale CLI copy of the Pulse seed that still wrote
  Estato into the `gitwork` workspace.
- `demo-no-real-clients.test.ts` now reads the seed files and the `seed-*` routes too: no banned
  name, no "estato", no Dan; every email on `.example` or `example.com`; every site on `.example`
  (gitwork.co.uk and youtube.com are the two allowed exceptions); DevSignal handles start `demo-`;
  Pulse and provenance repo owners end `-demo`.

The seeds now export the values that identify their rows (`PULSE_DEMO_SCAN`, `STUDY_DEMO`,
`DEVSIGNAL_DEMO_CANDIDATES`, `PROVENANCE_DEMO_SCAN_VERSION`, `PROVENANCE_DEMO_ISSUER`,
`BLOCK_GALLERY_CLIENT`), so the cleanup below reads them rather than copying them. A Demo Co made
before this still holds the old names until someone presses **Reset**.

**Old demo data can be cleared out of real businesses.** §366 stopped the seeds writing into
Gitwork's workspace but left behind what they had already written. **Settings → Labs → Platform →
Demo workspace → Look for old demo data** lists it: per kind, a count and the names, and which
business it's in. **Remove these** asks again in the house `Modal`, then deletes exactly that list.

- `src/server/platform/demo-cleanup.ts`, behind `GET`/`POST /api/platform/demo-workspace/leftovers`
  (`requirePlatformAdmin` on both).
- A row matches only by exact equality on every field of a seed's fingerprint: the Pulse scan's
  project, repo, scan version and score; the provenance scans' project name and scan version; the
  countermarks' issuer and scan version; the Study's title and problem statement; each candidate's
  handle, name, email and `EXTERNAL` origin; the gallery's title, client and `PROPOSAL` type. There
  is no `contains`, no prefix and no case folding, so a real Estato scan, a real person called
  Amara Okafor or a real proposal for Northwind doesn't match.
- The pre-§367 values (Estato and the old handles) are frozen in `demo-cleanup-legacy.ts`, checked
  against every commit that touched the seeds. That one file is exempt from the ban-list test,
  because finding those rows is its only job.
- Demo Co is never touched: the query and every delete exclude `isDemo` workspaces.
- The preview returns a key (a hash of the matched ids). The delete recomputes the list and
  refuses with 409 if it changed since the preview, so what was shown is what goes. Child rows
  (scan checks, Study sessions, DevSignal assessments, document sections) go by their cascades;
  countermarks are deleted first because their `scanId` is loose.
- One audit entry per business, `platform.demo.leftovers_removed`, with what was removed by kind
  and name. The Platform console's activity list reads it.

Checked on a scratch Postgres with the old seeds run into "Gitwork", a stray Estato scan in a
second business, and Demo Co made and given the old Pulse and provenance seeds too. The preview
found 31 rows: the Pulse scan in each business, 6 provenance scans, 7 countermarks, the Study, 14
candidates and the gallery. A stale key was refused and nothing removed. The delete then removed
those 31; in Gitwork, 353 scan checks, 14 assessments and 38 gallery sections went with them. These stayed: an Estato
scan with another scan version, a "Northwind Ledger" scan, a countermark issued as "Gitwork", a
Study with the same title and a different problem, an Amara Okafor with another handle, an
`INTERNAL` candidate with a demo handle, and a proposal for Northwind with the gallery's title.
Demo Co's rows were all still there. Two audit entries were written, and a second look found
nothing. Tests: `src/server/platform/__tests__/demo-cleanup.test.ts` (fingerprints come from the
seeds, exact matching and its near misses, the key, and source guards: no fuzzy operator, every
delete scoped by id, `isDemo` and fingerprint, no workspace delete, the key checked first).

**The Docs demo shows Press.** `/demo/docs` listed six Blocks documents and nothing made in Press,
though Press is where documents are made now (§341).

- The library has six Press examples: a proposal for Cadenza, a quote, three invoices (due,
  overdue, paid) and a master services agreement. Each is a real .docx in `public/demo/press/`,
  written by the real business-suite builder from the fixtures in `src/lib/demo/demo-press.ts`
  (`npx tsx scripts/build-demo-press.ts`; run it when a fixture or a suite template changes).
  The placeholders a writer would fill in are filled in, apart from bank details, which stay
  `[Sort code]` as they would for a business that hasn't set them. The embedded fonts are taken
  out of the demo copies (200KB of each file); the viewer draws the same families from the web.
- The issuer is Demo Co on `demo-co.example`, not Gitwork: Gitwork's letterhead carries its real
  company and VAT numbers, and these are invented invoices.
- A Press card opens `/demo/docs/press/[id]`: the document drawn by the same read-only viewer the
  client gets on a share link (`PressShareViewer`, §338), with the real engagement panel beside
  it reading fixture tracking (views, reading per page, links clicked), and a Download .docx
  button. Before, a Press card's link was read as a document called "press".
- **New document** above the library opens the real gallery as an Admin sees it, business suite
  included, since the demo's viewer is a developer. Creating is refused with a message that says
  the demo doesn't make documents, because the real gallery opens the new one in the app.
- The fixtures' dates are fixed, because the pages inside the files are. INV-2026-014 shows as due
  until 7 January 2027 and as overdue after that.

Checked: `demo-press.test.ts` holds each fixture's title to what the builder calls it, each file to
its number and client, every address and link in the files to `.example`, no bank details
invented and no fonts embedded, invoice totals to the figure in the file, and the panel's pages
and links to each other. The pages were counted in the viewer itself, since that is what the share
tracker keys on (proposal 4, quote 2, each invoice 1, MSA 6; LibreOffice lays the proposal out in
3), and the fixtures follow it. In a browser against `next dev` (headless Chrome): the library
shows the six cards with Due, Overdue and Paid badges; a Press card opens its page; every example
draws; the gallery opens with the suite and creating says the demo doesn't make documents; and at
390px the page scrolls in `<main>` with nothing wider than the screen.

Left out: the mock demo's own pages still use domains such as `fairwaynine.co.uk` and
`northwind.co` for its invented clients (about 70 uses). They name nobody real but aren't reserved
domains; moving them to `.example` is a separate sweep. The white-label `?client=` brand doesn't
reach inside the Press files, which always say Demo Co.

## §370 — Credit notes come off Billing, Care's embedding column is in the schema, /pulse-overview goes, and the Mac's to-dos are My work

Four day-to-day fixes from the platform review.

**Credit notes count in Money.** §363 left them out because they were written without lines. A
credit note now carries its money on `metadata.pressSuiteMoney`, like an invoice, and names the
invoice it credits (`pressSuiteFrom`).

- "Credit note" on an invoice (Press toolbar, `/api/documents/[id]/suite-follow-up`, the MCP's
  `create_press_follow_up`) opens a dialog of the invoice's lines: tick the ones being credited
  and change a quantity or price. Without a choice it credits every line.
- Billing (`summariseBilling` in `src/lib/money-press.ts`) takes credits off "invoiced" (never
  below nothing) and off the credited invoice's outstanding, oldest first, never more than the
  invoice. An invoice credited in full drops out of outstanding and overdue. A credit against a
  paid invoice comes off invoiced, not off paid. Open rows show "£x credited".
- An old credit note with no lines still isn't counted, and "How this is worked out" says how
  many there are. A credit note whose invoice is gone or unpriced takes nothing.

Checked on a scratch Postgres: Money's JSON-path read returns credit notes alongside invoices
and quotes, and not an archived one, a letter or another business's.

**Care's embedding column is declared.** `SupportConversation.embedding` was added by hand in
`bootstrap.ts` and missing from `schema.prisma`, so `prisma db push` saw a column to drop: with
rows in it the push refused, which blocks every later schema change. It's now
`Unsupported("vector(1536)")?`, as `KnowledgeChunk` already does.

- **The HNSW index is gone, on purpose.** Prisma can't declare one, and a push drops an index it
  doesn't know. Declaring it as a plain `@@index` passes a diff but makes a btree on a fresh
  database, and a btree refuses vectors this size, so every insert would fail. The only query
  (`findSimilarReplied`) filters to one client before it compares, so scanning that client's
  rows is enough, and `KnowledgeChunk` has no vector index either. Add one by hand later only with a
  migration that Prisma is told about.
- Two other bootstrap indexes were outside the schema, so each deploy dropped them and each boot
  made them again: `DocumentCounter_workspaceId_idx` (the schema's `[workspaceId, documentType]`
  index already covers it) is no longer made, and `PulseScan_triggeredByUserId_idx` is declared.
- Checked on a scratch Postgres loaded like production: the old schema's push refused ("5
  non-null values"); the new one dropped only the HNSW and DocumentCounter indexes, kept all five
  embeddings, needed no `--accept-data-loss`, and a second diff was empty, also after bootstrap
  ran again. A fresh database diffs empty too.

**`/pulse-overview` is a 308 to `/production-ready`** (`next.config.ts`, anything under it too).
The page, its layout, its OG image and its link test are deleted; no component was only its own
(`src/components/pulse/pulse-overview.tsx` is the in-app Pulse overview and stays). `'self'`
stays in `/embed/pulse`'s `frame-ancestors`, because `/app/pulse/embed` and `/demo/pulse-embed`
preview it on the same origin. The advertised-count test reads `/production-ready`, the embed and
the login page instead, and `robots-sitemap.test.ts` checks the redirect.

**Foundry for Mac's to-do list is My work.** The Mac uses `/api/backstage/commitments*`, which
kept to-dos in `Commitment`, so a to-do had two homes. The routes are unchanged (same paths, same
fields, same response shapes, docs/commitments.md) and now read and write My work through
`src/server/my-work.ts`, translated by `src/lib/my-work/mac-todo.ts` (pure, tested).

- A to-do is a `MyWorkItem`; a list is a `MyWorkList`. What My work has no column for (tags,
  priority, when, evening, someday, reminder, checklist, who it's for, the Mac's own repeat rule,
  the exact due time, where a suggestion came from) is kept on a new `extras Json?` on each.
  `dueAt` becomes the UTC day, as Commitments always counted days; the time is kept until the day
  is changed on the web. A rule My work has (daily, weekdays, weekly, monthly) is also its repeat.
- Suggestions stay in `Commitment`. Accepting one, on the Mac or on the web, makes a My work item
  with the **same id** and marks the suggestion "Moved to My work.", so the next read still
  recognises it. `GET` merges My work's to-dos with the suggestions; moved rows are hidden.
- **The move is one-off and idempotent, on first read**: `carryOverCommitmentTodos` runs at the
  start of `loadMyWork` and of every Commitments route. It copies the caller's open, done and
  hand-typed dismissed to-dos and their lists with the same ids (`createMany`, `skipDuplicates`),
  then marks the to-dos moved and archives the lists, in one transaction, 500 at a time. No
  script to run.
- A web edit keeps the Mac's copy honest: a new day drops the exact time, a new repeat replaces
  the rule, and ticking off a to-do with a Mac-only rule ("every:3:day") adds the next the Mac's
  way. Deleting a list from the Mac now deletes it in My work (its to-dos stay, with no list);
  the response is still `{ archived: true }`.
- A guest or a "view as" preview has no My work, so for them the routes keep Commitments' own
  tables (`usesMyWork`). Every Mac function refuses both anyway.
- The web's Commitments page shows a count and **Open My work** instead of a second list, and
  "Add to my list" reads **Add to My work**.
- **Privacy (§291) holds.** Only `src/server/my-work.ts` touches the tables. The Commitments
  routes are added to the importers allowed by `my-work-private.test.ts`, deliberately: they are
  the owner's own way in, behind `commitmentsUser`. `commitments.ts` does not import My work.

Checked on a scratch Postgres: two moves in a row copy once; another person's rows are untouched;
`GET` returns moved to-dos with their tags, checklist, list and exact time; completing a weekly
to-do adds next week's with its checklist unticked; accepting a suggestion keeps its quote and
id; a web day change drops the stored time; deleting a list leaves its to-dos.

Tests: `src/lib/__tests__/money-press.test.ts`, `src/server/documents/__tests__/press-suite-follow-up.test.ts`,
`src/app/__tests__/robots-sitemap.test.ts`, `src/lib/my-work/__tests__/mac-todo.test.ts`,
`src/server/__tests__/my-work-private.test.ts`.

## §361 — A second lead on the Team chart, developers in Edit client, and an Add list that isn't cut off

- **Someone can answer to two people.** The chart editor has an **Also reports to** column beside
  Reports to. The person still sits under their first lead; the second is a dashed line, with no
  packet, so the main line reads first. A phone's list says "Also reports to …". Stored in the same
  `ClientWiki.teamChart` as `{ "+childKey": parentKey }` (`ALSO_PREFIX`), so existing charts and the
  route's shape are unchanged; `teamAlsoParents` drops a second lead that is the person, their
  first lead, someone below them, off the team, or set on someone at the top.
- **Developers in Edit client.** The rail's Product team section is now **Team**: leads as before,
  and, for `code.manage`, the same developer tick-list as Assign developers
  (`AssignDevelopersPanel`, split out of the dialog with `useAssignDevelopers`). It places people
  as you tick, not on Save, so it never disagrees with Staff and Pipeline; the heading says so.
- **The Product team Add list opens in place.** It was an absolute popover that the dialog's
  right edge cut off once the chips pushed Add over there. It now opens under the chips, on
  surface tokens rather than `bg-white`.

Tests: `src/lib/__tests__/wiki-team.test.ts` (reading a second lead, placing under the first, the
five cases that are ignored).

## §375 — One assistant brain: the phone shares Dispatch's memory and search, and search_project is retired

Dispatch, the Foundry OS phone assistant and the MCP were three assistants with three memories of
a person and three ways to look things up. They now share one of each. Approvals were looked at
too and left as two records, for the reasons below.

**One memory.** The phone's memory routes (`GET/POST /api/os/v1/memories`,
`DELETE /api/os/v1/memories/{id}`) keep their contract but read and write the person's
`DispatchMemory` rows, scoped by user and business, through `src/server/dispatch/assistant/memory.ts`.

- The phone assistant's `remember` saves there, and it gains `forget`, the same as Dispatch's.
  Its system prompt still lists what the person asked it to remember, now the same list the
  Dispatch panel shows under the bookmark.
- Dispatch's rules apply everywhere: at most 30 notes, each cut to 300 characters. New since this
  section, every note loses its credentials first (`redactSecrets`, the same rules Dispatch's
  output uses), because a note is read into every later chat. A full list is a 409 on the phone,
  an empty note a 400, and the same note again returns the one already kept.
- **The phone's old notes move across once, on the person's first read** (`carryOverOsMemories`).
  In one transaction it deletes that person's `OsMemory` rows in that business, cleans them like
  a new note, drops any already kept (case and spacing ignored) and copies the rest with their
  dates. Two first reads at once: the second finds the rows already gone and rolls back, so
  nothing is copied twice. A failure is logged and never blocks the read. The table stays in the
  schema; nothing writes to it now.

**One search.** `findInKnowledge` in the new `src/server/knowledge/ask.ts` is the scoped search
behind Dispatch's `search_knowledge`, factored out of `tools.ts`: the caller's clients, documents
re-checked against their document access, passages redacted, and prices hidden for anyone who
can't see money.

- **MCP `search_knowledge`** (`src/server/mcp/knowledge-tools.ts`): read-only, one client or every
  client the caller can see, refused for guests and anyone without Portal. Money follows the
  caller's own cost, rate or financial permission. It is in the catalogue under a new Search area
  and stays on for a business that is read-only for billing.
- **The phone** gets `search_knowledge` in its read tools, so the briefing can use it too.

**`search_project` is retired.** `search_knowledge` covered everything it did, so the model is no
longer offered it (`DISPATCH_TOOLS`, the sources list and the task-draft tools).

- Its code is kept as `searchProjectByWords` and is now `search_knowledge`'s fallback: while a
  business's index is still empty, a question on one client gets the old word search instead of
  "still being built". A whole-company chat still says the index is being built.
- **Old chats still work.** A stored conversation replays exactly as it was, `search_project` calls
  included, and if the model calls the old name again it runs `search_knowledge` with the same
  input (`RETIRED_TOOLS` in `tools.ts`). Its status line stays "Searching the project".
- Checked for anything keyed by the name: Tune Dispatch's ratings keep the tool names an answer
  used only for display, which the status mapping covers; `DispatchSourceUse` is keyed by source
  (`foundry`), not tool; the tuning config has no tool names in it.

**Approvals stay as two records.** The phone's pending write (`OsPendingAction`) and Dispatch's
proposal card (`DispatchAction`) look alike but do different jobs, so sharing one record is not
cheap. To merge them, `DispatchAction` would need:

1. a resume snapshot (the phone saves the turn's messages and the `tool_use` id, so approving runs
   the change and carries the same turn on); `DispatchAction` ends the turn and the card runs on
   its own;
2. an expiry (the phone's lapses after 10 minutes; a card waits until it's answered);
3. a nullable `conversationId` and `clientId`, or a phone conversation and a client guessed for
   every write; the phone has neither;
4. the executor's `foundry` kind opened to non-admins for the three phone writes
   (`create_task`, `update_task`, `comment_task`), which today it refuses below Admin, with the
   same audit entry the panel writes (phone writes are not audited now);
5. somewhere on the web to see phone approvals, if they were to be answered there.

That is a schema change and a behaviour change for both, for no gain anyone has asked for, so
both stay. The one gap worth closing on its own is item 4's audit entry for phone writes.

**Left out.**

- The MCP tool has no word-search fallback while the index is empty; it says the index isn't
  built yet and names the list tools to use instead.
- Notes carried over from the phone are not capped, so someone with more than 30 between the two
  keeps them all, but Dispatch lists (and `forget` sees) the oldest 30 until some are deleted.
- A note posted from the phone is now cut to 300 characters (the route still accepts 500).
- Adding a tool changes Dispatch's tool list, which can stop old extended-thinking blocks in a
  stored chat from being read back. That was already true of every tool added before this one.

**How it was checked.** On a scratch Postgres: one person's phone notes move into their own
memory in that business only, never another person's or another business's; duplicates are
dropped and a password in a note is hidden; dates are kept; two first reads at once copy once;
lists and deletes stay per person and per business. Taking the business out of the move's filter
makes all four fail. Removing the alias makes the replay test fail.

Tests: `tests/isolation/assistant-memory.test.ts` (runs with `test:isolation`),
`src/server/os/__tests__/one-memory.test.ts`, `src/server/os/__tests__/assistant-tools.test.ts`,
`src/server/os/__tests__/intelligence.test.ts`, `src/server/mcp/__tests__/knowledge-tools.test.ts`,
`src/server/dispatch/assistant/__tests__/search-project-words.test.ts`,
`src/server/dispatch/assistant/__tests__/old-chat-replay.test.ts`,
`src/server/dispatch/assistant/__tests__/search-knowledge.test.ts`,
`src/server/mcp/__tests__/tool-catalog-parity.test.ts`.

## §376 — The AI budget's hard stop covers every AI call, and every provider's spend counts

§357 added "Stop Dispatch at the budget" (`budgetHardStop` in `Workspace.dispatchConfig`, off by
default). The budget it measures is the whole business's AI spend, but only Dispatch stopped, so
Pulse, Study, Scribe, the Docs AI, Care, the Foundry OS assistant and the client-facing features
carried on spending past it. And the spend itself counted Anthropic alone: a business that chose
OpenAI, Gemini or Groq in Settings → Integrations never reached its budget, so neither the alerts
nor the stop ever fired for it.

**One gate.** `src/server/ai-budget-gate.ts`, asked before every AI call made for a business:

- `assertAiBudget(workspaceId)` throws `AiBudgetStoppedError`, status **402** (the same status
  the read-only billing refusal uses, §368), which `fromError` turns into the plain message:
  "Foundry's AI is paused for this business: the AI budget for December 2026 is used up ($100.00
  of $100.00). A Super Admin can raise it in Dispatch → Settings, or it starts again when the next
  period begins." Not 429: Pulse's retry loop treats 429 as "try again in five seconds".
- `aiBudgetStop` (the message or null) for best-effort extras, `skipForAiBudget(workspaceId, job)`
  for scheduled work (logs once per job, business and period), `isAiBudgetStopped(err)` for
  catch blocks that should stay quiet.
- **Fails open**, as §357 did: if the setting or the spend can't be read, AI runs.
- **Cached a minute** per business in memory, so a Pulse scan's several calls read billing once.
  Saving the Dispatch settings (the page or the MCP) clears it, so switching the stop off or
  raising the budget applies at once. `budgetStatus` still caches Anthropic's billed figure an hour.
- Dispatch's `budgetStopReason` now asks the gate and keeps its own first-person wording.

**`completeText`** checks it whenever its `usageContext` names a workspace, which covers most
callers in one place. Two callers passed none, so their spend was neither checked nor logged: the
document generator (Docs → generate from an upload) and the Care triage and draft agents
(`callAI`). Both now pass one, so both are counted too.

**What happens when the stop is in force:**

- **Refused with the message (402):** the Docs AI (chat, draft, expand a section, generate from
  an upload), Care's AI reply draft and semantic search, Proof's brief analysis, the Pulse fix
  agent and discovery kit, a manual AI search run, Study's plan and run (refused before the
  background work starts), the weekly update draft, reading a deal into Money, the meeting
  summary. Cached answers are still served: they cost nothing.
- **Pulse scans still complete**, without their AI write-up, through §116's path: the stop's
  message is the scan's `aiError`. Monitors' scans and "Regenerate AI analysis" the same. The
  discovery kit, competitor comparison and visual scoring are skipped.
- **Dispatch** says so in its own words (as §357). **The Foundry OS assistant** replies with the
  message.
- **Scheduled work skips quietly:** Foreman and the Curator still run their deterministic passes
  and skip only the write-up; CRM suggestions, Commitments, Care enrichment and embeddings, the
  knowledge layer's embeddings, and the weekly AI search run are skipped. Scribe marks a summary
  failed with the message (it can be retried), as does Foundry OS recording analysis. DevSignal
  scoring falls back to its heuristic. A library scan or picture is left for review, saying why.
  **Course requests from a client's feedback wait**: the classifier fails closed (§53), so
  nothing is imported until the stop lifts, and the next sync picks the items up.

**Spend counts every provider.** `budgetStatus` is now Anthropic's billed figure (with an Admin
key) plus Foundry's estimate of what Anthropic hasn't billed yet, **plus Foundry's estimate for
every other provider over the whole period** (`otherProvidersUsd`, shown in Dispatch → Settings
→ AI spend when there is any). The "of which Dispatch" figure counts every provider too. The
hourly alert check looks at any business with paid usage this month, not only Anthropic usage.
The settings copy says "whichever provider it uses" where it said "the Anthropic key".

Where the estimate is weak, so the stop may fire early or late:

- **A self-hosted LOCAL model is left out**: it costs nothing, and its model names would otherwise
  be priced at the Sonnet fallback in `ai-pricing.ts`.
- **Models with no price in `ai-pricing.ts`** are priced at that fallback ($3 / $15 per million
  tokens), which overstates them: Groq's default `openai/gpt-oss-120b`, `gpt-5`,
  `gemini-2.5-*` and Perplexity's `sonar` (AI search). Groq's Llama models match the free
  `llama` row and are counted as nothing, which understates them. The price table needs those
  rows; it was left alone here because the figures would have to be checked against each
  provider's current list prices.
- **A business that switches AI usage logging off** (`aiUsageLoggingEnabled`) logs nothing, so its
  estimate is zero and the stop can fire only on Anthropic's billed figure.
- Anthropic's billed figure is organisation-wide (one prepaid credit pays for every key), as §159.

**The setting** keeps its name, `budgetHardStop`, with no schema change. In Dispatch → Settings it
is now "Stop all AI at the budget", says what stops, and a line under the meter says when the stop
is in force. The sidebar's AI spend card says "AI paused" instead of the percentage. The MCP's
`update_dispatch_settings` describes it the same way.

**Deliberately not covered:**

- **The public free Pulse scan** (`/production-ready`, `/embed/pulse`) spends no AI at all:
  `pulse-lite` imports no AI module, and neither does the enquiry route that opens the full
  report. So there is nothing to stop. Were it to spend AI, it would spend Gitwork's own budget,
  and it should then stop with the rest of Gitwork's AI rather than be an exception.
- Listing a key's models (Settings → Integrations) and reading the providers' billing
  (`ai-cost.ts`) spend no tokens.
- DevSignal's video transcription goes to Deepgram, which isn't an AI model call in
  `AiUsageLog`; it is neither counted nor stopped. Foundry OS transcription is self-hosted.
- A call already running when spend crosses the budget finishes; the next one is refused. A
  multi-step job (a Study run, an AI search run) stops at its next step.

**The guard.** `src/server/__tests__/ai-budget-gate-coverage.test.ts` finds every file that
imports a provider SDK as a value, constructs a client or fetches a model endpoint, and fails if
one doesn't reference the gate (or Dispatch's `budgetStopReason`, which asks it) and isn't on a
short, commented allow-list. It also fails if a `completeText` caller passes no `usageContext`,
or if `completeText` stops checking it.

Tests: `ai-budget-gate.test.ts` (stop off, under and at the budget, another provider's spend
stopping a business, failing open on a billing or database error, the minute's cache and its
expiry, clearing it on save, logging once, `fromError` giving 402 with the message, and the
spend sum with and without Anthropic's billing, LOCAL left out), `ai-budget-gate-coverage.test.ts`
and the updated `budget-hard-stop.test.ts`.

## §373 — The knowledge layer reads client Slack channels and Drive folders, and embeds with OpenAI or Gemini

The rest of deep bet 1 from the §353 review (§364 left Slack and Drive out), and the owner's point
that Gitwork uses Claude only while other businesses will pick their own AI provider: embeddings
were hard-wired to OpenAI, so a Claude-only or Gemini-only business never searched by meaning.

- **Slack is indexed** (`src/server/knowledge/slack.ts`, rules in `slack-rules.ts`). The rule is
  `read_slack`'s, exactly: a client's internal channel (`slackInternalChannelId ?? slackChannelId`),
  read with the workspace's own bot token. Never the shared Slack Connect channel
  (`slackExternalChannelId`), never one saved as both, never a DM ("D…", `is_im`, `is_mpim`), never
  a channel Slack reports as shared with another organisation (`is_ext_shared`,
  `is_pending_ext_shared`), never a channel no client is linked to. **Private internal channels are
  indexed, with no flag**: `read_slack` already reads them for anyone who can open the client, and
  every search is bounded by the clients the asker can see, so the index reaches nothing new. A
  channel two clients share is indexed for one of them (the first by id).
- **A source is one channel-day** (`<channelId>:<YYYY-MM-DD>`, UTC so days line up with the read
  windows), titled "#acme-team, Monday 14 December 2026", each message as "10:00 Dan Lindsay: …"
  with its thread replies under it. Names come from `users.info` (cached six hours); bot posts
  (Foundry's own included), joins and leaves are left out, but people's replies to an app's post
  are kept. Incremental: a cursor per channel (system marker), 90 days back on the first run, the
  last two days re-read every run to catch late replies, week windows (a busy week is read a day
  at a time, up to 1,000 messages a day), at most 25 threads expanded a day. A day whose messages,
  edits and replies look the same as last time (`daySignature`, kept in `meta.sig`) costs no thread
  calls and isn't rebuilt. At most 40 Slack calls per workspace a run, channels read longest ago
  first; Slack's `ratelimited` stops that workspace's Slack until the next run. Unlinking a channel
  removes its passages on the next run without asking Slack; so does Slack being disconnected.
- **Drive is indexed, for some folders only** (`drive.ts`, rules in `drive-rules.ts`). Dispatch's
  `search_drive` reads with the asker's own Google account, and indexing has no asker, so a
  person's private access must not leak to everyone. The one folder already served to everyone
  who can see the client is the one in the wiki's Drive section (§85): it reads with a named
  teammate's sign-in (`ClientWiki.driveReaderUserId`) and serves the files, contents included, to
  the client's wiki users and to anyone signed in to Foundry holding the link. So a client's
  folder is indexed only while that section is on, read with exactly that reader (through
  `readerDrive`, so only while they're an active member still connected with Drive read), and
  only the folders the wiki's own walk reaches (five deep, 120 folders, screenshot folders left
  out). Docs, Sheets (CSV), Slides, plain text and Markdown under 1 MB, the types `read_drive_file`
  reads. One source per file (`<clientId>:<fileId>`, since one file can sit in two clients'
  folders), read again only when `modifiedTime` changes, at most 30 files per workspace a run, a
  folder listed at most hourly. Section off, reader gone or disconnected, folder link changed: the
  passages go on the next run. The reader losing access to the folder removes them too. A file
  gone from the folder loses its passages unless the folder held more than 600 text files, when
  nothing is removed. Folders with the section off are still read live only, as the asker.
- **Switching a source off** in Dispatch → Knowledge base works on the index too: search leaves
  Slack or Drive passages out at once (`searchableTypes`, from the tool's `disabledSources`), and
  the next run removes them and reads nothing.
- **Embeddings from any provider** (`src/server/knowledge/embed.ts`). The workspace's chosen AI
  provider first if it embeds, then OpenAI (`text-embedding-3-small`), then Gemini
  (`gemini-embedding-001`, asked for 1536 numbers, REST with the key in a header), always through
  `aiKeyFor` so a business only ever uses its own key. Anthropic, Groq and a local model have no
  embeddings; Groq also keeps its key in the OpenAI field, so that key is never sent to OpenAI. A
  new nullable column `KnowledgeChunk.embeddingModel` records which model made each embedding
  (empty means OpenAI's, from before this change); a question is compared only with passages of
  its own model (`sameModel`, in `searchKnowledge` and `hasEmbeddings`), and when a workspace's
  embedder changes, passages of another model count as pending and are embedded again, newest
  first, 400 a run. Usage is logged under the provider billed; Gemini's answer has no token count,
  so it is estimated at four characters a token, priced at $0.15 a million. The budget hard stop
  still pauses embedding.
- **Where it shows**: `search_knowledge` takes `slack` and `drive` in `types`, says so in its
  description, and gives a Drive hit's file id for `read_drive_file`. Dispatch → Knowledge base
  says which provider embeds, or "Search is by words only. Add an OpenAI or Gemini key in Settings
  → Integrations to search by meaning too.", with passages indexed, channel-days and files indexed.
  The cron's answer reports Slack and Drive per workspace. Suspended businesses are skipped
  (`forEachWorkspace`, §368).
- `store.ts` now holds the passage writer `index.ts` had, shared by all three readers;
  `conversationHistory` takes a page cursor.

**Not done**: thread replies posted more than two days after their message aren't picked up
until that day is otherwise rebuilt; Slack days are UTC, not London time; the library keeps its
own tools. On Slack apps limited to one history call a minute (Slack's rule for some distributed
apps since 2025), the backfill is slow and runs stop at the first `ratelimited`.

Checked on a scratch Postgres with pgvector (`tests/isolation/knowledge-slack-drive.test.ts`,
Slack, Drive and the embedder stood in): only the private internal channel is indexed, by day, with
names and threads and without the bot's post or a join; the Slack Connect channel is refused and
the shared-only client never read; a second run makes one history call and no thread calls; only
the Drive folder whose section is on is indexed, and a PDF isn't; a search over the clients
without Acme finds none of its Slack or Drive; OpenAI-embedded passages aren't compared with a
Gemini question; a legacy passage counts as OpenAI's; moving to Gemini re-embeds every passage;
switching Slack off removes its passages with no Slack call, as does unlinking the channel, and
switching the Drive section off removes Drive's.

Tests: `src/server/knowledge/__tests__/slack-drive-rules.test.ts`, `embedder.test.ts`,
`search-knowledge.test.ts`, `tests/isolation/knowledge-slack-drive.test.ts`.

## §374 — Facts and decisions: a client's fact sheet, pulled from meetings and requests

Deep bet 1 from the §353 review, second phase. "What have we agreed with X?" had no answer short of
reading every call and every request thread. §364 made those searchable; this keeps the short,
dated list itself, each line with where it came from.

- **`ClientFact`** (new table): one line per fact or decision for a client, with its kind, the
  source it came from (type, id, title, date), whether it names a price, and three states:
  superseded (by which later line, and when), hidden as wrong (by whom, and when), or live.
  **`ClientFactSource`** keeps one row per source read, with its hash and how many lines it gave.
  Both use loose ids like `KnowledgeChunk`. Purely additive: two indexes each, no `@unique`, and
  `FACTS` added to the `AiModule` enum so the calls show in AI usage.
- **The extractor** (`src/server/client-facts/`), the `client-facts` cron every 30 minutes through
  `forEachWorkspace`. Each source type reads what changed since its cursor, with the knowledge
  indexer's handling of rows that share one `updatedAt`, at most 10 model calls per type per run.
  A source is read once per hash (title, text, client, date and extractor version) and read again
  when it changes, which replaces its own lines. Sources today are meetings with a client (never a
  client-less Foundry OS recording, §230) and wiki request threads that have replies, the thread's
  latest 40 replies, dated by the latest one. A new source is one loader in `FACT_LOADERS`
  (`sources.ts`): Slack threads are the next, once §373 indexes them.
- **One light-tier call per source** (`completeText`, usage recorded as `FACTS`), with the
  workspace's own AI key. The prompt (`EXTRACTION_SYSTEM`, `src/lib/client-facts.ts`) asks for
  strict JSON, a decision only where something was explicitly agreed, and nothing invented: an
  empty list is the right answer for a call with nothing to keep. The reply goes through
  `parseJsonObject` and Zod per item; at most 12 lines a source, 300 characters a line. The model
  is shown the client's current lines (newest 60) and may say a new line replaces one of them;
  that is honoured only for a line it was shown, still live, and not newer than the source.
  Re-reading a source puts back whatever its old lines had replaced. A line someone hid as wrong
  is not written again from the same source. Skipped entirely when `budgetStopReason` gives a
  reason or the workspace has no AI key; the daily sweep (clients gone, sources deleted) still
  runs. A provider error stops that workspace's run and the source is tried again next time.
- **Portal**: a "Facts and decisions" card on the client page, after the Timeline, internal only.
  Newest first, a kind badge, the source as a link (a meeting opens its notes through
  `?meeting=<id>`, a request opens the wiki) and the date. Replaced lines fold under "Earlier".
  Anyone who can edit the client can mark a line wrong, with an undo, and put it back.
- **Prices**: a line that names a price is shown only to someone who can see costs, rates or
  client financials, everywhere: the card, the API, Dispatch and the MCP. Hiding one needs the
  same.
- **API**: `GET` and `PATCH /api/clients/[slug]/facts`, with the §135 client checks
  (`assertClientReader`, `assertClientWriter`), and refused to guests.
- **Dispatch's `client_facts` tool**, last in `DISPATCH_TOOLS`, in the Foundry source, and the
  system prompt says to try it first for "what did we agree". It reads the client in scope.
- **MCP**: `get_client_facts` (a client, optionally a kind and the earlier lines).

**Different from the brief, on purpose:** the Dispatch tool takes no client. The permission wall
(`prompt-and-tools.test.ts`) allows only `switch_client` to take one, so another client is reached
by switching, which checks access. For the same reason it isn't in the whole-company chat (§346);
`search_knowledge` covers that. A request's link opens the client's wiki, not the request itself,
because the wiki has no deep link to one. Hiding a line is stored on the line (who and when), not
in the audit log.

**Not yet:** Slack threads as a source (one loader, after §373); the Foundry OS assistant's tool
list is left alone (§375 merges the assistants).

Checked on a real Postgres with pgvector: the extractor reads only its own business's sources,
skips the private recording, sends nothing again for an unchanged source, re-reads a thread on a
new reply, supersedes and restores, refuses an older source overturning a newer line and an id it
was never shown, doesn't bring back a hidden line, and drops a meeting's lines when it loses its
client; a provider error loses nothing. Business B can't read or hide A's lines, by A's client or
its own; a guest gets 403; a developer sees no prices and can't hide a priced line; the Dispatch
tool reads only the client the asker may see. Base schema pushed, then this schema pushed without
`--accept-data-loss`: applied.

Tests: `src/lib/__tests__/client-facts.test.ts`,
`src/server/dispatch/assistant/__tests__/client-facts-tool.test.ts`,
`tests/isolation/client-facts.test.ts`, and the facts route added to the isolation write tests.

---

## §377 — The pre-deploy snapshot reaches the database by its container name

The first deploy with the §353 snapshot step (the merge of §353–§376) stopped at it: "Could not
snapshot the database before the schema push". Nothing broke, which is what the step is for: the
running app stayed on the previous image and the schema was not pushed.

The log showed 65 seconds between the database coming up and the error, so `pg_isready` failed all
30 tries and `pg_dump` never ran. The database itself was fine (the app was serving from it). The
VPS had a stray one-off container, `foundry-db-run-…`, from a `docker compose run db` that nothing
in this repo issues: same image, about 3 MB of memory, no Postgres running in it. With one of those
about, `docker compose exec db` can land on it rather than on `foundry-db`.

- The snapshot, the readiness check and the pgvector step now use `docker exec foundry-db`, the
  container name `docker-compose.yml` fixes, so a one-off can't be picked.
- A failure now prints what went wrong: `pg_isready`'s last answer, or `pg_dump`'s own error.
  Before, both were swallowed, so the log said only that it had failed.
- `scripts/drop-dormant-tables.sh` does the same.
- The stray container is left alone. It's someone's `docker compose run`, and the deploy no longer
  cares about it. Remove it on the box when convenient: `docker rm -f` on its name from `docker ps`.

Test: `src/__tests__/deploy-scripts.test.ts` fails if a deploy step reaches the database through
`docker compose exec db` again.

**The diagnosis above was wrong; see §378.** The stray container was not the cause.

---

## §378 — The deploy stops using `docker exec`, which doesn't work on the VPS

§377's deploy stopped at the same place, but this time it printed why. `pg_isready` never ran:

> OCI runtime exec failed: exec failed: unable to start container process: error adding SSB flag
> to seccomp filter: SetSSB requires libseccomp >= 2.5.0 and API level >= 4 (current version:
> 2.5.5, API level: 1)

So on the VPS, `docker exec` into **any** container fails: the container runtime and the
kernel's seccomp support disagree. Starting a container still works, which is why the schema push
(`docker compose run … app`) has passed on every deploy. Nothing before §353 needed exec, so
nobody noticed. The stray `foundry-db-run-…` container from §377 is most likely someone working
round the same problem by hand.

- `pg_isready`, `pg_dump` and `psql` now run through `pgtool`: a one-off container from the
  database image (`docker compose run --rm --no-deps -T --entrypoint sh db`) that reaches `db`
  over the compose network with the database password from the box's `.env`, like the app does.
- `scripts/drop-dormant-tables.sh` does the same.
- The restart steps were already safe: they use `up -d --no-deps`, so they don't wait on the
  database's health check.

**Still to fix on the box.** Docker's health checks are exec too, so `foundry-db` very likely
reports unhealthy, and the app's `depends_on: condition: service_healthy` would refuse a plain
`docker compose up -d` (one without `--no-deps`). Interactive `docker exec` for debugging is also
broken. The fix is to bring the container runtime (runc / containerd) and the kernel back into
step on the VPS: an update of Docker's packages, or of the kernel.

Test: `src/__tests__/deploy-scripts.test.ts` fails if deploy.yml or the dormant-tables script
execs into a container again.

---

## §379 — Roles are the business's own: rename them, add them, and switch products off

Dan: "we are bottle-necking ourselves for scale… if I need to I can add a new role without asking
you, and maybe even retitle a role… I need a simpler way to add/remove features too." Until now the
five roles were fixed in code (`ROLE_IDS`), so a new kind of person meant a code change, and a
business couldn't switch off a product it didn't use without Gitwork's Platform console.

**What a Super Admin can now do, in Settings → People & access → Roles & permissions:**

- **Rename any role** and say what it's for. Only the name changes: the stored id stays (`STAFF`
  is still `STAFF` when it's called "HR"), so nobody's access moves and the ~80 rank checks
  (`isAtLeast`, `canManageRole`) are untouched. An empty name puts Foundry's back.
- **Add a role of the business's own**: a name, a description, a column of its own in the
  permission table, and a **rank** ("ranks like Admin / Staff / Developer / Guest"), chosen once.
  The rank is a built-in role, and it carries everything a rank decides: who may hand the role out,
  whether it counts as external, which dashboard it gets. `WorkspaceMember.role` stores the rank and
  `WorkspaceMember.customRole` the key (`custom-…`), so a custom role can never be more powerful
  than its rank. A new role starts from a copy of another role's permissions, or from nothing.
- **Archive** a role of its own, once nobody holds it, and restore it later.
- Give it to people from Members, like any role. Admins can hand out roles ranked below them.

**Rules that keep it safe** (`src/lib/roles.ts`, pure, read by client and server alike):

- A custom role's own list replaces its rank's matrix row as the base; per-person grants and
  revokes still apply on top. `resolveEffectivePermissions` takes it as a fourth argument, and every
  caller passes it (`roles-routes.test.ts` counts them).
- **Fails closed**: a key that has gone or been archived grants nothing, rather than falling back
  to the rank's (possibly broader) row.
- HR records and expenses are never on a role, built-in or custom: still given per person.
- Two live roles can't share a name. Up to 30 roles of the business's own.
- New catalogue permissions reach custom roles by the same rule as built-ins: when their rank's
  default has them (`reconcileNewPermissions`).
- Every change is Super Admin only, read from the database, and audit-logged (`roles.builtin.renamed`,
  `roles.custom.created|updated|archived`). The list itself is readable by anyone inside the
  business (names show on every team list); only Admins see what a custom role grants.

Names now come from the business everywhere they're shown: Members, the Access dialog, invites,
the view-as menu, the account page, the HQ tour card and Dispatch's context
(`useWorkspaceRoles().labelFor`, `roleLabelForMember` on the server).

**Settings → People & access → Features.** A Super Admin switches whole products off and on.
`Workspace.disabledModules` sits on top of the plan (`modulesRestricted` + `enabledModules`, still
Gitwork's, from the Platform console): effective = plan − switched off, so a business can only
narrow it. Off means off for everyone, Super Admins included: gone from the sidebar, pages and API
refused by the same gate the plan uses. Nothing is deleted. Labs and MCP aren't offered (Labs holds
this very page's neighbours and the Platform console; MCP has its own switch). Care's screens stay
hidden by the `CARE_UI_VISIBLE` code flag regardless (§277).

Schema, additive only: `Workspace.roleSettings Json?`, `Workspace.disabledModules String[]`,
`WorkspaceMember.customRole String?`.

**Gitwork's own set-up is a few clicks, in this order** (no code): rename Staff to "HR" and set its
column to the People & office set (Siân is the only Staff today); add a role "Staff" ranked like
Staff, starting from a copy of today's Staff permissions; give it to Steve; rename Developer to
"Team". Renaming first matters: "Staff" is taken until the built-in role is called something else.

Not done: an invite link still carries a built-in role (give someone their own role after they
join), and a custom role's rank can't be changed once made (make a new role instead).

Tests: `src/lib/__tests__/roles.test.ts`, `src/__tests__/roles-routes.test.ts`, and the Features
cases in `src/lib/__tests__/workspace-modules.test.ts`.

## §380 — HR gets its own dashboard, and a business decides who HR looks after

Dan: "each dashboard needs to be catered to the role". Phase 1 of three: role dashboards next,
then each person arranging their own.

**Who HR looks after is a setting now** (`Workspace.hrCoversEveryone`, additive, default
`false`). Off is Gitwork's rule since §118: HR who isn't an Admin looks after employees and
directors on their Staff record, not developers, contractors, freelancers or anyone without a
record. On, HR looks after everyone, as an Admin does. It's on Settings → Roles ("Who HR looks
after", Super Admin, `/api/settings/hr-coverage`, audit `settings.hr.coverage.updated`) and read
on every request in `src/server/backstage-people.ts`: `looksAfterEveryone(user)` is an Admin, or
HR where the business says so. `staffOnlyView` is async now; leave lists, absences, the leave
approval checks, who is told about a request, HR reminders and Staff → People's folding all
follow it. ⚠️ At Gitwork an employee still needs an Employment type (Employee or Director) on
their Staff record to be HR's.

**HQ's tiles are one catalogue** (`src/lib/hq-tiles.ts`): id, name, the permission each needs,
band and tab. `app-overview.tsx` maps ids to components; nothing else moved. `hqPresetFor`
picks the dashboard from what someone can do, not what their role is called: guest, team (the
developer view: some clients, not all), **hr** (HR, leave or expenses, and no Portal), or the
agency dashboard (Admins always). The tile filter by permission runs first; a preset only orders.

**The HR dashboard** (`HrOverview`): one page, no tabs. HR's figures in the top band (leave to
approve, expenses to review, coming up with records missing details), Needs you, On your desk
with the approvals she acts on, then the HR, Team leave and Expenses tiles. HR's coming-up list
also has **new starters** now (`start`: a start date still ahead, never a past one).

Tests: `src/lib/__tests__/hq-tiles.test.ts` and the §380 cases in
`src/server/__tests__/people-ops-access.test.ts`.

## §381 — Each role has its own dashboard, set on Settings → Roles

Phase 2 of role dashboards (§380 was phase 1). A Super Admin picks what each role's HQ
shows, top to bottom, without a code change.

**A dashboard is a layout** (`src/lib/hq-layout.ts`): an ordered list of HQ's blocks and
whether the ones below the figures are grouped into tabs. Blocks are the ten tiles from §380
plus six sections: Today's figures, Needs you, On your desk, Standups, My day (the developer
view: standup, tasks and clients, now a block rather than a separate page) and Agentic
workflow. Stored per role on `Workspace.roleDashboards` (additive, `Json?`), keyed by a
built-in role id or a custom role's key. A role with none gets Foundry's default for its kind
of dashboard (`defaultLayout`, chosen by `hqPresetFor`): agency (HQ exactly as before, tabs
and all), team (figures and My day), HR (§380's page) or guest. Guests keep their own view
and aren't offered.

**HQ draws the layout** (`app-overview.tsx`): one renderer for every kind. It drops any
block the viewer can't see before drawing (tiles by permission, sections by the same checks
as before), so a layout only ever orders and hides. Neighbouring tiles of one band share a
bento grid. A tabbed layout keeps the agency figure row; a one-page layout's figures follow
its tiles (leave, expenses, HR). Today's figures are always first. An Admin's "view as" draws
the previewed role's layout, a custom role's included (`ViewAsUser.customRole`).

**The editor**: a grid icon on each role card on Settings → Roles opens that role's
dashboard. Take blocks off, add them back, move them up and down, group into tabs, or "Use
Foundry's dashboard" to go back. A block the role can't see is marked, so nobody expects it
to appear. `PUT /api/roles/[key]/dashboard`, Super Admin, audit `roles.dashboard.updated`.
Each person's own layout reaches HQ through `/api/account` (`dashboard`); Admins get every
role's through `/api/roles` (`dashboards`).

Phase 3 (§382) adds each person's own arrangement and locks.

Tests: `src/lib/__tests__/hq-layout.test.ts`, `src/components/__tests__/app-overview-layout.test.tsx`
(HQ drawn per role) and `src/components/settings/__tests__/role-dashboard-dialog.test.tsx`.

## §382 — Everyone can arrange their own dashboard, and a Super Admin can lock a block on

Phase 3 of role dashboards (§380, §381). The role's dashboard is where everyone starts; each
person can then make HQ their own: take anything off, add anything they can see, reorder,
switch tabs on or off. The one exception is a block their role locks on.

**Storage**: `WorkspaceMember.dashboardLayout` (additive, `Json?`): `{ blocks, tabs, seen }`.
Null means the role's dashboard as it is. Read by `/api/account` (`myDashboard`), written by
`PUT /api/account/dashboard` for the caller's own membership only, and refused while "view as"
is on, so a Super Admin previewing someone can't rearrange that person's HQ. Not audit-logged:
it changes nothing anyone else sees.

**Locks**: a role layout can carry `locked` (a subset of its blocks). The role editor has a
lock button on each block ("Lock … on"); taking a block off drops its lock. On HQ,
`resolveLayout` (`src/lib/hq-layout.ts`) puts every locked block a person took off back where
the role has it, after the nearest block before it that they kept. Today's figures stay first.
In their own editor a locked block can be moved but not taken off ("Your role keeps this on").

**What the role gains later is offered, not forced.** `seen` records the role's blocks when
the person last saved. A block the role gains afterwards shows on HQ as "Your role's dashboard
now has …" with **Add to mine** and **Not now**, and as New in their editor. A person who has
never customised simply gets the role's dashboard, new blocks included.

**The editor is one component** (`src/components/dashboard/dashboard-editor-dialog.tsx`), used
by the role editor (lock mode "edit") and by HQ's **Edit dashboard** button at the foot of the
page (lock mode "respect"). Their own editor lists only blocks they can see; a block they
can't see right now (access taken away for a while) keeps its place in their saved layout.
**Use my role's dashboard** clears theirs. A preview ("view as") always shows the role's
dashboard and offers no editing.

Tests: `src/lib/__tests__/hq-layout.test.ts` (locks, personal layouts, `resolveLayout`, the
route's own-membership and preview rules), `src/components/__tests__/app-overview-layout.test.tsx`
(own arrangement, locks put back, the New notice),
`src/components/dashboard/__tests__/dashboard-editor-dialog.test.tsx` and
`src/components/settings/__tests__/role-dashboard-dialog.test.tsx` (locking).

## §383 — The Roles page, simplified: one row per role, one row of tabs, HR's setting in a line

Dan, on the Roles page as §379–§382 left it: "there is a lot going on here… the whole thing
feels very cumbersome", "this HR banner keeps popping up", and "tabs on tabs is gross". It had
two stacked tab rows (People & access · Features, then Members · Roles & permissions), four tall
cards with a big "n of 42" and a progress bar, a section for Who HR looks after that toasted on
every change, then a 42-row table with every group open, then the fixed rules.

**One row of tabs.** People & access's tabs are now Members · Roles · Features (· Billing).
Roles is its own Settings section again (`/app/settings/roles`, Super Admin, rendered by
`RolesSection`); `src/components/settings/people-shell.tsx`, the inner tab bar, is gone. The
old address `/app/settings/people?tab=roles` redirects to it from the section page.

**One row per role.** Name, then "n of 42 on · people · was Staff · own dashboard", its
description on one line, and three buttons: **Access**, **Dashboard**, **Edit**. Super Admin
has no Access (it always has everything). Guest still has no row: it's set per person.

- **Access** opens `RoleAccessDialog` (`src/components/settings/role-access-dialog.tsx`): that
  role's permissions as product groups, closed, each "n of m", with search, sub-permissions
  indented and blocked until their module is on, and per-person permissions (HR records,
  expenses) shown as "Given per person, on Members" for a business's own roles. A built-in
  role offers **Use Foundry's defaults**. Save sends that role only: a built-in role as
  `{...saved matrix, [role]: list}`, so any unsaved edit to another column in the table
  stays unsaved; a business's own role to `/api/roles/[key]`.
- **Dashboard** and **Edit** are the dialogs §381 and §379 built, now labelled.

**Who HR looks after** is one line under the roles: "HR looks after [Employees | Everyone]"
and the sentence saying what that means. It confirms with "Saved" beside the switch, not a
toast. The component is `HrCoverageControl` (`hr-coverage-control.tsx`, was
`hr-coverage-card.tsx`). It isn't on one role's row because no role is "the HR role" by
default: `hr.manage` is given to a person, and `backstage.approve` to whichever roles a
business chooses.

**The table and the fixed rules are on request**: **Compare all roles** opens the side-by-side
table (groups closed: each header already compares the roles, "n/m"; Restore defaults and the
save bar live with it), and **What roles don't control** opens the fixed rules.

Tests: `src/components/settings/__tests__/roles-page-simplified.test.tsx` (rows and their
buttons, the table and rules hidden until asked, saving one role from Access without touching
the others, a business's own role never offered per-person permissions, the HR line confirming
without a toast), `settings-rail.test.ts` (Roles is a rail section).

## §384 — The Team page is the chart, and a profile opens as a proper card

*Merged as #1133 under §370, a number another section already had; renumbered here (§385's PR).*

- **No cards under the chart.** The tiles below the org chart (§356, made small in §360) only
  repeated the chart's names and titles, so they are gone. Every box on the chart, and every row
  of the phone's list, opens the person's profile.
- **The profile pop-up was rebuilt** (`ProfileCard` in `wiki-team-section.tsx`): no "Profile" bar,
  a taller banner in their card's colour with a round close button on it and "03// 06" for where
  they sit in the team, a larger photo, their location as a chip, and their one-liner in the
  display face. A grey panel says where they sit on this project: **Reports to** (first and second
  lead) and **Leads** (anyone whose first or second lead they are), each a chip that opens that
  person. A footer steps to the previous and next person in chart order, as do the ← and → keys
  (ignored while typing in a field). What a profile may show is unchanged (§356): still decided on
  the server, never links or socials.

## §385 — `/wiki/<client>` takes the team to that client's wiki

A handover message in Slack listed each client's wiki as `foundry.gitwork.co.uk/wiki/<client>?section=pages`,
and none of them opened, for anyone. `/wiki/<x>` is the old one-segment share address: Foundry
reads `<x>` as a share token, found none called "campfire", and returned a 404. Nothing in
Foundry builds that link; it was written by hand, but it is an obvious guess, like §185's
`/clients/<slug>`.

`src/app/wiki/[slug]/page.tsx` still tries the share token first, so every real share link works
as before. When it isn't one, `wikiForwardTarget` (`src/lib/wiki-forward.ts`) sends a **signed-in**
person to `/app/portal/<slug>/wiki`, with `?section=pages` becoming `#pages`; Portal's own gate
then decides what they may see, and 404s a client that doesn't exist. Signed out is still a plain
404, so the address never confirms a client's name to an outsider and an expired share link never
turns into a sign-in page. Only a lower-case slug is forwarded, and only a plain section name is
kept. Tests: `src/lib/__tests__/wiki-forward.test.ts`.

## §386 — The Team chart doesn't light up as a whole, and every profile is the same size

Every card on a wiki page answers the pointer with a deeper shadow and border (§137). The Team
page's org chart is one big card holding the boxes you click, so hovering anywhere on it lit the
whole thing up, though only the box under the pointer does anything. `widget-card--still` opts a
card out of that hover (`globals.css`, under the §137 rule); the chart wears it, and each box
keeps its own hover.

**The profile pop-up (§384) is wider and one height.** It was a narrow column as tall as its
words, so stepping from someone with three paragraphs to someone with none made the box jump
from most of the screen to a stub. From a tablet up it is now `max-w-3xl` and a fixed
`min(540px, window − 2rem)` tall, in two columns: photo, name, role, location and Reports to /
Leads on the left; the one-liner and About on the right. A long About scrolls inside its own
column, with a short fade at the foot to say there's more, so the photo can still sit over the
banner (a scrolling box would clip it); a long Leads list scrolls in its panel. Someone who
hasn't written anything gets a dashed "hasn't written about themselves yet" in that column, and
the team (not the client) is told it comes from the About on their profile. A phone keeps one
column at its natural height, scrolling as a whole.

## §387 — Who HR looks after names the employees

Dan, on the new HR line (§383): "can I see said employees?" The line said who counts in words
("Employees and directors, by the Employment type on their Staff record") but not who that is.

Under **Employees** it now names them: "3 employees: Dan, Harry, Siân." with **Change on Staff**
linking to `/app/staff`, or "No one yet" when no Staff record says Employee or Director. Under
Everyone the names are left out: everyone is the answer.

`GET /api/settings/hr-coverage` returns `employees: [{ id, name }]` beside `everyone`, built from
`gitworkUserIds` (`src/server/backstage-people.ts`, the same rule leave and HR reminders use) and
narrowed to active members (`ACTIVE_MEMBER`), in name order, an email standing in for a missing
name. Still Super Admin only.

Tests: `src/app/api/settings/hr-coverage/__tests__/route.test.ts` (the list, active members,
no query when there's nobody), `roles-page-simplified.test.tsx` (named under Employees only,
with the Staff link).

## §388 — A profile on the Team page never scrolls, the chart sits centred, and Off Bench people show

Dan, on a profile pop-up whose "Reports to" heading was cut off and whose About faded out at the
bottom: "if we can help it i don't want scrolling".

- **Nothing in the pop-up scrolls.** It stays one size (§386), so a long About is cut after the
  last whole word that fits and ends "…". What fits is measured on a hidden copy at the column's
  width, not counted, so a two-line one-liner or a narrower window leaves less room and the cut
  moves with it. On a phone the whole card still scrolls and the About shows in full.
- **The profile form says how much a client sees.** Under About on someone's public profile, a
  counter reads "N / 500" and turns amber past it: client wikis show about the first 500
  characters, so the important part goes first. The profile page itself still shows all of it;
  the limit there is unchanged (2,000).
- **"Reports to" and "Leads" don't scroll either.** That panel could shrink and scroll when the
  left column ran short, which is what cut the heading off. It now keeps its height, and someone
  who leads more than three people shows as a row of faces ("Leads · 5"), each still opening
  that person.
- **The chart centres each person over their own reports.** A parent was centred over everything
  below them, so a lead with one report beside a lead with two pulled the person above off to one
  side, and the two lines down from them were different lengths. Now each person sits midway
  between their first and last report (`layoutTeamTree`).
- **Off Bench people are on the Team page.** Syed Arquam was added to Nomos and didn't appear:
  the wiki's team skipped Off Bench (pro bono) placements. Portal lists them (§204), so the wiki
  does too; they still don't count toward Portal's billable dev count.
- The demo's Managing Director has a one-liner and a long About, so the cut can be seen at
  `/demo/wiki#team`.

Tests: `src/lib/__tests__/wiki-team-about.test.ts` (cuts only after a word, no "…" when nothing
is left off, no dangling comma or dash) and a centring case in `wiki-team.test.ts`.

## §389 — A role's access, editing a role, and Developers on a client, in two columns

Dan, on the Roles dialogs and the Developers on Nomos list: "can we turn these into our two
column approach too? like the edit client one... that is nice".

- **One rail, shared** (`src/components/ui/section-rail.tsx`). Edit client's rail (§351) is now a
  component: a column of sections with a hint or a count, a row of chips on a phone. Edit client
  uses it unchanged.
- **What a role can do.** A rail of products, each with its "n of m", and the chosen product's
  permissions beside it at one height, with **Turn all on / Turn all off** for that product. The
  search still reaches across every product: it shows every match, grouped, and fades the
  products it found nothing in. Per-person permissions on a business's own role still say "Given
  per person, on Members", and "Turn all on" skips them.
- **Edit a role.** The role as it stands on the left (its name as you type it, who has it, how
  much is on, what Foundry calls it), the fields on the right, and links to **Change what it can
  do** and **Its dashboard**. Super Admin reads "Everything, always" and offers no Access link.
  Adding a role shows the steps on the left instead.
- **Developers on a client.** A rail with who's on the client, everyone, then each stack with
  its count; the list beside it two to a row as cards, the ticked ones tinted. A search still
  looks through everyone. Edit client's Developers section keeps its single list.

Tests: `roles-page-simplified.test.tsx` (picking a product from the rail, turning a product on or
off, the role summary and its Access link, Super Admin with none).
## §390 — Invoices in a client's wiki, from a Drive folder

Wedge asked to see their invoices in their wiki. **Invoices** is a wiki page in the Plans group,
beside Running costs. It reads one Google Drive folder, and its subfolders, live: PDFs and Google
Docs (served as PDF). Phase 1 is Drive only. A business uploading its own invoices, and Press
invoices published to the wiki, are later phases on the same page.

**Who sees it (Dan, 16 Dec 2026).**
- **Inside Foundry**: Admins and above, as for Press invoices, and anyone granted
  `clients.viewFinancials` (HR). One rule, `teamSeesInvoices` in `src/lib/wiki-invoices.ts`, used
  by the routes, the share page and the team's nav. Never a guest. Everyone else gets a 404, not
  a 403. The "Developer rates" switch does not hide it: that switch hides rates, and invoices are
  billing.
- **The client**: only a signed-in wiki user ticked **Sees invoices** in the page's settings
  (`ClientWikiUser.seesInvoices`, off by default), so a client's developers don't see the bills.
  The share link alone gets a 401 asking them to sign in, and the page can't be shared on its own
  (not in `SHAREABLE_SECTIONS`).

**Why it's walled off from the rest of the wiki.** Any signed-in Foundry session opens the whole
client wiki, and the wiki DTO goes to every client user alike. So nothing about invoices rides in
the DTO except the team's on/off switch, which `forPublic` always sets to false. The list, the
folder link and who reads it load only through `/api/clients/[slug]/wiki/invoices/**` (team) and
`/api/wiki/[token]/invoices/**` (client). The share page works out per viewer whether to show the
page (`shareViewerSeesInvoices`). Only those routes and the share page import
`src/server/wiki-invoices.ts`, so Dispatch, the MCP, the knowledge index and the iOS reads can't
reach invoices. A test fails if anything else imports it.

**Not inside the client's project folder.** That folder is served to every client user by
Resources and indexed for Dispatch (§373). Setup refuses an invoices folder inside it, and every
list and file read checks again (state `nested`). If someone later moves the folder in,
Resources would still show it; the page then says so to the team.

**One reader for both audiences.** The folder is read with the Google sign-in of whoever saved
it (`ClientWiki.invoicesReaderUserId`), only while they're an active member connected with Drive
read. So HR sees exactly the list the client sees without needing their own Drive access. If that
sign-in stops working, the settings say so, and saving the folder again reads it as yourself.

**What a file name gives.** `INV-0042 2026-11-30 £4,500.pdf` shows the number, date and amount.
Dates in ISO, UK order (`30.11.2026`), `30 Nov 2026` or `November 2026`. Amounts only with a
currency (£ $ €, GBP USD EUR). The amount is read and removed first, so its digits are never taken
for a date or a number. A plain name works too: the date falls back to when the file was added to
the folder (and the dialog says so), and the amount shows as a dash. How Wedge's files are named
is not known yet (Dan hasn't got the folder link), so the page must read well with plain names.

**The page.** The wiki's own grammar: `01 // INVOICES` (how many, the latest, billed this year
per currency, with a note on how many have no amount) and `02 // ALL INVOICES` (a table in its own
scroller, with a year filter). An invoice opens in the two-column dialog the wiki uses: every
invoice on the left, the picked one on the right with its details and the PDF, and Download.
Settings (team only, in the page header) is the same two-column dialog: the Drive folder pinned at
the top of the rail, every wiki user under it with a **Sees invoices** switch. No dashboard card:
the dashboard's arrangement is shared by everyone who opens the wiki. Add New → Invoices opens the
settings, since switching it on needs a folder. Deleting the page switches it off and keeps the
folder and the ticks.

**Audit.** Setting it up, switching it off, and ticking or unticking a client user are recorded
(`wiki.invoices.setup`, `.off`, `.viewer.added`, `.viewer.removed`).

**Schema (additive).** `ClientWiki.invoicesEnabled` (default false), `invoicesFolderUrl`,
`invoicesReaderUserId`; `ClientWikiUser.seesInvoices` (default false). No new unique constraint.

Tests: `src/lib/__tests__/wiki-invoices.test.ts` (who sees it, file names, the figures) and
`src/components/clients/wiki/__tests__/wiki-invoices-wiring.test.ts` (not shareable, not in the
client's DTO, only the invoice routes import the server module, one rule for the gate).

## §391 — The Staff org chart follows Settings → Roles

Dan, on Staff → People → Org chart: "could also do with editing this... based on some of our
updates to roles". The chart still drew Foundry's fixed headings (Leadership, Admins, Staff,
Developers), though roles can now be renamed and a business can make its own (§379–§383).

- **Tiers are named as on Settings → Roles.** A renamed built-in role heads its tier with its new
  name; one that hasn't been renamed keeps the plural heading ("Admins", "Developers").
- **A business's own role is a tier of its own**, straight after the built-in role it ranks like
  (several at one rank go A–Z), instead of being folded into "Staff". A role that has since been
  archived puts its people back with the role it ranked like.
- **The line under a name** (when there's no job title or stack) is their role as the business
  calls it, on the cards and the chart alike.
- The roster now carries each member's own role (`customRole`). Until the roles load, or for
  someone who can't read them, the headings are Foundry's own, as before. Leadership (Super
  Admins), Guests and No login are unchanged, and a manager set on a profile still wins over the
  tier.

Tests: `src/components/staff/__tests__/org-chart.test.tsx` (named and ordered as Settings → Roles,
an archived role's people, Foundry's headings before the roles load).

## §392 — A dashboard is arranged in two columns

Dan, on Settings → Roles → a role's Dashboard: "come on man.... what is this". The role dialogs
had gone to two columns (§389) but this one was still one tall list, with every block's
description written out under it, so a full dashboard scrolled.

- The editor (`dashboard/dashboard-editor-dialog.tsx`, shared by a role's dashboard and each
  person's own "Edit dashboard" on HQ) is two columns at Edit client's width: **On the
  dashboard** on the left, numbered in order, one line each, with move, lock and take-off; **Not
  on it** on the right with each block's description and Add, and **Group into tabs** under it.
- A block's description is on its name's tooltip on the left; what still needs saying stays on the
  row (this role can't see it yet; your role keeps this on). A count of what's locked on sits
  beside the heading.
- The intro is shorter. On a phone the two columns stack and scroll as one.

Checked in the browser: twelve blocks fit at 1440×900 with nothing scrolling; at 375 the columns
stack without overlapping and nothing runs off the side.

## §393 — A wide wiki card keeps its title on top, and uses the width

Dan, on a client wiki's dashboard: "these cards seem very spaced out?" A card the grid stretches
across two columns moved its title into a 220px column of its own, with the content beside it:
an empty strip under the title, the content starting in the middle of the card, and the Team
card's two numbers floating in a wide box.

- **Every card has its title on top**, wide or not, so the titles in a row line up and nothing sits
  in a column of its own.
- **Timeline, wide:** the percentage and progress bar on the left, Now and Next on the right.
- **Team, wide:** the leads' and developers' faces beside the counts, after a divider (photos
  where there are, initials where not; names on hover), so the card says who, not only how many.
- A narrow card is unchanged. Other cards made wide show their usual body under the title.

Checked in the browser on the demo wiki at 1440×900, with Team stretched to two columns.

## §394 — Portal, tidied: client cards with Board and Wiki, a toolbar for the list, a quieter client page, and a summary board that isn't all out of date

Dan's notes on Portal, four of them.

**The client cards** (`ClientCard` in `client-management.tsx`). The header strip that said "CLIENT" and carried faded Google Drive and GitHub icons is gone; so is the Care lifebuoy, which `CARE_UI_VISIBLE` was already hiding (§277), so `client-management.tsx` drops off the list in `care-hidden.test.ts`. A card now leads with the logo and name, a health dot beside the name only when it isn't green, and one line under it: the engagement and its end, or Lead, Paused, Suggested. The Pulse score stays as a small pill on the right, and delete shows on hover. Under that, one tinted row of three figures: devs, a month and retainer days (or working days), with the money ones still behind `canViewClientFinancials`, then the retainer bar. The foot has the faces of whoever is on the client (`client.people`, already in the list response) and two links, **Board** (`/app/portal/<slug>/tasks`) and **Wiki** (`/app/portal/<slug>/wiki`), which don't open the client page as well. The "— no docs yet" line is gone, and so are the GitHub helpers that only that header used.

**The top of the list.** The header now holds the actions: Summary board, Onboarding link, Add lead (Super Admin) and Add client. Under it are a few figures for the whole book (`BookFigures`): active clients, how many need a look (health not green), how many are waiting for review, and what it all comes to a month for those who can see money, when every priced client is in one currency. Then one toolbar row: the views on the left (Active, Suggested, Leads, Inactive, and Pending review, Onboarding links and Deleted only when something is in them) and search plus Select on the right. Tabs are quieter (brand tint for the active one, not a solid block). The "15 TOTAL" block and the "ACTIVE 15" label above the grid only repeated the tab's own count and are gone.

**The client page** (`client-detail.tsx`). Facts and decisions (§374) moves down to just above the bottom row of small cards: it's a reference to look things up in, not what the page is opened for. Projects shows only when the client has a project, and Integrations only when a connection is live (connected, or needing a reconnect), so an empty Projects card and a Jira invite "waiting for the client" no longer sit on every client. Both can be set up from Edit client, which gains **Projects** and **Integrations** (Admin and above, as before) in its rail. The two cards render there unnumbered (`number=""`). The page reads both lists before its early returns, and React Query shares them with the cards. `PORTAL_SECTIONS` moves `facts` after `proof` so the numbers still run in page order.

**The summary board** (`/app/portal/summary`). Every card said "Updated 84d ago · over 14d old — worth a fresh look" in amber. That was true: the notes are written by hand, and none had been touched in 84 days. A warning on every card warns of nothing, though, so two changes:

- A card now leads with the newer of its note and the client's latest published weekly update (§147), labelled "Note" or "Weekly update" with its age (`SummaryCard.headline`, picked in `assessClient`). The server reads each client's newest update in one `distinct` query, subject and date only.
- A stale line is dimmed and keeps its age in the same grey as a fresh one. The amber sentence is gone from the cards; the detail view still says a note is over 14 days old.

The rule in `client-summary.ts` stands: no derived judgement, and every line carries its age. Figures stay off the cards and in the detail view, as the existing test records.

## §395 — Dispatch writes each client a Friday summary of what was finished, and client cards show only figures that are set

**The Friday summary.** Dan asked for a clean, plain-English summary for every client each Friday, cheap to run, and based only on the tasks the developers finished. His answers to the plan: 4pm UK, top-level cards only (no subtasks), on the summary board only (no Slack).

- `src/lib/client-week-summary.ts` (pure):
  - `isSummaryTime` is a Friday in the 4pm hour in the UK.
  - `ukWeek` gives Monday 00:00 UK and the Monday's date as the week's key.
  - `WEEK_SUMMARY_SYSTEM` asks for two or three sentences, at most 60 words. It allows only what the titles say: no ticket numbers, no jargon, no guesses about impact or what's next.
  - `weekSummaryPrompt` sends the client's name and at most 40 finished titles, each cut at 120 characters.
  - `cleanWeekSummary` makes one paragraph and caps it at 420 characters.
- `src/server/client-week-summary.ts` handles each active client:
  - Already written this week: nothing.
  - Nothing finished since Monday: stored as an empty week with no AI call.
  - Otherwise: one light-tier call, logged as `DISPATCH` / `client-week-summary`.
  - The tasks are this workspace's, top-level (`parentId: null`), `DONE`, and `completedAt` since Monday. `archivedAt` is deliberately not filtered, because the nightly auto-archive can tidy a done card away mid-week.
  - Under the AI budget's hard stop (`skipForAiBudget`), or with no AI key, only empty weeks are recorded.
  - One failed client doesn't stop the rest.
- `/api/cron/client-week-summary` runs through `forEachWorkspace`, so suspended businesses are skipped. `deploy/crontab` calls it at :00 and :30 past 15 and 16 UTC on Fridays. Only runs in the UK's 4pm hour write anything, so it follows the clocks, and the :30 run retries a failed client. `cron-watch.ts` gives it an 8-day gap.
- Stored on `WorkspaceClient`: `weekSummary`, `weekSummaryAt`, `weekSummaryWeek` and `weekSummaryTasks`. These are new optional columns, so `db push` applies them.
- The summary board treats it as a third lead line (`SummaryHeadline.source: "dispatch"`), labelled "Dispatch · Friday summary". The newest line wins, and on a tie a person's own words do. The detail view shows the summary above the note, with "Written from N finished tasks on the board". It is never shown to the client.

Cost: roughly 1–2k tokens in and under 200 out per busy client, once a week, on the light model.

**Client cards show only figures that are set.** The Portal card's figure row showed "— a month" and "— days" for clients with no cost or retainer. It now shows only what's set: devs always, a monthly cost when there's a priced figure in one currency, and retainer or working days when there are some. Mixed currencies and unpriced developers no longer show "mixed" or "n/a".

## §396 — Client cards get a touch of the client's colour, and "need a look" comes off Portal

**"Need a look" is gone.** The figure at the top of Portal counted every client whose health wasn't green, in amber. On the day Dan looked it said 10 of 15, which reads as panic over a book that mostly needed nothing. It's gone from the header (`BookFigures`), and so is the amber dot it put beside a client's name on each card, at Dan's word ("not in the header or cards for right now"). The Pulse score pill stays: it is a number, not a verdict. `client.health` is still computed and returned; nothing on the list shows it now.

**A touch of colour.** Each Portal client card has a soft wash of the client's colour from its top corner (a `linear-gradient` of `color-mix` at 16% fading out by 70%), and a client with no logo gets its initial on a tile in that colour. The colour (`src/lib/client-colour.ts`) is:
- the brand's own colour from the client's design system: the first primary, then secondary, colour that isn't near-white or near-black;
- otherwise a steady hue from the client's name, so every card gets one and a client always gets the same one.

`listDerivedClients` reads the design systems' tokens in the same `Promise.all` as the rest of the card's data and returns `brandColour`. It's decoration only: the colour never means anything about the client. Checked in light and dark.

## §397 — Dispatch and the phone assistant answer on OpenAI or Gemini when there's no Anthropic key

**Why.** A business can sign up with any AI provider, but Dispatch and the Foundry OS phone assistant called Anthropic's tool-use API directly. Without an Anthropic key they refused ("needs an Anthropic key"), even with a working OpenAI or Gemini key in Settings.

**One layer for the assistants: `src/server/assistant-model/`.**
- `providers.ts` (pure): `chooseAssistantProvider(ws, only?)`.
  - Anthropic first, whenever the business has an Anthropic key. Every business that works today, Gitwork included, answers exactly as before.
  - Otherwise the provider chosen in Settings → Integrations if it has a key, then OpenAI, then Gemini.
  - Keys come through `aiKeyFor(..., "workspace")`, so a business that may not use Gitwork's keys never borrows them.
  - Groq and a local model are left out on purpose: tool calling has to be reliable when tools change client records.
- `ASSISTANT_MODELS`:
  - Anthropic keeps `DISPATCH_MODELS` (Haiku 5.5 / Sonnet 5.5).
  - OpenAI: `gpt-5-mini` / `gpt-5`.
  - Gemini: `gemini-flash-latest` / `gemini-pro-latest`. These aliases move to Google's newest models, so they don't retire.
  - Version-pinned with a review date, like `LIGHT_MODELS`.
- `anthropic.ts` makes the calls Dispatch and the phone made before, unchanged: thinking off for Haiku, adaptive thinking with the server-side fallback otherwise, streaming when there's somewhere to stream to, and the same cache points.
- `openai-compat.ts` covers OpenAI and Gemini through the Chat Completions API they both offer (Gemini through its OpenAI-compatible endpoint).

**Chats keep one shape.** Every chat is still stored as Anthropic content blocks (text, image, `tool_use`, `tool_result`), whatever answered. Slack, the purge, Tune Dispatch, the MCP and the old-chat replay read one format. `openai-compat.ts` translates both ways:
- **On the way out:**
  - System blocks join into one system message, and Anthropic's thinking blocks are dropped.
  - A `tool_use` becomes a `tool_calls` entry, and each `tool_result` becomes a `tool` message.
  - Text that followed the results (the "last lookup" line) becomes a user message after them.
  - A tool result's pictures, which Chat Completions can't carry in a tool message, follow as a user message.
  - A failed lookup is prefixed "Error:".
- **On the way back:**
  - Tool calls become `tool_use` blocks, streamed pieces reassembled in order.
  - A missing id is made up, and arguments that aren't valid JSON go to the tool as `_unreadable`, so the tool's own check says what was wrong.
  - Gemini 3's thought signature is kept on the block as `provider_extra` and sent back as `extra_content`, which Gemini requires.
  - A reply with tool calls counts as `tool_use` even when Gemini says "stop".
- **Tool schemas:**
  - Gemini rejects a whole request over one unknown JSON-schema keyword. `geminiSchema` keeps only the subset it accepts: no `additionalProperties`, `maxLength` or `pattern`; `["x", "null"]` becomes `nullable`; enums only on strings.
  - A tool with no inputs declares no parameters on Gemini.
  - OpenAI gets the schema less `$schema`.
- **Settings:**
  - `reasoning_effort` goes only to models that take it (the GPT-5 family and o-series; Gemini 2.5 and later), with 3,000 tokens of headroom on the output cap for the thinking.
  - OpenAI gets `max_completion_tokens`; Gemini's compatibility layer gets `max_tokens`.

**A chat stays on its provider.** `DispatchConversation.model` already fixed a chat's model, and `providerOfModel` reads the provider from it. If that provider's key has gone, Dispatch says so and suggests a new chat. It doesn't replay an Anthropic history (thinking signatures and all) into another provider.

**What moved onto it:**
- Dispatch's `runTurn`: the panel, Slack, the MCP's `ask_dispatch` and test questions.
- Small talk (still `toolChoiceNone`: nothing can be looked up).
- Draft with Dispatch.
- The phone assistant, including its approval stop and `resolvePending`. On Anthropic the phone keeps the business's own model choice. On OpenAI or Gemini it uses the stronger assistant model, because a model picked for summaries may not handle tools well.

**Cost and the budget.**
- Every call is logged with its real provider (`openai` / `gemini`), so it counts in the AI budget and its hard stop as other providers' spend (§376).
- New price rows: `gpt-5`, `gpt-5-mini`, and Gemini's two aliases. The Gemini rows use the higher published rates (Flash at its 2027 list price, Pro from 1 Dec 2026), so the hard stop errs early.
- The callers check the budget and the workspace gate as before. The two new SDK files are recorded as delegates in `ai-budget-gate-coverage.test.ts`.

**Wording.** "Needs an Anthropic key" now reads "needs an AI key in Settings → Integrations: Anthropic, OpenAI or Gemini", in Dispatch, small talk, drafts, the phone and the MCP. A failure on another provider names it ("OpenAI: …").

**Tests:**
- `assistant-model/__tests__/providers.test.ts`: the order, no borrowed keys, a pinned chat, and model → provider.
- `assistant-model/__tests__/openai-compat.test.ts`: translation both ways, pictures, errors, Gemini schemas, made-up ids, stop reasons, reasoning effort, and a streamed Gemini step reassembling a split tool call with its thought signature.
- `dispatch/assistant/__tests__/other-provider.test.ts`: a Dispatch question on an OpenAI-only business looks something up with `search_knowledge`, answers, stores blocks and logs OpenAI usage; an Anthropic chat whose key has gone says so; no key at all names the three.

**Not done yet.** It hasn't been tried against the live OpenAI and Gemini APIs: no key was to hand. Do that first, one question each that uses a tool. Dispatch's library still needs an Anthropic key to read scans and pictures.

## §399 — Every wiki page has a link that opens on it, for the team and the client alike

*Numbered §399 because main already had a §397 and an open PR (#1152) also claimed §397.*

A link to a page in a client's wiki opened the dashboard. Developers shared Pages from the team's
wiki, whose address is `/app/portal/<client>/wiki#pages`, and that went wrong three ways:

- **The `#pages` never reached the server.** A teammate who wasn't signed in was sent to sign
  in, and the redirect kept only the path, so they arrived on the dashboard.
- **A client can't open `/app` at all.** The team's address is no use to them.
- **Nothing pointed inside Pages.** At best a link opened the section on its first page, never
  the page meant, never a heading on it.

**One link for everyone: `/wiki/<client>?section=…&page=…&at=…`** (`src/lib/wiki-forward.ts`,
`src/app/wiki/[slug]/page.tsx`). It carries no share token, so it's safe to paste anywhere.
It opens on that place for whoever follows it:

- **A Gitwork login** goes to the wiki in Portal (as in §385), now with the page and heading.
- **A client user signed in to that client's wiki** goes to their own copy (`/wiki/<client>/<token>…`).
  Only a wiki-access cookie that verifies for that wiki gets its token.
- **Anyone else** is sent to the portal sign-in and comes back to the same link. A Gitwork address
  entered there now goes on to the team sign-in with the link as its `callbackUrl`, instead of
  dropping them at HQ.

  This reverses §385's "signed out stays a plain 404". The sign-in page says the same for every
  slug-shaped address, so it still confirms no client's name. A link-preview bot still gets a
  404. A share token still wins over a slug, and the legacy token redirect keeps the section,
  page and heading.

**"Copy link" gives it.**

- **Every page's header** (`WikiPageHeader`, both the team's wiki and the client's) has Copy
  link for the section that's open: a tab folded into a page, such as Course requests, links to
  itself. It's icon-only on a phone.
- **Pages** has one per page, beside Edit, and a small link after every heading and FAQ
  question.
  - It shows on hover or focus, and always on a touch screen.
  - Anchors are the heading's words (`src/lib/wiki-pages/anchors.ts`), so the team's copy and
    the client's agree.
  - A link to a heading opens on that page, scrolls to the heading, opens a question it names,
    and washes it briefly (`[data-wiki-landed]`).
  - Headings get anchors only on Pages: `renderWikiMarkdown` takes them as an option, and every
    other caller is unchanged.
- **The toast says who it opens for.** A team-only page says only Gitwork can open it. When the
  browser refuses the clipboard there's a fallback, and if that fails too, the toast shows the
  link to copy by hand.

**The addresses keep up.**

- **The client's wiki** already put `?section=` in its address. Pages adds `?page=` and `?at=`,
  and leaving Pages drops them.
- **The team's wiki** keeps its `#section` and adds `?page=`/`?at=`. It also reads a `?section=`
  and drops it once the hash says the same. A `?page=` alone opens Pages.

**Sign-in keeps the destination.**

- The middleware's `callbackUrl` now keeps the query string.
- `/login` puts the hash back: the browser keeps it across the redirect, so the page can add it
  to the `callbackUrl` (`carriedHash`, a section's name only). Every existing `…/wiki#board` and
  `#monitors` link in notifications, Slack and email now survives a sign-in too.

Tests: `src/lib/__tests__/wiki-forward.test.ts` and `src/lib/__tests__/wiki-page-anchors.test.tsx`.

## §400 — A client switch comes first, so Dispatch never counts the wrong client's board

Asked "how many open tasks on Wedge?" from the Dispatch panel, which had opened on After Desk
(the last client used), Dispatch said "The current client is After Desk… I need to switch to it
first", then "Wedge has 16 open tasks. None are overdue, 7 are in progress". The source under it
read "After Desk board". The figures were After Desk's: Wedge had 11 tasks in progress alone,
one of them three months overdue.

The model is told to call `switch_client` on its own, then look things up. This time it called
the switch and the board count in the same round. Every call in a round ran at once against the
client the round began on, so the count read After Desk, and the next round's answer called it
Wedge's.

- **A switch in a round now runs first** (`src/server/dispatch/assistant/round.ts`, used by
  `runTurn`).
  - The round's other lookups run on the client it moved to, which is what the model meant.
  - If the switch didn't happen (no client by that name, or two that match), the other lookups
    are not run at all and say why. Reading the old client is never the fallback.
  - A second switch in the same round is refused.
  - A round without a switch runs as before, all at once.
- **Dispatch switches without comment.** The prompt now tells it not to say which client the
  chat was on or that it's switching. The picker already follows the switch.

Tests: `src/server/dispatch/assistant/__tests__/switch-round.test.ts`.

## §401 — Backstage's cards fit the space they have, a person's facts come from their own record, and Admins' profiles drop Achievements and Activity

**The Backstage cards fit the space they have.**
- **Measured against the grid's own width, not the window's.** The cards are `@container`
  breakpoints in `backstage-overview.tsx`. The grid sits beside the sidebar, so at a 1440px
  window the six cards were ~160px each and every line of copy wrapped.
- **One row only when each card gets about 180px or more.** Each count of column units (3–6)
  has one width for that, kept in the `ROW` table.
  - Below that width the grid is two columns, and one column below 512px.
  - Six units also get a three-column step: three cards, then one card beside Team.
- **Team today moves to the end of the row.** It is two units in the single row and one in two
  columns. When the card count is odd it takes the whole last row, so no row has a hole.
  Checked at 480–1200px for every card combination a role can see.
- **Every card looks the same.**
  - Expenses shows a figure ("awaiting review") like the others, instead of an icon and a
    sentence.
  - Every card's figure sits at the top, so the figures line up across the row however many
    lines the copy under them wraps to.
  - The Commitments strip lost a tooltip that only repeated its own text.

**A person's facts come from the record their profile shows.** Someone can have two Staff
records linked to one login: the Staff profile, Backstage → Me and HR documents open the oldest.
`staffFactsByUser` used the newest, so the holiday year in Backstage and on the Time off card
could run from a start date the person's own profile didn't show. It now takes the oldest
linked record too, and an email-only match never beats a linked one.

**Admins' and Super Admins' profiles don't show Achievements or Activity.** Both measure
delivery work (stand-ups, tasks on the plan, tasks done), which isn't what those roles are
there to do. Activity carried Placements, which go with it on those profiles.

Tests: `src/server/__tests__/staff-facts-oldest-record.test.ts`.

## §402 — HR runs employee records without the developer-hiring permission

Siân runs Gitwork's own staff records. Adding someone to Staff and editing their details (job
title, department, type, start date, manager, preferred name, pronouns) needed `code.manage`.
That is the roster-and-developer-analysis permission, granted to her only because the People &
office preset (§116) carries it. Setting someone's holiday days needed `backstage.approve`. HR
work hung on two permissions that aren't HR's.

- **`hr.manage` is enough for all three.**
  - A new gate, `canEditStaffDirectory` (`code.manage` or `hr.manage`), guards
    `PATCH /api/staff/[id]` and `POST /api/staff`.
  - The profile's Edit on Overview follows it (`profileAccess.editDirectory`), and so do the
    roster's Add someone and Create profile.
  - `canSetLeaveAllowance` and reading someone else's allowance (`getLeaveAllowance`) accept HR
    as well as approvers, still only for people HR looks after and never their own unless an
    Admin.
- **The developer side stays `code.manage`.**
  - Without it, the developer switch isn't shown in the details or Add someone dialogs, and
    isn't sent.
  - The route drops it if it arrives anyway, refuses removing a GitHub handle, and refuses
    adding someone marked as a developer.

Tests: `src/server/__tests__/hr-runs-records.test.ts`; `src/lib/__tests__/hr.test.ts`
(`editDirectory`).

## §403 — HR documents keep their earlier versions

A new contract used to be a second upload sitting beside the old one until someone deleted it,
and deleting was for good. Now HR can replace a file, and the one it replaces is kept.

- **Replace** sits on every document that is a file (not a Drive link or a request), for HR only.
  It goes through `POST /api/staff/documents/[docId]/file` (`replaceDocumentFile`). The file is
  checked by its contents like any upload. The title, type, expiry, who can see it and its place
  on the required checklist stay as they are. A person's upload still waiting to be checked is on
  file once HR replaces it. With Drive on, the old copy goes to Drive's bin and the new one is
  copied.
- **The old file becomes an earlier version** (`StaffDocumentVersion`). It is stored the way
  every upload is and deleted with the document. Replacing is written to the HR access log like
  any add (*Contract: replaced (v2)*).
- **A history line** under a replaced document reads like *v3 · replaced 12 Dec by Siân · 2
  earlier* (`historyLine`). Clicking it lists the earlier files with their dates and an Open
  button (`…/file?version=<id>`). Opening one is logged like any other download.
- **HR only.** The person sees the current file and nothing of its history. An earlier version
  asked for by anyone but HR is the same 404 as one that doesn't exist.
- **Not logged, on purpose:** changing a document's title, expiry or who can see it. Dan asked
  for that to stay out of the log.
- **Left out:** comparing versions and restoring one. To go back, open the earlier file and
  replace with it.

Tests: `src/server/__tests__/hr-documents.test.ts` (replacing, the history, who can open an
earlier file, deleting with the document), `src/lib/__tests__/hr-documents.test.ts` (the line).

## §404 — The team calendar takes the full width, and a day's details fly over it

Backstage's Team calendar kept a fixed 320px column beside the grid for the selected day. That
column squeezed every day cell, so meeting names were cut short.

- **The grid takes the whole card.**
- **A day's details open in a flyover.** Click a day and a raised panel (Elevation 3, a close
  button) opens over the calendar beside it, on whichever side has room. It sits level with the
  day's row, and is aligned to the row's bottom edge in the lower half so it stays inside the
  calendar. Escape, a click elsewhere or clicking the day again closes it, and changing month
  closes it too.
- **On a phone nothing changes.** Below `lg` the selected day's details sit under the grid as
  before.

`src/components/backstage/calendar-tab.tsx` (`selectDay`, `FlyoverPlace`, `DayDetail`'s
`floating`); DESIGN.md "Day details". Checked on `/demo/backstage` at 1440, 1024 and 375 wide,
in light and dark mode. At 1024 every column's panel stays inside the calendar. There, the
middle column has no room either side, so its panel overlaps the day a little.

## §405 — Leave, the team calendar and HR's records over MCP; Handover comes off Backstage

**MCP tools for people (`src/server/mcp/people-tools.ts`).** Fifteen tools, each running as the
person calling it through the same functions the Backstage and Staff pages use, so they can do
exactly what those pages let them and nothing more.

- **Leave and the calendar** (the `backstage` module): `list_leave`, `get_leave_allowance`,
  `request_leave` (an approver can book it for someone and approve it in one step),
  `update_leave`, `cancel_leave`, `decide_leave`, `set_leave_allowance`, and `get_team_calendar`
  (who's off and the public holidays, for a month or one day).
- **Employee records** (the `codeclear` module, Staff): `list_staff` (all, employees only, or
  contractors and developers), `get_staff_record`, `update_staff_record`, `update_employment`,
  `list_staff_documents`, `request_staff_document`, `get_hr_overview`.
- **A name means one person or it's a question.** `pickOne` takes an id, an email or a name
  (exact, then a unique partial match). Two possible people is an error naming both, never a
  guess.
- **The personal tier stays off the MCP.** Date of birth, address, NI and ID numbers and
  emergency contacts are encrypted and logged on every read, and don't go to an AI. No tool
  reads them, and a test fails if one does. Guests are refused every tool.
- Settings → MCP lists them under "People, leave and calendar". Staff documents are People's,
  not Docs'.

**Handover comes off Backstage.** Its card, its area and its `?area=handover` link are gone, and
so are `handover-tab.tsx`, `handover-detail.tsx`, `use-handover.ts` and the client fetchers.
`src/server/handover.ts`, `/api/backstage/handover` and the tables stay, so nothing anyone wrote
is lost. Backstage's cards now come to five column units at most.

**The Calendars picker groups people.** Employees first (an Employee or Director on their Staff
record who isn't a developer, `isGitworkStaff`). Contractors, developers and anyone without a
record go under "Contractors and others", folded away unless one of them is already shown. You
are always in the main list. A business with nobody marked an employee keeps one plain list.
`listCalendarConnections` sends `isEmployee`; the split is `src/lib/backstage/calendar-picker.ts`.

Tests: `src/server/mcp/__tests__/people-tools.test.ts`,
`src/lib/backstage/__tests__/calendar-picker.test.ts`, and
`src/server/__tests__/handover-wiring.test.ts` (Handover is off Backstage and its data is kept).

## §406 — Every Backstage and HR action over MCP

§405 put leave, the team calendar and the core of a Staff record on the MCP. This puts the rest
of Backstage and HR there, so nothing on those pages is out of Claude's reach except what is
kept off on purpose. 41 more tools, 56 in all. The MCP has 252.

**Backstage** (`src/server/mcp/backstage-tools.ts`, the `backstage` module):

- **Absences and cover:** `list_absences` (today, or a month), `mark_absence` (AWAY, ILL, WFH
  or APPOINTMENT, a day or a run of days, with a developer covering one client),
  `end_absence_cover`, `delete_absence`, `list_cover_options`, `list_client_covers`.
- **Expenses:** `list_expenses` (with totals by currency), `get_expense`, `submit_expense`,
  `update_expense`, `delete_expense`, `review_expense` (approve, reject, reimbursed).
- **Running it:** `get_leave_request`, `get_staffing_alerts`, `set_leave_approver`,
  `get_availability_digest` and `set_availability_digest` (the morning who's-off post),
  `get_delivery_timeline` (each client's feature blocks and milestones for a month).
- **Calendars:** `list_calendar_connections`, `get_calendar_events` (connected Google
  Calendars), `get_public_holidays` (by country, or the team's countries).

**HR** (`src/server/mcp/hr-tools.ts`, the `codeclear` module, Staff):

- **Records:** `create_staff_record` (a person without a login, a login's record, or your own),
  `archive_staff_record`, `merge_staff_records`, `delete_staff_record`. Archive, merge and
  delete write the same audit entries as the Staff routes.
- **What a record shows:** `get_staff_activity` (tasks by week, placements, upcoming leave,
  allowance), `get_staff_access_log` (who looked and what changed, never the values).
- **Documents:** `add_staff_document_link` (a Drive link), `update_staff_document` (accept or
  send back an upload, or change its title, expiry or visibility), `delete_staff_document`,
  `retry_staff_document_drive_copy`, `get_staff_document_settings`,
  `update_staff_document_settings`.
- **Suppliers:** `list_suppliers`, `create_supplier`, `update_supplier` (archive too).
  `update_employment` now takes the supplier a person comes through.
- **Public pages:** `get_public_profile`, `update_public_profile` (through the page's own
  schema; only the person can publish their own), `unpublish_public_profile`.
- **Your own developer details:** `get_my_developer_details`, `update_my_developer_details`.
- `update_staff_record` now takes the developer switch and removing a GitHub handle, for whoever
  edits staff records (not HR alone), as on the page.

**The rules the page keeps, kept here.** Each tool calls the server function the page calls and
adds the checks the page's route adds on top: Admin for the delivery timeline, the morning post
channel and approvers; HR for suppliers; Edit staff records to hide someone's page. Guests are
refused every tool. A name means one person or it's a question (`pickOne`, now in
`src/server/mcp/people-shared.ts` with the other shared helpers).

**Kept off on purpose.** The personal tier (date of birth, address, NI and ID numbers, emergency
contacts) and document files: titles, dates and status only. Commitments, whose to-dos are My
work and never go to an AI (§291). The Desk's mail. Receipt images. Tests fail if any of the
first three becomes reachable.

Settings → MCP lists them under two areas now: "Backstage: leave, absences, expenses and
calendar" and "People and HR".

Tests: `src/server/mcp/__tests__/backstage-tools.test.ts`, `hr-tools.test.ts`, and
`people-tools.test.ts`.

## §407 — Studio over MCP

**What changed.** Studio's saved designs can now be made, read, changed and checked over MCP. That
covers all three kinds: Canvas templates, App Screenshots sets and App Icons sets. They are 22
tools in `src/server/mcp/studio-tools.ts`. Each goes through the same store the Studio page saves
to (`src/server/studio-templates.ts`), so a design made here opens in Studio under its client, and
one made in Studio can be read and changed here.

- **What there is:** `list_studio_options` (sizes, templates, fonts, store sizes, devices,
  layouts, backgrounds, languages, icon shapes and platforms), `list_studio_brands`,
  `get_studio_brand`.
- **Designs:** `list_studio_designs`, `get_studio_design`, `save_studio_design`,
  `update_studio_design`, `duplicate_studio_design`, `delete_studio_design`.
- **Canvas:** `create_studio_canvas` (a template, in the client's brand, at a size, with your
  words), `add_studio_layer`, `update_studio_layer`, `remove_studio_layer`,
  `set_studio_background`, `resize_studio_canvas` (Studio's own re-lay rule, `adaptDoc`), and
  `rebrand_studio_canvas` (Studio's own re-skin, `reskinDoc`).
- **App Screenshots:** `create_studio_screenshots` (one scene per headline),
  `update_studio_screenshots`, `set_studio_translations`.
- **App Icons:** `create_studio_icons`, `update_studio_icons`.
- **Checks:** `check_studio_design` runs the checks the page runs before a download. That is the
  brand checks for Canvas, the store checks for App Screenshots, and artwork and platforms for App
  Icons.

**The brand on the server.** The tokens-to-brand builder moved out of `brand.tsx` (a client
component) into `src/components/studio/brand-core.ts`, which has no React and no browser code.
`brand.tsx` re-exports it, so nothing on the page changed. `src/server/studio-brand.ts` builds a
client's brand from its design system the way the page does, so templates, re-skins and checks
here match what Studio draws.

**Pictures.** Every MCP reply strips `data:` URIs (`tool-kit.ts`), and an uploaded picture lives
in a design as one. So a design read here shows `[image]` where each picture is. Writing a design
back with `[image]` (or a null) in the same place keeps that picture, matched by layer or scene
id, so reordering doesn't lose one. New pictures are https links served through Studio's image
proxy, so the browser can draw them into a download.

**What it can't do.** Downloads (PNG, JPEG, the icon sets, the store zip) are drawn in the
browser, so every tool that makes or changes a design says to open Studio to download it.

**Rules.** The page's own: the `studio` permission, the caller's workspace, and access to the
design's client. `studio-templates.ts` gains `getStudioTemplate`, `updateStudioTemplate` (name
and/or doc, with the same checks as a new save) and `listStudioDesigns`, each behind the same
permission check. In the module map the tools sit in Labs, where `/app/studio` is.
`check_studio_design` counts as a read. Settings → MCP shows them under a new Studio area.

Tests: `src/server/mcp/__tests__/studio-tools.test.ts`.

## §408 — Studio saves to the client's Drive, in Creatives / Social

**What changed.** Studio has a **Save to Drive** button next to Download in each mode. It sends
exactly what Download would make to the client's own Google Drive folder (the link on the client
record, `WorkspaceClient.googleDriveFolderUrl`). Download is unchanged.

- **Where it goes:** a `Social` folder in the client folder's `Creatives` folder. Creatives is
  looked for at the top and one level down, and "Creatives", "Creative" and "03 Creative" all
  count. With no Creatives folder, it goes in a `Social` folder at the top of the client folder.
  If the Social folder is missing, it is made. The toast says where the files went.
- **What goes:** Canvas sends this size or slide, all slides, or all sizes, as images rather than
  a zip, so they can be opened and shared in Drive. App Screenshots sends every image the Download
  button would make. App Icons sends the catalog zip, named after the app.
- **When it shows:** only when a client is picked and has a Drive folder linked. It never shows
  for the house brand, or for a client with no folder. `/api/design-systems` now says
  `driveLinked` for each client, and the brand context turns that into `driveSlug`.

**How.** The images are drawn in the browser as for a download (`rasterizeOne`, `rasterizeAll`
and `buildIconZip`, split out of the download functions), then posted to `/api/studio/drive` in
batches under the server's 25MB upload limit (`src/components/studio/drive-save.ts`).
`src/server/studio-drive.ts` finds or makes the folder and uploads with the person's **own**
Google sign-in, as the Drive card reads with it. Drive's own sharing therefore decides whether
they can add to the folder.

**Rules.** The `studio` permission, the caller's workspace, and access to the client. Only PNG,
JPEG and zip are accepted, at 20MB a file. If Google refuses, the message says to check edit
access in Drive or to connect Google, rather than failing quietly.

⚠️ Foundry's Google grant is `drive.readonly` + `drive.file`. That is enough to find the folders
and to create a folder and files in them, but it has not been tried against every shared-drive
setup. A refusal is reported, not hidden.

Tests: `src/server/__tests__/studio-drive.test.ts`.

## §409 — Docs over MCP is Press-first

**Why.** Since §341 nobody can start a Blocks (section-builder) document in Docs, but the MCP still
did: `create_document` defaulted to a PROPOSAL seeded with sections, costs and a timeline. Its
`update_document` wrote sections, even onto a Press document where nothing shows them. Its
`get_document` and `export_document` only made sense for Blocks.

**What changed.**
- **`create_document` makes a Press (Word) document only**, as Docs' New document → Blank does:
  the house cover, header and footer, in the business's own name. A new `content` field
  (markdown) writes the body in the same call. A caller still sending a Blocks `documentType`
  gets a plain refusal pointing at `create_press_from_template`.
  `MCP_CREATABLE_DOCUMENT_TYPES` is now `["PRESS"]`.
- **`update_document`** edits details only: title, status, summary, product, client name,
  labels, and the client it belongs to (`client`, or `"none"`). `sections` is gone; the words
  are `set_press_content` / `append_press_content`. Status ARCHIVED also sets `archivedAt`, as
  Docs' Archive does, and leaving ARCHIVED clears it.
- **`get_document`** returns a Press document's words as plain text. An older Blocks document
  still comes back as its sections.
- **`export_document`** defaults to **DOCX** for Press, which returns the address of the Word
  file (`/api/documents/<id>/file`). PDF and PRINT are refused for Press with "print it from
  Press".
- **`list_documents`** filters by every stored type, PRESS and DECK included (it used to offer
  only the types the MCP could create).
- **New tools:**
  - `duplicate_document` copies a Press document: the Word file, labels and priced lines, for
    the same client or another. It does not copy an invoice's paid or due dates, or the
    sign-offs (`src/lib/document-copy.ts`).
  - `archive_document` archives a document, or restores one, on the app's owner-or-admin rule.
  - `add_document_to_wiki` puts a document in, or takes it out of, a client's wiki Documents
    (Portal's "Add to wiki").
- **Stale wording fixed:** `list_signature_requests` points to `send_press_for_signature`.
  `create_project` says a won Press quote's priced lines become the budget.
- **A bug in the app's own Duplicate:** `POST /api/proposals/[id]/duplicate` never copied
  `pressDoc`, so a duplicated Press document arrived with no Word file. It does now.

**Not done, and why.** Press versions, Drive backup and "save as template" still read sections
only, so a Press document has none of them yet. Insert → House blocks are HTML pasted in the
browser, with no markdown form for `append_press_content` to use.

Tests: `src/server/mcp/__tests__/docs-press-tools.test.ts`.

## 410. Leave-request emails only for Gitwork staff, with a link that works

A developer's leave request was emailing every approver, and the email's link was relative (`/app/backstage`), so it went nowhere from a mail client. Both Backstage emails (leave and expenses) now link to the absolute `approvalsUrl()`, on the approvals tab. `notifyLeaveSubmitted` (`src/server/backstage.ts`) now sends the email only when the requester is Gitwork staff by their Staff record (`isGitworkUser`: an Employee or Director who isn't a developer). A developer's request still reaches the approvals queue and the approvers' bell; only the email is dropped. Someone with no Staff record yet counts as not Gitwork, so gets no email either. Test: `src/server/__tests__/leave-email-gitwork-only.test.ts`.

## 411. Expense emails only for Gitwork staff, and overlapping avatars drawn the house way

- **Expenses** follow leave (§410): `notifyExpenseSubmitted` emails approvers only when the claimant is Gitwork staff (`isGitworkUser`). A developer's expense still reaches the approvals queue and the bell.
- **Avatar stacks** (task assignees, `AssigneeStack`; Staff's current-client stacks) drew a white ring round each disc, which in dark mode was a bright outline, and the ring sat on an inline span taller than the avatar, so it showed as a bigger circle with a gap. The ring is now the card's own surface (`--surface-0`, as HQ's client cards already did) on an `inline-flex` wrapper the avatar's size, so overlapping discs read as cut-outs in both themes.

## 412. A stretch of leave is one bar on the team calendar

Each day of a leave drew its own chip, squared off where it carried on but stopping at the cell's padding, so three days off looked like three broken pieces with the name repeated. `LeavePill` (`src/components/backstage/calendar-tab.tsx`) now reaches over the padding and the 1px grid line on the side where the leave carries on, so the days join into one bar, rounded only where the leave (or the week row) starts and ends. The avatar and name show on the first day, and again at the start of each week row; the other days carry the name for screen readers only.

## §423 — Documents carry the business's brand all the way through

Another business could brand the app (§271), but its documents still leaked Gitwork in places,
had no look of their own beyond the accent colour, started with no templates of their own, and
handed out links on our domain even when it had verified its own. All four are fixed. Gitwork
sees no change: every new behaviour keys off the workspace, and Gitwork never has a document
theme.

**1. The leftovers.** For a business other than Gitwork:

- New signature blocks use the DocuSeal field "Supplier Signature" (`supplierSignatureVariable`).
  The stored `type: "gitwork"` and the old "Gitwork Signature" key still work, so sent documents
  are unaffected. `rebrandValue` maps the key in the contract blueprints, and now also turns any
  Gitwork email or URL it cannot pair into the business's own (or a visible gap).
- The sign-off strip says the business's name, not "Docs by Gitwork". The lockup labels read
  "Your brand" / "Client × your brand" (the enum values stay). The supplier option in the
  signature editor shows the business's name.
- Settings → Documents placeholders, the Pulse report footer (`pulseReportFooter`), Care's reply
  author (`supportAuthorLabel`), its forwarding address (`careIntakeAddress`: a plus-address on
  the business's Branding email, or none) and its AI draft prompt (`support-draft-prompt.ts`).
- Drive backup: the copy's closing line names the business, its folders are
  "<Business> Docs Backup" and "<Business> Client Archives" (new folders only; an existing one is
  found by its id), and a signature table no longer prints the raw `gitwork` type.

**2. The document theme.** `WorkspaceBranding` gains `docHeadingFont`, `docBodyFont`,
`docPrimaryHex`, `docSecondaryHex`, `coverStyle`, `coverImageUrl` and `letterhead`
({ logoPosition, addressLines, footerLines }). `src/lib/doc-theme.ts` resolves them
(`resolveDocTheme`, null for Gitwork always). Fonts are only the faces Press embeds (Inter,
Fraunces, DM Serif Display), and a test fails if one isn't. Where it shows:

- Press: the cover palette (primary as accent, secondary as the dark panel), faces, logo
  alignment, letterhead address under the tagline, footer lines, and the default cover for a new
  document. Threaded through every creator: the proposals route, the MCP, the cover route and the
  Press suite (`press-theme.ts`, `pressBodyOptions`).
- Blocks: the cover picture when a document has none, and the letterhead strip.
- `/docs/[token]` and `/sign/[token]` (and so the PDF): the `--brand-*` scale follows the primary
  colour and the faces apply inside `[data-business-theme]` (`documentPageCssFor`).
- E-sign emails: the house violet is swapped for the primary, clamped for AA
  (`EmailBrand.accentHex`).
- Drive backup HTML: faces and heading colour inline, since Drive drops `<style>`.

Settings → Branding has a Documents group with the controls, contrast warnings
(`doc-theme-warnings.ts`) and a live cover and page (`document-theme-preview.tsx`).

**3. Starter templates.** `createBusinessWorkspace` gives a new business its own proposal, SOW,
SLA, MSA, NDA and change order (`src/server/documents/business-templates.ts`), written as the
business, on slugs `<workspace>-<type>-starter` because `DocumentTemplate.slug` is globally
unique. Create only, never Gitwork, and a failure never stops a business being made. For existing
businesses: `npx tsx scripts/seed-business-templates.ts` (dry run) then `--apply`. Press starters
are code, already built as the business, so there are none to seed.

**4. Links on the business's own domain.** `src/lib/public-links.ts` (`publicLinkUrl`) and
`src/server/public-links.ts` build every public link on the verified custom hostname, else the
app's origin as before: document share (editor, Press), signing links (panel, Press, the send
email), the scan report, the client timeline, onboarding and Jira connect links. The `(app)`
layout passes the host to `usePublicLink()`. A document's link on a custom host is the short
`/{token}`, which the middleware rewrites; every other kind keeps its path.

**Traps.**
- The custom host must serve every public path, not only `/{token}`: the reverse proxy and its
  certificate have to route the whole host to the app. Check that before verifying a hostname.
- The page renderers set faces inline, so the theme's font rules use `!important`, scoped to
  `[data-business-theme]`. Nothing carries that attribute for Gitwork.
- The completion email's fallback origin and Care's Slack digest link stay on the app's own host:
  they are where the server fetches the PDF and where staff sign in, not client copy.

Schema: none (the theme lives in the existing `Workspace.branding` JSON).

Tests: `src/server/__tests__/white-label-sweep.test.ts` (every builder as "Acme Studio Ltd" has no
Gitwork; as Gitwork, unchanged), `document-theme.test.ts` (incl. the Press golden hashes with a
theme passed for Gitwork), `public-links.test.ts`, `documents/__tests__/business-templates.test.ts`.

## 420. Businesses: a page each, support with consent, help requests, and delete with 30 days to change your mind

**What changed.** Four things for running businesses other than Gitwork. Gitwork sees no change: every one keys off the workspace and refuses Gitwork's own.

- **A page per business** at `/app/platform/businesses/[id]` (platform admins only, 404 for anyone else). The console's list opens it; Demo Co's console keeps the old dialog (`businessView="dialog"`). Tabs: Overview (counts, AI spend this month, last active, open help, live support grant), Edit (name, slug with a clash check and a warning that links change, owner transfer, seat limit, custom hostname, sign-in domains, modules, AI keys; optimistic concurrency on `updatedAt`; Gitwork gets modules and AI only), Notes (`PlatformNote`, internal: author edits and deletes, any admin pins), Help, Data & danger, Activity (the platform log plus `support.access.*`, `help.request.*`, `workspace.export.*` for that business).
- **Support access with consent** (`SupportGrant`). A business's Super Admin grants 24 hours, 7 days or a chosen day (30 days at most) in Settings → Privacy & data → Support, can revoke it, and sees the access log. While a grant is live a platform admin can **Open as support**: a signed httpOnly cookie (`foundry_support`, `src/server/signed-token.ts`) makes them a read-only Admin of that business. It is re-checked against the database on every request (grant live, still a platform admin, still at Gitwork, business not suspended, never Gitwork). Every write is a 403 "Read-only support view" twice over: in the middleware whenever the cookie is present (so `/api/mcp` and the public routes too), and in `requireAuthedUser`. A banner reads "Support view of <Business> (read-only) · ends HH:MM · Leave". Logged: `support.access.started`, `.ended`, and `.viewed` once per page per five minutes.
- **Help requests** (`SupportRequest`, `SupportRequestReply`). "Get help" in the profile menu (not in Gitwork), the business's own list in Settings → Support, and an inbox at `/app/platform/support`. A reply emails the person who asked through `sendWorkspaceEmail` with `workspaceId: null`, so it comes from Foundry, not the business's own sender.
- **Delete with 30 days' grace.** A platform admin (Data & danger) or the business's Super Admin (Settings → Privacy & data) asks, typing the slug. That suspends it ("Deletion requested"), cancels the Stripe subscription, makes a signed export link that works until the purge (`/api/workspace-export/[token]`), and emails the owner. The suspended page shows the date and "Contact support to restore". Restore is platform-only and chooses billing (trial to a date, or complimentary). `/api/cron/purge-businesses` (04:15 daily, `deploy/crontab`) deletes what is due, then any account left with no business that isn't a platform admin. Gitwork and Demo Co are refused at every step.

**Why.** Dan asked for support as "view as, with their consent" and deletion as "30-day grace, then purge" (Dec 2026), and for businesses to be editable and helped from one place.

**Files.** Schema: `Workspace.deletionRequestedAt/deletionScheduledFor/deletionRequestedById/ownerUserId`, `PlatformNote`, `SupportGrant`, `SupportRequest`, `SupportRequestReply` (all additive, indexes only). `src/lib/support-access.ts`, `src/lib/business-rules.ts`, `src/server/support-access/{session,grants}.ts`, `src/server/platform/{business,deletion}.ts`, `src/server/help/requests.ts`, `src/server/auth/membership-select.ts`, `src/server/platform/admin-record.ts` (moved out of `admin.ts` to break an import cycle), routes under `/api/platform/workspaces/[id]/{overview,details,owner,notes,support-session,deletion}`, `/api/platform/help-requests`, `/api/help/{requests,access,session}`, `/api/workspace/deletion`, `/api/workspace-export/[token]`, `/api/cron/purge-businesses`; UI in `src/components/platform/{business-page,help-inbox,scheduled-deletion}.tsx`, `src/components/help/*`, `src/components/settings/{support-section,delete-business}.tsx`.

**Testing.** `support-view.test.ts` runs the real `requireAuthedUser` and `findSessionMembership`: no cookie changes nothing for Gitwork; a live grant reads as Admin of the business with its own modules and refuses every write; no, expired, revoked, tampered, other-person, other-business and Gitwork grants open nothing. `deletion.test.ts`: asking suspends, schedules, cancels Stripe and emails; restore clears; the purge takes only what is due, never Gitwork or Demo Co, and keeps anyone with another membership. Plus `support-access`, `business-rules`, `signed-token` and the settings rail. Each was proved by breaking the code it guards.

**Traps.**
- `/api/support` is Care's module prefix: the business-side routes live under `/api/help/*` so the module gate doesn't send them to Care.
- The support view is a cookie, not a session change. `/api/account` still answers as the admin, so the nav shows Gitwork's modules; the APIs apply the business's (`requireAuthedUser` gates a support view like an API key). Platform writes are refused until you Leave.
- The scheduled purge skips the "export in the last 24 hours" rule (`deletePreflight(..., { scheduled: true })`): the owner was emailed an export link 30 days earlier.
- Lifting the suspension of a business waiting to be deleted is refused: restore it instead, or the deletion fields would outlive the suspension.
- The rail is capped at 15 rows, so Support is a tab in the Privacy & data row, not a row of its own.
- Help requests and deletion stay writable in a read-only (lapsed) business (`READ_ONLY_ALLOWED_WRITE_PREFIXES`).

## §421 — Payments: every invoice and payment in one place, and the controls to change them

**What changed.** Platform admins get **Platform → Payments** at `/app/platform/payments` (a
Businesses · Payments switch sits at the top of both Platform pages). Eight tiles: MRR, ARR,
paying businesses, trials ending in 7 days, payment overdue, failed payments (30 days), refunds
(30 days) and revenue (30 days). Below them, tabs for Invoices, Payments, Refunds, Coupons and
Events, each with status, date and search filters, paging and a CSV export. A row opens that
business's billing.

That billing view is one component, `BusinessBillingTab` (takes a `workspaceId`), which also
replaces the old form in the console popup's **Billing** section. It shows plan, status, seats,
trial end, next invoice with an estimate, and the card; then every action, each behind a dialog
that says exactly what will happen, with the amount: extend or end a trial, complimentary on/off,
change plan, change seats, apply a coupon, a one-off discount, cancel at period end, resume, cancel
now, sync, refund a payment (whole or part, with a reason and a note), retry or resend an open
invoice. Then its payments, invoices and a timeline of everything.

- **The ledger.** Five new tables: `BillingInvoice`, `BillingPayment`, `BillingRefund`,
  `BillingEvent` (all per business) and `BillingCoupon` (platform-wide, listed in
  `NOT_BUSINESS_DATA`). Stripe stays the source of truth; these are Foundry's copy, filled by the
  webhook and by **Sync from Stripe**. `Plan` gains `priceMonthly` (minor units) and `currency`,
  set in **Platform → Plans**, which is where MRR comes from.
- **The webhook** now also takes 14 more events (`invoice.*`, `charge.*`, `refund.*`, disputes,
  `trial_will_end`). `trial_will_end` emails the platform owners. A subscription change is written
  in words ("Seats changed from 3 to 5"). `docs/setup/stripe.md` lists all 20 and has a test-mode
  checklist for refunds, coupons, cancelling and retrying.
- **Stripe calls** (`src/server/billing/stripe.ts`): update/cancel a subscription, refund, pay and
  send an invoice, create a coupon and promotion code, switch a code off, list a customer's
  invoices and charges. Every write sends an `Idempotency-Key` built from the action, the business
  and a request id the dialog makes once, so a double click or a retry can't refund twice.
- **Admin actions** (`src/server/billing/admin-actions.ts`, `POST
  /api/platform/billing/workspaces/[id]/actions`) each write a `BillingEvent` and an audit entry
  `platform.billing.<what>` with the summary and amount.

**Why.** Dan wanted to see and change payments before Stripe is switched on: monitor them, edit
them, give trials and refunds. Nothing here needs Stripe to show: without it the page says "Stripe
isn't connected yet. Payments will appear here as soon as it is." with a link to the setup guide,
the tiles that don't need Stripe are real, and the Stripe actions are disabled with the reason
shown (and refused with a 409 by the API).

**Gitwork sees no change.** Every action refuses the Gitwork workspace ("Gitwork is never
billed."), a webhook naming a COMPLIMENTARY business writes nothing to the ledger, and the overview
leaves Gitwork out. `updatePlatformWorkspaceBilling` gained an optional audit override; called as
before it writes the same `platform.workspace.billing_changed` entry.

**Files.** `prisma/schema.prisma`; `src/lib/payments-rules.ts` (pure: money, MRR, refunds,
coupons, trial maths, CSV), `src/lib/payments-types.ts`; `src/server/billing/{ledger,notify,
admin-actions,payments,stripe,workspace-billing,plans}.ts`; routes under
`src/app/api/platform/billing/**`; `src/hooks/use-payments.ts`;
`src/components/platform/payments/*`, `platform-nav.tsx`, `plans-panel.tsx`,
`platform-console.tsx`; `src/app/(app)/app/platform/payments/page.tsx`. `business-billing.tsx` is
deleted (its route and hook stay, unused by the console).

**How it was tested.** Stripe's own payload shapes as JSON fixtures in
`src/server/billing/__tests__/fixtures/` drive `ledger-webhooks.test.ts` against an in-memory
database (`fake-db.ts`): invoices and payments land and link, replays change nothing, a refund
made in Stripe lands once with one timeline line whichever event comes first, our own refund gets
no second line, disputes, subscription changes in words, the trial email, and Gitwork untouched for
every event. `stripe-admin.test.ts` checks every request body as Stripe decodes it, and the
idempotency key, against a fake fetch. `admin-actions.test.ts` covers Gitwork refused for every
action, every Stripe action a 409 without Stripe, the local ones working without it, refund
limits, and the audit names. `payments-rules.test.ts` and `payments-ledger.test.ts` cover the pure
rules. Each key rule was broken in the code and its test seen to fail: the Gitwork refusal, the 409,
the refund limit, the COMPLIMENTARY webhook guard, the CSV formula guard and the idempotency
header.

**Traps.**
- A webhook echo of an admin's own change is dropped if the same words were written by an admin
  for that business in the last 10 minutes (`recordWebhookEvent`). Keep the wording of a summary
  the same on both sides (`seatsSummary`, `CANCEL_AT_END_SUMMARY`, `RESUME_SUMMARY`) or the
  timeline shows each change twice.
- Refunds and disputes name no customer: the business is found through the `BillingPayment` with
  that charge id. A refund for a charge Foundry never copied is `no_workspace` until a sync.
- Promotion codes are created with the `coupon` parameter, which the account's API version
  accepts; newer versions want `promotion: { coupon }`. Change `createPromotionCode` if the
  account is upgraded.
- **Cancel now** never refunds. That is deliberate and the dialog says so.
- The isolation suite was not run for this change. The new `[id]` GET is mapped in
  `tests/isolation/harness.ts`, and every route calls `requirePlatformAdmin` first.

## §425 — Foundry's own legal pages, cookie consent, and people's data rights

Foundry is now sold to other businesses, so it needs its own privacy notice, terms and data processing agreement, and the people in it need a way to see and delete their data. Gitwork the agency keeps its own policies at gitwork.co.uk; `/privacy`, `/terms`, `/cookies`, `/security` and `/legal` still 308 there, untouched. **Gitwork sees no change**: every new in-app behaviour is for other businesses only.

**The documents.** Eleven public documents in `docs/legal/*.md` (privacy notice with a CCPA/CPRA section, terms with California auto-renewal and online cancellation, DPA with Article 28(3) in full and the SCCs / UK Addendum by reference, sub-processors, cookies, acceptable use, security, retention, AI transparency, accessibility, the California notice at collection), seven internal ones in `docs/legal/internal/` (records of processing, AI DPIA, breach procedure, DSAR procedure, LIA, modern slavery, transfer risk assessment), and `docs/legal/README.md` listing each one, the law it serves, every placeholder and the sign-off. They are drafts: nothing in them is invented, and anything only Dan, a lawyer or the accountant can supply is a `[[PLACEHOLDER]]`, highlighted on the page. Company facts are `{{TOKENS}}` filled from `src/lib/gitwork.ts`.

**The pages.** `/foundry/legal/<slug>` renders each document at build time (`src/lib/legal-render.ts`, markdown-it with HTML off; tables scroll on a phone), with a nav, last-updated date, version and a Draft banner while `LEGAL_REVIEWED` in `src/lib/legal.ts` is false. `/foundry/legal/privacy-choices` says we neither sell nor share and shows whether the browser is sending Global Privacy Control. `/foundry/legal/privacy-request` is a public form (Turnstile when configured, a honeypot, 5 an hour per IP) that answers the same whatever the email, so it can't be used to find accounts.

**Cookies: no banner.** Every cookie Foundry sets is strictly necessary (the NextAuth session, CSRF and callback cookies; `wiki_access_<id>`; the 15-minute OAuth state cookies; `foundry_connect`; `devsignal_access`), there are no analytics or advertising scripts, and Turnstile is a security measure. So PECR needs no consent, and the footer says "Cookies: we use only essential cookies" with a link to the table. If a non-essential cookie is ever added, a consent banner comes with it.

**People's rights.**
- Settings → Profile → **Your data** (not shown in Gitwork's workspace): "Download my data" (`GET /api/account/privacy/export`, a JSON file of the person's own data, no secrets, recorded as a closed Access request) and "Delete my account" (opens a Deletion request). Both refuse while a Super Admin is viewing as the person.
- `PrivacyRequest` (new model; has `workspaceId`, so it is "direct" scope and goes with a business's export and deletion) is the queue at **`/app/platform/privacy`**, platform admins only, linked from the Platform page: open requests by due date (30 days, inside GDPR's month and the CCPA's 45), overdue in red, status and notes, "Log an emailed request".
- **Erase this person** (`src/server/privacy/erasure.ts`) on a Deletion request: removes memberships, sign-in tokens, devices, push subscriptions, private My work, notifications and commitments; renames the account "Former user" at an `erased.invalid` address; keeps what they made in each business (the business's data). Refuses Gitwork staff (HR), platform admins and a business's only Super Admin. The admin types the email back to confirm.
- A signed-in `Sec-GPC: 1` is recorded once on `User.privacyGpcAt`, with a closed Opt-out request (`after()` in the `(app)` layout, other businesses only).

**Terms acceptance.** Sign-up has a required "I agree to the Terms and have read the Privacy notice" box, checked server-side too; the version (`TERMS_VERSION`) is stored on the owner (`User.termsAcceptedVersion/At`) and the business (`Workspace.termsAcceptedVersion/At/ById`). When `TERMS_VERSION` changes, members of other businesses see a small non-blocking banner to review and accept (`POST /api/account/terms`). A blocking gate is possible later and deliberately not built.

**Retention.** `/api/cron/privacy-retention` (03:15 daily, `CRON_MAX_GAP` 26h) deletes sign-up links, password reset links and MCP sign-in codes 7 days after use or expiry, expired OAuth round trips, and rate-limit rows older than 7 days, never a `system:` bucket. The windows match `docs/legal/data-retention-schedule.md`, and a test reads the schedule to keep them so.

**Footers.** The legal layout and `/signup` carry Privacy · Terms · Cookies · Your privacy choices. The portal login keeps its relative `/privacy` `/terms` `/cookies` links (they 308 to the agency's policies) and adds "Your privacy choices".

**Files.** `src/lib/legal.ts`, `src/lib/legal-render.ts`, `src/lib/privacy-requests.ts`, `src/server/legal/*`, `src/server/privacy/*`, `src/app/foundry/legal/**`, `src/app/api/{account/privacy,account/terms,platform/privacy,public/privacy-request,cron/privacy-retention}`, `src/components/legal/*`, `src/components/settings/your-data-card.tsx`, `src/components/platform/privacy-queue.tsx`, `src/hooks/use-platform-privacy.ts`.

**Tests.** `legal.test.ts` (every listed document has a file with the same title and every file is listed; no unknown tokens; no em dashes; README names every document; `.dockerignore` lets the public ones in and not `internal/`; the retention schedule says 7 days; footers), `legal-render.test.ts`, `privacy-requests.test.ts`, `erasure-rules.test.ts` (every refusal), `retention.test.ts` (never a `system:` bucket), `app-legal.test.ts` (no banner, no GPC record and no database read for Gitwork), `privacy-routes.test.ts` (platform-only queue, nothing while viewing as someone, email typed back to erase, honeypot stores nothing), and the sign-up test (the box is required; the version is stored on owner and business; an older pending link still completes).

**Traps.**
- `.dockerignore` excludes `docs/`. The pages are built from `docs/legal/*.md`, so `!docs/legal/*.md` lets them back in. Without it the image build fails on the first legal page.
- `/api/public/privacy-request` is listed in `PUBLIC_API_PATHS` individually, as the other `/api/public/*` routes are: the folder is not public as a whole.
- Never run `prisma format` on this schema: it rewrites the whole file. The additions were made by hand.
- Erasure is manual on purpose. It is not wired to the account deletion request, because a person can be the only owner of a business, and because "check it's them" is a human step.

## §424 — Connecting a business's services in one click, and an easier first week

**What changed.** For every business except Gitwork:

- **One Connections page.** Settings → Integrations shows one card per service (Slack, Google,
  Email sending, GitHub, Jira, AI). Each card has a mark, a plain status ("Connected to Acme's
  Slack · 3 channels", "Needs reconnecting: access was revoked on 12 Dec", "Not available yet"),
  what Foundry uses it for, and one button. Disconnect, and replacing a pasted Slack token, ask
  first in a Modal. GitHub takes a pasted token, with **Create a token** opening GitHub with
  `repo` and `read:org` ticked. AI says "Using Foundry's AI" when the platform keys are allowed,
  otherwise takes a key and checks it by listing the provider's models. The older sections
  (webhooks, Slack channels, own mail server, per-task models, Google Workspace) are under
  **Advanced**. The URL and the rail row are unchanged. Pure card logic: `src/lib/connection-cards.ts`;
  extra facts: `src/server/connections/overview.ts`, added to `/api/settings/connected-services`
  only for a business. The one-line `ConnectedServicesSection` is gone; the cards replace it.
- **Sign up with Google on `/signup`.** Business name, then Google. Its own OAuth route
  (`/api/signup/google/start` and `/callback`, `src/server/billing/signup-google.ts`), on the
  business Google client, never NextAuth. State is hashed, one use, 15 minutes and must match an
  httpOnly cookie scoped to the callback; a nonce must come back in the ID token, which must be
  Google's, for our client, unexpired, with a verified email that isn't `@gitwork.co.uk`. An email
  that already has an account makes nothing and goes back to `/signup` with "You already have an
  account. Sign in instead." Otherwise `createSignupBusiness` (split out of `completeSignup`,
  `via: "signup-google"`, no password) makes the business, the owner's calendar and Drive are
  connected from the same consent, and `/signup/google/finish` signs them in with the ordinary
  `google-business` provider and opens `/app/welcome`.
- **Reconnect alerts.** `/api/cron/connection-health` (07:20 daily, `deploy/crontab`, watched by
  the cron watchdog) checks each business's live Slack (`auth.test`) and GitHub (`GET /user`),
  marks a definite refusal NEEDS_RECONNECT, and tells the business's Super Admins once, in-app
  (`integrations.needs_reconnect`) and by email, with a link to Settings. `WorkspaceConnection.alertedAt`
  latches it; `saveConnection` clears it, so a reconnect then a new break alerts again. A Slack
  removal (DISCONNECTED with a reason) counts; a person's own Disconnect doesn't. Gitwork is
  never probed or alerted.
- **Welcome and HQ.** The welcome page's connect and AI steps are the same cards, and a Slack or
  Google round trip from there comes back to `/app/welcome` (`from=welcome` in the OAuth state,
  `connectReturnPath`). HQ's checklist is now **Getting set up**: invite the team, connect Slack,
  connect Google, first client, first document, branding (a step for a product the business
  lacks is left out). It hides when done or when an Admin clicks **Hide this**
  (`Workspace.setupChecklistDismissedAt`, `POST /api/workspace/getting-started`).

**Checked, not changed.** Drive backup, the Backstage calendar and Commitments already use the
business's own Google connection (§273). The client and document empty states already point to
the next step. CRM sync and Pulse leads stay Gitwork-only.

**Left out.** No alert for a person's own Google (it is theirs, and their card already says so) or
a client's Jira (Portal already flags it on the client). The rail row keeps the name
"Integrations" under the "Connections" group, to keep this change apart from other rail work.

**Schema.** Additive: `Workspace.setupChecklistDismissedAt`, `WorkspaceConnection.alertedAt`.

**Tests.** `src/lib/__tests__/connection-cards.test.ts`, `connection-health.test.ts`,
`getting-started.test.ts`; `src/server/__tests__/connection-health-alerts.test.ts` (alerts once,
not again, again after a reconnect, once when two runs overlap, never Gitwork, never for a
person's own disconnect, a provider's bad minute changes nothing), `signup-google.test.ts`
(cookie, single use, expiry, nonce, issuer, audience, expiry, verified email, Gitwork domain,
existing account), `connect-return-path.test.ts`; Gitwork unchanged:
`src/app/api/settings/connected-services/__tests__/route.test.ts`. Each was broken on purpose
and seen to fail.

**Traps.**
- Sign up with Google needs a third redirect URI on the business Google client:
  `<app>/api/signup/google/callback` (docs/setup/google-oauth.md).
- The connect step on the welcome page needs `extras`; if they don't load it falls back to a link
  to Settings, never an empty step.
- A Slack error other than a dead-token one (`ratelimited`, a network failure) is "unknown" and
  changes nothing, so a Slack outage can't alert every business.

**Sign up with Google asks for the Terms too (§425).** Merged with §425's terms acceptance: the
Google form has the same required box, `/api/signup/google/start` refuses without `acceptTerms=1`,
and the version and time travel in the sign-in state to `createSignupBusiness`, which stores them
on the owner and the business for both ways of signing up.

## §422 — Buying Foundry: a pricing page, pay-then-create sign-up, licence codes, and upgrading from inside the app

**What changed.** A business can now buy Foundry on its own, three ways, and change or cancel its
plan from inside the app.

- **`/pricing`** (public, indexable, in the sitemap and `PUBLIC_PATHS`): the public, live plans
  side by side, from Platform → Plans. Price from **Price as shown** or the monthly price
  (per person or flat), features, trial, a **Start** button to `/signup?plan=<id>`, and "Renews
  monthly until cancelled. Cancel any time in Settings → Billing." under it. Questions on
  billing, cancelling, VAT and data export. No public plan: "Talk to us". Sign-up off: every
  button says "Talk to us".
- **Card first.** `/signup?plan=<id>` for a public plan that asks for a card, while Stripe is on,
  shows a short form (business, name, email, seats) that posts to `/api/signup/checkout`. That
  holds the details in a `SignupVerification` row of kind `"checkout"` and opens Stripe Checkout
  (`mode: subscription`, the plan's price, the seats, the plan's trial as `trial_period_days`,
  `client_reference_id` = the pending row, `metadata.kind = "signup"`). Nothing is made until
  `checkout.session.completed` with that kind: then `provisionCheckoutSignup`
  (`src/server/billing/checkout-signup.ts`) claims the row and makes the business through the one
  shared path, `createSignupBusiness` in `signup.ts`: ACTIVE, with its customer, subscription,
  plan, modules and seats; the owner as Super Admin with no password, emailed a 72-hour set-password
  link (`issueSetPasswordLink`, the reset-password token). `/signup/welcome` polls
  `GET /api/signup/checkout?session_id=` until it is made, then says to check the email. An email
  that already has an account is refused before Checkout.
- **No-card trial** (§272) is unchanged, and now starts on the plan chosen on `/pricing` when that
  plan is public and set not to ask for a card.
- **Licence codes.** `LicenceCode` and `LicenceRedemption`, the `LICENSED` status and
  `Workspace.licensedUntil`. Codes are `FNDY-XXXX-XXXX-XXXX` from a 30-letter alphabet, stored as
  SHA-256 only and shown once (with a CSV) in **Platform → Payments → Licences**, which also lists
  them by prefix with their uses, and archives. A licence is full access until `licensedUntil`
  (for good when null), a banner for the last 14 days, 14 days' grace with an urgent banner, then
  read-only. Redeemed at sign-up ("Have a licence code?", no card) or in Settings → Billing (a
  card subscription is set to end at the period end, after a confirm). The seats on a code
  override the plan's (`effectiveSeatLimit`). A second code stacks on a running licence.
- **Settings → Billing**, for a billed business's owner: plan and status, renewal or end date,
  the public plans with a seats box and **Choose plan** (Checkout with `planId` and seats; back to
  `?upgraded=1` with a confirmation), **Manage card and invoices** (portal), **Cancel
  subscription** at the period end with a confirm dialog (and **Keep my subscription**), and a
  licence code box. With Stripe off the plans are shown but can't be chosen: "Payments aren't
  switched on yet. Contact support."
- **Plans** gained `public`, `description`, `features`, `displayPrice`, `requiresCard`,
  `sortOrder` and `highlight`, edited in Platform → Plans.

**Why.** Dan's decision: self-serve by card is the main way in (pricing → plan and seats →
Checkout → business made → welcome), with licence codes for marketplace and deal sales, and
owners able to change and cancel online (California's auto-renewal law wants online cancellation
and the renewal terms next to the button).

**Gitwork sees no change.** Every new path keys off the business: `/api/billing/*` refuses Gitwork
and complimentary workspaces as before (`requireBillingManager`), a licence can't be redeemed on
Gitwork (404), a sign-up always makes a new workspace and checks it isn't Gitwork's, and the
webhook's sign-up branch only ever writes the workspace it has just made. The gate change below
applies only to `LICENSED`, which Gitwork never is.

**Files.** `prisma/schema.prisma`; `src/lib/{licence-rules,pricing-rules,billing-rules,
workspace-gate,payments-types,platform-types}.ts`; `src/server/billing/{signup,checkout-signup,
licences,workspace-billing,stripe,plans,seats,payments,enforce}.ts`;
`src/server/auth/password-reset.ts` (`issueSetPasswordLink`); `src/server/audit-log.ts` (actions
`platform.licence.created|archived`, `billing.licence.redeemed`, `billing.checkout.signup`,
`billing.cancel_scheduled`, `billing.resumed`); routes `src/app/api/signup/checkout`,
`src/app/api/billing/{checkout,cancel,licence}`, `src/app/api/platform/billing/licences(/[id])`;
pages `src/app/pricing`, `src/app/signup/{page,checkout-form,signup-form}.tsx`,
`src/app/signup/welcome`; `src/components/settings/billing-panel.tsx`,
`src/components/platform/{plans-panel,platform-console}.tsx`,
`src/components/platform/payments/{licences-panel,payments-console,shared}.tsx`; hooks
`use-billing.ts`, `use-payments.ts`, `use-platform.ts`; `src/app/sitemap.ts`,
`src/lib/crawl-rules.ts`; `docs/setup/stripe.md`, `docs/setup/licences.md` (new).

**How it was tested.** `checkout-signup.test.ts` drives `handleStripeEvent` with a
`checkout.session.completed` against an in-memory database and the real `signup.ts`: the business
is made once however often Stripe delivers (same event, or a resend under a new id), a Checkout
that isn't a sign-up's never makes one, an unknown or non-checkout pending row makes nothing, a
failure gives the claim back for the retry, the welcome poll, an existing email refused before
Checkout, a non-public plan refused, and Gitwork left byte-for-byte as it was.
`licences.test.ts`: unknown, archived, expired, used-up and archived-plan codes refused with
nothing changed; two businesses racing for a single-use code (both held at the read, the worst
interleaving) and exactly one wins; multi-use limits; Gitwork and complimentary refused; the
card-subscription confirm and cancel; the use given back when Stripe fails; stacking; codes never
stored or audited. `signup-licence.test.ts`: a licence at sign-up end to end. `owner-billing.test.ts`:
Choose plan (public only, never fewer seats than the team, no second subscription), cancel and
resume, owners only, Gitwork untouched. `licensed-billing.test.ts` and `billing-gate.test.ts`:
the grace maths and the gate, with Stripe on and off, Gitwork never refused. Pure tests for
`licence-rules`, `pricing-rules` and the Checkout bodies; the sitemap test lists `/pricing`. Broken
on purpose and seen to fail: the compare-and-set in `reserveRedemption`, the pending row's
`usedAt` claim, the sign-up-kind check in `handleStripeEvent`, and the `LICENSED` exception in
the gate.

**Traps.**
- **A card sign-up is ACTIVE, not TRIALING**, even with a Stripe trial: Stripe's `trialing` already
  maps to ACTIVE (`statusFromSubscription`), and a business with a card on file must not be told
  to add one. Its trial is Stripe's, and Stripe charges at the end.
- **The `LICENSED` gate works with Stripe off.** Every other billing refusal waits for
  `billingConfigured()`; a lapsed licence doesn't, because a licence never needed Stripe.
  `workspaceUsability` has the one exception.
- **Stripe's status events don't move a LICENSED business** (`planEventUpdate` returns null),
  so the old subscription ending after a redemption can't make it CANCELED. Only a completed
  Checkout (the owner choosing a plan) takes it off the licence.
- **A business paying by card changes plan in Stripe's portal**, not with Choose plan (409), so
  it never has two subscriptions. The portal must allow plan switching with the plan prices
  (stripe.md §3). `syncPlanFromEvent` moves the business onto the plan whose price Stripe bills.
- **Refusing an existing email at Checkout says that the address has an account.** Accepted,
  so nobody pays for a business they can't get into; the form is rate-limited and behind
  Turnstile like the rest of the sign-up.
- **An existing user at webhook time** (made between Checkout and the webhook) joins the new
  business as owner and is emailed to sign in, rather than the payment being lost.
- **Licence sign-up still needs `SIGNUP_ENABLED` and Stripe**, because `/signup` is hidden
  otherwise. Existing businesses can redeem in Settings → Billing without Stripe.
- `signup.ts` imports `licences.ts`; `checkout-signup.ts` imports `signup.ts` lazily, so
  `workspace-billing.ts`'s import chain (and its existing tests) didn't grow.
- The isolation suite was not run. The new routes are workspace-scoped through
  `requireWebBillingUser`, platform-only through `requirePlatformAdmin`, or public under
  `/api/signup`.

**Merged with §424 and §425: one way to make a business, the Terms on every route.**
`createSignupBusiness` is the one path for the password trial, a licence, Sign up with Google and
a card purchase. Two things changed when the three met:
- **"Card first" is now `via: "checkout"`, not "no password".** Google owners have no password
  either, and would otherwise have been emailed a set-password link instead of the welcome, and
  could have joined an existing account. Tested both ways in `checkout-signup.test.ts`.
- **The Terms box is required on every form**, including the card form (whose old line pointed at
  Gitwork's agency terms). The version and time travel in each pending row
  (`termsFromPayload`) and are stored on the owner and the business, whichever way they signed up.

## §426 — Ready for the marketplaces: Slack, Claude, ChatGPT and Google Workspace

**Why.** To list Foundry in Claude's connector directory, OpenAI's ChatGPT apps, the Slack Marketplace
and the Google Workspace Marketplace, each directory wants things the code didn't yet have (MCP tool
annotations, a rate limit, a clear consent screen, a public support page) and a pile of copy that
must be true of the code. This puts both in the repo.

**What changed.**

- **MCP tool annotations** (`src/server/mcp/tool-annotations.ts`). Every tool in `tools/list` now
  carries a `title` and `annotations: { title, readOnlyHint, destructiveHint, idempotentHint,
  openWorldHint }` (MCP 2025-06-18). They are derived by rule from the tool's name (read vs write
  comes from `mcpToolUse`, the same rule the scope checks use), with short named lists for the
  exceptions: additive writes (`create_`, `add_`, `comment_` …, runs such as `pulse_scan`), the
  tools that are not idempotent, and the 23 that reach outside Foundry. A new write tool with an
  unknown prefix defaults to **destructive and not idempotent**, the safe way round. Today: 277
  tools, 101 read-only, 62 additive, 114 destructive, 23 open-world.
- **A rate limit on `/api/mcp`**: 120 requests a minute per bearer token (`src/server/mcp/rate-limit.ts`,
  on the existing Postgres limiter). The bucket is a SHA-256 of the token, never the token. It is
  checked after the token is validated, so a bad token still gets its 401 and makes no bucket.
  Over the limit: HTTP 429, JSON-RPC error `-32003`, and `Retry-After` in seconds until the oldest
  hit leaves the window (`RateLimitedError.retryAfterSeconds`, new, `null` for existing callers).
- **The OAuth consent screen** (`src/app/oauth/consent/page.tsx`) shows the business's own logo and
  name beside the client's, says in plain words what the app can do and for how long, links to
  Settings → Claude (MCP) to revoke, and to the terms and privacy notice. Every check before it
  (session, live membership, Connect Claude permission, client and redirect validation) is
  unchanged, as are the form's fields.
- **Public pages** `/foundry/support` and `/foundry/connectors` (how to connect Claude and ChatGPT,
  what the connection can do, how to revoke). Shared chrome in `src/components/public/foundry-public-page.tsx`;
  every public URL in `src/lib/foundry-public-links.ts`. The support address is
  `FOUNDRY_SUPPORT_EMAIL`, falling back to Gitwork's.
- **Slack manifests are generated** (`src/lib/slack-manifest.ts`, `scripts/slack-manifest.ts`).
  `SHARED_APP_SCOPES` holds each scope with the reason Slack's review asks for, and a test fails if
  `docs/slack-app-manifest*.json` drift from the generator or the scopes drift from
  `SLACK_BOT_SCOPES`. The only change to the files is that `_comment` is gone (Slack rejects
  unknown keys). Uninstall (`app_uninstalled`, `tokens_revoked`) was already handled (§273).
- **Google Workspace**: nothing to build. Joining a business by email domain already exists
  (`workspaceForEmailDomain`, §273); the listing documents admin vs individual install.
- **Listing packs** in `docs/marketplaces/` (README plus one `listing.md` per platform): every field
  with its limit, URLs, scope reasons, data handling, security answers from repo facts only,
  reviewer notes, test-account steps, a demo video script and a checklist. Icons and banners from
  `scripts/marketplace-icons.ts`; screenshots from `scripts/marketplace-screenshots.ts` (Playwright,
  loaded at run time since it isn't a dependency, against a throwaway seeded database).
- **`scripts/oauth-smoke.ts --live <base>`** runs the whole OAuth + MCP flow against a real server
  (discovery, registration, sign-in in a browser, token, replay refusal, tools/list with
  annotations, refresh rotation, revoke). Offline checks unchanged and still the default.

**Gitwork.** Gitwork sees the annotations, the rate limit and the new consent screen like every
business (the brief asked for them everywhere). Gitwork's own Slack manifest is byte-identical
apart from `_comment`, with a test.

**Tests.** `src/server/mcp/__tests__/tool-annotations.test.ts` (13), `mcp-rate-limit.test.ts` (6),
`src/lib/__tests__/slack-manifest.test.ts` (9, one of which keeps the Slack listing's descriptions and scopes in step with the generator). Each was proved by breaking the code: flipping the
destructive rule failed 3, removing the limiter call failed 2.

**Traps.**

- `assertMcpEnabled` and the consent page ask whether **any** business has the MCP switched on,
  not the caller's. Not changed here; a business that switched it off is not cut off while another
  has it on.
- The in-app Slack manifest copy block (`src/components/settings/integrations/slack-manifest.ts`)
  is older than the generated one and lacks some scopes and events. Left alone; it should be
  replaced by `slackManifestJson("gitwork")`.
- The knowledge index stores up to 90 days of a linked client channel's Slack text (§373). Check
  Slack's current API terms on stored message data before the Marketplace submission; the Slack
  listing flags it.
- Playwright must not be imported statically in `scripts/`: `tsconfig` includes every `.ts`, and
  it isn't installed in the repo.

**Each business's own MCP switch now counts.** Before this, `assertMcpEnabled` and the consent
screen only asked whether *any* business had MCP switched on, so a business that switched it off
kept its existing connections and could still connect new ones. Now `mcpEnabledFor(workspaceId)`
(src/server/mcp/auth.ts) is checked for the connection's own business on every MCP call, at
`/api/oauth/authorize` and on the consent screen. Switching it off cuts that business off at once
and nobody else. Tested both ways in `mcp-access.test.ts`.

**`/pricing` could not be opened.** §422 built `/pricing`, but `next.config.ts` still carried the
July 2026 redirect sending `/pricing` to gitwork.co.uk, and redirects run before pages. The build
listed the page and every test passed, but production answered 308. The redirect is gone, and
`src/__tests__/redirects-shadow.test.ts` fails for any literal redirect source that a page also
serves (checked: it fails with the old line back in).

## §427 — A business's document cover carries its own name, and the listings get their screenshots

**The leak.** The default Docs cover theme (`docTheme: "gitwork"`, the navy cover) printed a mono
`Gitwork.` wordmark, `Gitwork.` again on a "Client × your brand" lockup, and Gitwork's round G
mark, all hard-coded in `src/components/document-cover.tsx`. Every new document in every business
starts on that theme, so Demo Co's proposals went out under Gitwork's name. §423's guard test
renders document builders and emails, not this component, so it never saw it. The paged running
header had the same fallback (`branding?.companyName ?? "GITWORK"`). Found by looking at the
marketplace screenshot of a Demo Co proposal.

**The fix.** `DocumentCover` takes `brandName`. With it, the wordmark is the business's name and the
mark is its uploaded logo in the disc, or its initial when it has none. `src/lib/sections/cover.tsx`
passes `identity.companyName` for any business but Gitwork; Gitwork passes nothing, so its covers
print exactly what they did. The running header falls back to the business's name.
`src/components/__tests__/document-cover-brand.test.tsx` checks both sides, and fails three ways
with the old hard-coded wordmark put back.

**The consent screen** showed an empty grey box when the connecting app registered no logo (Claude
and ChatGPT don't). It now shows the app's initial.

**Screenshots.** All 16 listing screenshots are in `docs/marketplaces/*/screenshots/`, taken from a
production build against a scratch database with `scripts/marketplace-screenshots.ts`. The script
waited for the network to go quiet, which never happens because the app polls, and for the first
`h1`, which on app pages is a hidden mobile header. It now waits for the page's load event and a
*visible* heading. Its seed records the reviewer's acceptance of the current Terms, so the review
banner (§425) stays out of the shots. The header lists the placeholder app keys that make Settings →
Integrations show Slack, Google and Jira as connectable, as they are in production.

## §428 — The rest of the security review: client scope, money fields, sign-in limits, and side doors

PR #1174 fixed the review's top ten. This is everything else it confirmed. Each was re-read on
`main` before it was changed; all ten still held.

1. **`clients.manage` was the only check on 44 client handlers.** Running costs, estimates,
   comparisons, insights, metrics, meetings, intake keys and webhook, launchpad, delivery,
   platforms, roundup, support, team, golf-data jobs, Slack provisioning, restore and the summary
   board note checked the permission but never asked about THIS client. An Admin with
   `clients.manage` and no `seeAllClients` could edit (and read) clients they were never
   assigned to. Each now calls `assertClientWriter` / `assertClientReader` (or
   `assertClientAccess` for `summary/[clientId]`). A second test in
   `client-writes-check-access.test.ts` fails for any `[slug]` handler gated on
   `canManageClients` with no client-access call: `canManageClients` no longer counts as one.
2. **The client detail returned the retainer and the lead value** to anyone who could open the
   client; Portal's list already blanked them without `clients.viewFinancials`. The GET blanks
   them now (`src/server/client-financial-fields.ts`). ⚠️ The PATCH drops them from someone who
   can't see them: the edit form sends every field back on save, so a blanked field would
   otherwise clear the real one.
3. **Portal login had no limit.** 30 tries per address and 10 per email per 15 minutes, as the
   mobile password sign-in does.
4. **`PUT /api/codeclear/candidates/[id]/score` had no permission check.** It needs
   `code.manage`, like editing the candidate.
5. **Staff and leave.** Someone with the right to edit Staff details could name themselves a
   colleague's manager, which opens that person's profile and documents to them. Only HR or a
   Super Admin may now (`assertMayAppointManager`); re-saving a manager HR already set is not
   refused. An approver below Admin could change their own leave after it was decided (extend
   approved leave); that now follows the same line as approving your own.
6. **Suspended businesses (§368).** The availability digest and the Dispatch library's link
   refresh skip them, and are in the entry-point test's list. A GitHub push webhook reached
   `triggerMonitorScan` without the gate: it now returns for a suspended business, and the whole
   run (scan and the alert issue) runs inside `withWorkspaceGithub`, so a monitor alert no longer
   opens an issue with Gitwork's token on another business's repository.
7. **Outbound addresses.** Pulse (scan, rescan, AI write-up, monitor, fix agent, discovery),
   Study, the meeting summary and the Care AI draft built their own AI client from the saved
   local AI URL without `safeLocalLlmUrl`; they call `assertSafeAiBaseUrl` now. The IMAP/SMTP
   connection test checks both hosts with `assertOutboundHost`. `capture_page` checked only the
   first address by DNS: the browser's redirects and sub-resources were matched against a
   hostname regex, so a public name resolving privately got through. Each new host is now
   checked by DNS, once.
8. **Dispatch and Foundry OS** ran MCP tools without `mcpToolAllowed`, so a product a business
   switched off was still reachable through them; both check it now (Dispatch on read and on the
   confirmed write). An MCP batch is capped at 20 messages. The phone's read-only briefing no
   longer offers `remember`, and its loop runs only the tools it offered.
9. **Signing.** A DocuSeal completion for a request already revoked, declined or expired is
   ignored, and the completing write applies only while the request is still open. A document
   accepted and then declined kept `acceptedAt` and counted as won: the latest decision now
   clears the other timestamp, and Money leaves declined documents out of won. Creating,
   sending and revoking through `/signature-requests` needs `docs.share`, like DocuSeal and Press.
10. **Odds and ends.** Starter history and restore are scoped to the caller's workspace (own or
    built-in). The meeting summary reads only Slack channels the business chose for summaries.
    The Drive account fallback (used for HR documents and backups) skips archived members.
    `approvePurge` rechecks that an archive is past its retention window (a posted id was purged
    regardless); the test for it was proved by removing the check.

**Not done here.** The saved IMAP connector's sync still connected to its stored host without the
outbound check. Fixed in §429.

## §429 — A Care email connector's mail servers must be public addresses

The security review (§428) checked the IMAP and SMTP hosts only on the **Test connection** route.
A connector could still be saved with a private host, such as the VPS's own Postgres, a metadata
endpoint or anything on the Docker network, and the scheduled sync would then connect to it on
the business's behalf. Replies were sent the same way through SMTP.

The host is now checked in three places, with the same rule as every other address a business
supplies (`assertOutboundHost`: a public address, by DNS lookup; Gitwork's own workspace is let
through):

- **On save.** `createConnection` and `updateConnection` in `src/server/support.ts` refuse a
  private `imapHost` or `smtpHost` with a 400. An update checks only the hosts it sets, so changing
  a connector's sync interval doesn't re-check the rest.
- **On sync.** `fetchImapItems` checks the IMAP host before connecting. A connector saved before
  this change, with a private host, syncs nothing and reports why in its diagnostics, which the
  connector's health then shows.
- **On reply.** `sendImapReply` checks the SMTP host before sending.

The check lives in `src/server/support-channels/imap-hosts.ts`, apart from `imap.ts`, so
`support.ts` can use it without loading imapflow. Its tests (`imap-hosts.test.ts`) were proved by
removing the sync and reply checks: both of those tests failed.

**Closed since (#1180).** The check used to resolve the name once, and imapflow and nodemailer
resolved it again when they connected, so a name whose DNS changed in between could still reach a
private address. Sync and reply now go through `pinOutboundHost` (`src/server/outbound-url.ts`):
it checks the host and returns the address it checked, and both libraries connect to that address
with the name passed as the TLS `servername`, so the certificate is still checked against the
name. The save-time check stays in `imap-hosts.ts`.

## §430 — A quality pass: forty-odd correctness fixes, CodeQL and Dependabot, and a README that describes Foundry

A whole-repo review for correctness, not security this time (§428 had just covered that), split
eight ways: Pulse, Docs and Press, Portal and the wiki, Dispatch and AI, Backstage and My work,
billing and the platform console, scheduled work, and Studio with the shared fetch helpers. Every
finding was read against its callers before it was fixed, and each fix has a test that fails
without it. What changed, by area:

1. **Billing.**
   - Restoring a deleted business as a trial worked only for a complimentary one. A business whose
     subscription the deletion had cancelled came back half-restored and read-only. The restore
     now plans its billing first (`planRestoreBilling`) and writes everything in one update,
     dropping the dead subscription id so the owner can pay again.
   - Events for an old subscription no longer overwrite the live one
     (`isStaleSubscriptionEvent`): a re-subscribed business was set CANCELED when its old
     subscription ended.
   - A card-first sign-up that failed after its business existed gave the claim back, and
     Stripe's retry made a second business. The claim now stays once the business exists.
   - In-app Checkout applies the plan chosen in Settings (the check looked for sign-up events,
     which never reach it).
   - An invoice or charge that arrives before its sign-up finishes is retried by Stripe for a day
     instead of being dropped.
   - A late "open" event can't reopen a paid or void invoice.
   - A one-off discount keeps a standing coupon (`keepDiscounts`).
   - A refund that fails after being stored as pending stops counting as money back.
   - Money's billing list keeps the newest 2,000 suite documents, not the oldest.
2. **Docs and Press.**
   - `documentNumber` is unique across every business but counted per business, so a second
     business's first document collided with Gitwork's. A stopgap (`createWithDocumentNumber`)
     retries past a number another business holds; the real fix is in "Not done" below.
   - Editors without `docs.viewCosts` got costs back from autosave, Duplicate and a single
     version. All three now blank them.
   - A duplicated invoice was counted twice in Money. A copy keeps its priced lines (§409) but an
     invoice or credit note loses its suite marker, paid and due dates; a copied quote stays a
     quote (`metadataForCopy`).
   - The DocuSeal send and the completion email close their headless browser.
   - Re-sending a Blocks document for signature revokes the request in flight and starts a
     fresh one, so changed signers are used.
   - The old `timeline` and `costing` routes go through `updateDocument`, so they respect the
     sent and signed locks and keep payment-schedule links.
   - A document can only be linked to a client in its own business, and a comment can only reply
     within its own document.
   - Marking an invoice paid twice keeps the first paid date.
3. **Pulse.**
   - The live scan stream stops polling when the browser leaves (it polled every 2s forever).
   - Cancel then Retry no longer lets the old run write into the new one: every write is tied to
     the run's `startedAt`.
   - Pulse Overview matches monitors to scans by `targetKey`, so monitors and alerts show, and
     it includes the viewer's own scans, as the scan list does. The previous score and a
     monitor's platform match by `targetKey` too.
   - A monitor that fails is stamped before it runs, so three failing monitors can't starve the
     rest.
   - The fix agent's branch is unique per run and a GitHub failure is reported, not swallowed.
   - The public scan's last progress write can't overwrite its final result.
   - Re-analysing anything but a completed scan is a 409, not a 500. Running the browser checks
     needs the manage permission and reports the checks it actually added.
4. **Dispatch and AI.**
   - Anthropic cache reads were priced as free, so the AI budget's hard stop (§376) ran late.
     Usage now counts input including cache reads for every provider, and totals no longer
     count cached tokens twice.
   - A reply cut off mid tool call no longer leaves the chat broken for good
     (`withoutUnansweredCalls`).
   - A garbled facts reply no longer deletes a source's facts (§374).
   - A failing embedding key no longer stops deleted records being swept from search.
   - Closing the Dispatch panel mid-answer no longer loses the answer, and the browser gets a
     plain error, not raw server text.
5. **Backstage and My work.**
   - A one-day half day counts as half a day.
   - A leave edit can't put the end before the start (400).
   - Half days across the leave-year boundary count in the right year.
   - Two approvers deciding at once can't both win.
   - Weekends and bank holidays aren't staffing conflicts.
   - Ticking a repeating to-do twice at once makes one next occurrence, not two.
   - Today's done list uses the local day, so an item ticked just after midnight in BST stays
     on it.
6. **Portal, the wiki and tasks.**
   - Promoting a request checks its assignees belong to the business (§355).
   - Promoting twice at once makes one task.
   - Editing a blocker's question keeps "blocked since" and clears the client's answer to the
     old question.
   - A changelog entry added as approved gets its approval date.
7. **Scheduled work.**
   - The Curator ran fortnightly: "due" now allows six hours' slack.
   - Suspended businesses no longer get monitor-stopped, certificate or domain alerts.
   - Overlapping monitor runs claim each monitor before probing it, so an outage alerts once.
   - `runOnce` no longer turns a slow but successful backup into a 500.
   - The Drive backup can't be starved by documents that always fail.
   - A failed Care alert latch is logged.
8. **Studio and the fetch helpers.**
   - Number fields clamp on blur, not every keystroke ("24" in a min-8 field gave 84).
   - Clicking a layer no longer wipes redo.
   - Canvas shortcuts don't fire in a select or behind an open dialog.
   - A picture that finishes loading late no longer writes back an old design.
   - An HTML error page (an nginx 502) shows "Request failed: 502", not a JSON parse error
     (`readJsonBody`).

**A second round** reviewed what the first didn't reach: the MCP server and the phone API, the
public token pages, CRM, Staff and Care's connectors, the app's own screens, and the shared helpers.

9. **Public links.**
   - An expired signing link signed anyway: `expiresAt` was saved and never read.
   - The public PDF download returned a 500 for any title with an en dash or a curly quote.
   - Bots, link unfurlers and the sending team no longer count as views or fire "first opened".
     A guest still counts, because a guest is the client. The onboarding link no longer counts
     an unfurl as opened, and it is `noindex` like every other token page.
   - The client-facing write routes (accept, comment, view, sign, decline) and Care's inbound
     webhook refuse a suspended business (§368).
   - Follow-up webhook messages on one conversation are no longer dropped as duplicates.
   - The sign page lost its canonical link to a 404.
   - A revoked badge stops showing within minutes, and a brand preview stops once sharing is
     off.
10. **MCP and Foundry OS.**
    - `list_pulse_scans` and `pulse_scan_result` are scoped like their REST routes.
    - A scan still running is no longer reported as failed with a score of 0.
    - A recording that crashes the worker fails after its attempts instead of being retaken
      forever, and its meeting says so.
    - The phone assistant uses the asker's timezone.
    - Database errors no longer reach MCP clients or the model verbatim.
11. **CRM, Staff and Care.**
    - A notification can no longer be grouped into another business's row.
    - CRM stage suggestions a skipped AI run missed are judged on the next run.
    - CRM, Gmail, Reddit and the app stores don't move their sync time past messages they
      failed to read or never reached. Reddit reads with a 10-minute overlap.
    - Converting a lead can't take another client's proposal by name.
    - Saving a developer without `code.viewRates` no longer wipes their rate, and a save with
      the permission no longer overwrites the rate card with a stale figure.
12. **Screens.**
    - The standup note isn't wiped by a refetch while typing.
    - Wiki edits are saved when switching section inside the autosave window.
    - Escape in an @mention list no longer closes the task drawer and loses the comment.
    - Record a deal takes decimal amounts.
    - "Today" defaults are the local day in leave, expenses, absences, deals, the team
      calendar, the Desk and lead plans.
    - The support-data month no longer starts the day before.
13. **Shared helpers.**
    - "Copy for Sheets" neutralises formulas, as CSV export already did.
    - A stray quote in a CSV import no longer swallows every row after it.
    - "29 feb" in quick add can't become 1 March.
    - Blocks costing totals add up: they are worked in pence, and a discount over 100% is
      clamped.
    - A Press credit line mirrors its invoice line to the penny.
    - Two more CSV writers neutralise formulas.
    - `//host` is no longer taken as a site-relative link.

**A third round** covered integrations, people and roles, Money and the platform console, and
the infrastructure.

14. **Integrations.**
    - A Jira issue that failed to sync once was never retried. The cursor now stops at the
      earliest failure.
    - The Scribe cron put a manually moved meeting back on its old client.
    - Fetching a call's notes again wiped its action items, including ticks and task links, and
      paid for the summary twice.
    - Dispatch read the start of a long Slack thread, not the latest messages.
    - The meeting-summary cache was keyed per viewer, so teammates never shared a summary.
    - A revoked Google sign-in shows Reconnect, not an error.
    - `/desk` can't add an item for an archived member.
15. **People and roles.**
    - A Google sign-in could use up an invite addressed to someone else, if the first name
      loosely matched.
    - An invite could be accepted twice, or after it was withdrawn.
    - Accepting as an archived member used the invite up and did nothing.
    - Reinstating or restoring someone left them on an old or archived custom role.
    - UK staff were charged leave on the August bank holiday (`GB` now uses England's
      calendar).
    - Only the first day of a multi-day holiday counted.
    - A half day came off a day that wasn't a working day.
    - Merging two Staff records could make someone their own manager.
    - Demoting the last Super Admin answers 400, not 500.
16. **Money and the platform.**
    - A developer paid in a second currency dropped out of Money's team cost and margin. Each
      currency is now converted, or listed as unconverted.
    - Resetting Demo Co left rows in the 48 tables with a bare `workspaceId`. It now uses the
      same delete planner as deleting a business.
    - A sign-up that failed after its business was made could make a second one on retry:
      the business and its owner are now made in one transaction. Two Google sign-up callbacks
      with the same state can't both proceed.
    - Self-hosted (LOCAL) model calls were priced at Sonnet's rate on the AI usage page.
    - A declined document no longer gives a project its budget.
17. **Infrastructure.**
    - The uptime cron pruned 30 days of checks every minute with no usable index. It now
      prunes hourly, with `@@index([checkedAt])`, which is additive.
    - The two 15-minute crons (`purge-businesses`, `dispatch-tests`) run one at a time.
18. **Pulse gave wrong answers.** No check was removed or renamed; each fix has a test built on
    the input that used to be wrong (`pulse-checks/__tests__/audit-430-quality-pass.test.ts`).
    - The `.env` and `.git/HEAD` probes joined onto the scanned URL, so a query or fragment
      (`/?utm_source=x#top/.env`) fetched the homepage and passed. They now probe the site root
      (§256 had missed these two).
    - Any `X-Frame-Options` value passed, including `ALLOWALL` and `ALLOW-FROM`, which browsers
      ignore. Only `DENY` and `SAMEORIGIN` count now.
    - Two CSP headers arrive joined by a comma, and `frame-ancestors` in the second was lost. Each
      policy is now read on its own.
    - Grades counted not-applicable and inconclusive checks as failures, so no site could reach
      A+ on accessibility.
    - `no_mixed_content` matched ordinary links (`http://www.cssdesignawards.com/`) and missed
      `http://` images. It now looks only at `src=` and `<link href>`.
    - Unquoted attributes from minified HTML failed `og_tags` and `canonical_url`.
    - `meta_robots` failed on `noindex` in any meta tag (such as `googlebot-news`), not only
      `robots`.
    - `Strict-Transport-Security: max-age=0`, which turns HSTS off, passed. It now warns.
    - `http_redirect` read one hop, so http → http://www → https warned. It follows up to five.
    - Sitemap `<loc>` values in CDATA are read.
19. **Press.**
    - Two tabs or two people saving one document: the last save won silently. The editor now
      sends the version it loaded (a hash of the file) and gets 409 if the file changed, with a
      banner to reload. Saves without a version (the gallery, the MCP) work as before.
    - Switching light or dark remounted the editor with the file it opened with, losing recent
      edits and then saving the old copy. It no longer remounts.
    - Insert → Cover saves first, so unsaved typing isn't lost.
    - A failed load opened a blank editor that could autosave over the real file. It now shows
      an error with Retry, and nothing can save until the file has loaded.
    - A signed or out-for-signature Press document could still be edited (423 now, as Blocks).
    - "Open a .docx" accepted any zip; it now needs a real Word file (415), and a body over
      25MB is refused before it is read.
    - Due dates were a day out across the clocks changing.
    - Drive backup stored Press documents as an empty page and marked them backed up. It now
      uploads the .docx (Drive converts it). The client archive loads one document at a time.
20. **Dispatch and knowledge.**
    - A question of only short or common words (or not in Latin script) broke `search_knowledge`.
    - **Privacy:** a private Foundry OS recording filed under a client was indexed, fed into
      client facts and readable through Dispatch. It is now left out of both, passages already
      indexed are removed, only its owner can move it, and Dispatch's `get_meeting` refuses it
      for anyone else (and in any channel).
    - `get_document` showed priced sections in a Slack channel answer.
    - Gemini's streamed tool calls without an `index` were merged into one.
    - A second Confirm while the first was running said "cancelled"; it now says it's being
      carried out.
21. **Tasks and the wiki.**
    - The "next release" left out the release due today and every overdue one with open work,
      and the client saw releases hidden from their Timeline.
    - The weekly update's completed tasks are read newest first.
    - A deleted client's tasks still counted in My tasks, HQ and the standup.
    - Two cards with the same order key made a drop do nothing. The server now re-spaces the
      lane when that happens.
    - Editing a card could undo a hide from the Plan made at the same moment.
22. **HQ and the rest.**
    - People with `starters.manage` saw Version history but got 403 on every version.
    - Foreman flagged a feature block as slipped for ever when it held an archived, unfinished
      task, and named leavers in overdue findings.
    - Monitor-triggered Pulse pushes went to every member's phone, guests included. They now go
      to internal members who have Pulse.
    - Ticking a repeating to-do from the Mac twice at once could make two next copies.
    - Acting on a commitment in Needs you left the Commitments page stale.
23. **Security.**
    - **"View as" reached the platform console.** A workspace Super Admin viewing as a platform
      admin passed `requirePlatformAdmin`, which opened every `/api/platform` and `/api/dev`
      route. It now refuses while previewing. (Writes under "view as" are otherwise still
      allowed and gated as the target, as designed.)
    - **Open redirects after sign-in.** The NextAuth redirect callback accepted
      `https://foundry.gitwork.co.uk.evil.com`, and the login page linked to any `callbackUrl`.
      Both go through `src/lib/safe-redirect.ts` now.
    - **MCP consent** defaulted to approve and took a POST from any site. It now approves only
      when asked to, and refuses cross-site posts.
    - **Invite tokens** were `cuid()`; new invites use 32 random bytes.
    - **Signing evidence** stored the client-supplied first `X-Forwarded-For`; it uses the same
      IP the rate limiter trusts.
    - The env API key is compared in constant time, and the client login no longer says which
      addresses are Gitwork members before the password is right.
    - **Studio's image proxy** served remote SVG on Foundry's origin behind a regex sanitiser
      (XSS if opened directly). Its responses now carry a sandboxing CSP and `nosniff`.
    - **Slack:** a client's request title, an approver's name and people's names in the leave
      digest went into Slack unescaped (`<!channel>` pinged everyone). Standup-card buttons, the
      comment modal and `/desk` accepted anyone in the Slack workspace; they now need an active
      Foundry member, and statuses go through the tasks service.
24. **Portal.**
    - The client summary board showed every client to developers who only see their own.
    - The client list sent the lead value to people who can't see money.
    - A lead opened for any Portal user who had its slug (404 now unless Super Admin).
    - A submitted onboarding link stayed editable, and the edits were lost; a double submit made
      two clients, and a client named "Summary" got a slug no page could reach.
    - Deleting a client left its developers placed on it.
25. **Scheduled work.**
    - Client archive re-queued the same clients every minute (and a failing one for ever),
      starving the rest. A client is now retried once a day.
    - 25 dead library links blocked every other link's refresh.
    - One unreadable reply stopped a business's facts and spent AI on it every 30 minutes; it is
      now skipped.
    - Commitments sync and metrics refresh ran for suspended businesses (§368).
    - `knowledge-index` runs one at a time.
    - One business's bad Slack token stopped the leave digest for the rest, and the digest posted
      on bank holidays (the weekly roll-up moves to Tuesday after a bank-holiday Monday).
    - Gitwork's meeting backlog could use every other business's share of the transcript pull.
26. **Studio.** One brand font without a weight dropped every brand font (each is fetched on its
    own now); Save to Drive could pick "Creative brief" over "Creatives"; two MCP edits to one
    design could lose one.
27. **Staff and Backstage.**
    - **Any member, guests included, could read every Staff and hiring record** (notes, analysis
      runs, scores) through `GET /api/codeclear/candidates`. Both GETs now need Staff, and adding
      a note or applying a GitHub analysis needs `canManageCode` (and no longer returns rates to
      people who can't see them).
    - The Backstage calendar, team, alerts, absences and team-events GETs answered guests. They
      are internal-only now, and a leave's type (Sick, say) is shown only to the person, HR and
      approvers; everyone else sees Other.
    - HR's Drive copy fell back to any member's Google account, so a passport could land in a
      colleague's Drive. It uses only the backup account or a Super Admin's now.
    - A receipt could be replaced after the expense was decided, wiping the reviewed one.
28. **Billing.**
    - Starting a free trial while paying through Checkout cancelled the paid sign-up: the
      business was never made.
    - The payments ledger could record one invoice, payment or refund twice (a refund then
      counted double). Each write now takes a lock on its Stripe id.
    - Two Checkouts for one business both billed. Opening a new one expires the old, and a second
      subscription no longer replaces the first: it raises an alert instead.
    - An in-app Checkout made a business ACTIVE before a delayed payment (Bacs, SEPA) cleared.
      `checkout.session.async_payment_succeeded` is handled now; **add it to the Stripe webhook**
      (`docs/setup/stripe.md`).
    - A business waiting to be deleted is suspended, which also stopped its members downloading
      their own data or asking for help. Those two are allowed during a deletion suspension.
    - A Stripe event is claimed before it is applied, so two deliveries can't both apply it.
29. **Foundry OS and devices.**
    - Two `complete` calls at once made two meetings.
    - A worker whose claim had been taken over could still write its late transcript. Claims now
      carry a token (`X-Foundry-OS-Claim`), which `deploy/os-worker/worker.py` sends.
    - Agent host tokens kept working after the person left, their phone was disconnected or the
      business was suspended; disconnecting now revokes the hosts and push subscriptions.
    - Recordings of a suspended business were still transcribed and analysed.
    - A session key reused in another workspace returned that workspace's session.
    - Registering a device token needs an active member.
30. **Provenance.** Issuing a mark withdrew another client's mark for a project of the same name
    (and linked its reader to the new certificate); any member could list every mark without the
    `provenance` permission; the badge said "sealed" without checking the seal.
31. **Care connectors.** Replies sent from Care came back on the next sync as a second copy;
    Gmail replies went to a display name with no address and failed; mail from
    `nosupport@acme.com` counted as our own; a webhook without an id opened a new conversation on
    every re-delivery; IMAP read any size of message into memory (over 10 MB is skipped now).
32. **API routes that checked nothing themselves.** The middleware checks that there is a caller
    and that the *business* has the module, never that the *person* may use it, so each `/api`
    handler must gate itself. A sweep of all 838 route files found these gaps, each now given the
    check its sibling route already had:
    - `documents/[id]/pull-support-data` pulled any Care client's figures, even another
      business's, into a document.
    - `GET /api/documents/[id]` (and its snapshot, version, file and deck reads) skipped the
      doc-type gate and cost blanking, so a developer could open an MSA by id. It reads through
      `loadDocumentForViewer` like `/api/proposals/[id]` now.
    - A document's activity showed viewers' IP addresses to anyone who could open it; AI apply
      and re-sending signing emails had no permission check; templates listed admin types.
    - Launchpad file downloads, a client's board, course requests, mentionables and links answered
      anyone signed in, whatever their clients.
    - Three more Backstage reads answered guests; the Pulse pricing config and every client's
      brand colours answered any member.
    - **MCP:** `share_document` (and `export_document`'s share link) didn't need `docs.share`;
      `get_document` returned costs to people who can't see them; `list_monitors` gave guests
      heartbeat ping URLs (a credential); `list_members` answered guests; `list_documents` didn't
      need Docs.
33. **Things people typed, and pressed twice.**
    - The wiki Costs editor turned 49.99 into 4999 (each keystroke went through `Number()`, so
      the dot vanished) and "1,200" into nothing. It keeps the text while editing and parses on
      Save, refusing what doesn't parse.
    - Studio's slider boxes clamped on every keystroke, so 48 couldn't be typed into a box whose
      minimum is 24.
    - Enter pressed twice made two clients (with two sets of Slack channels), two invites, two
      API keys (one never shown), two subtasks, two notes with two Slack pings, two lead actions.
      Each now has a synchronous guard.
    - Starting a new Dispatch chat mid-answer poured the old answer's cards into the new chat;
      the old stream is aborted now.
    - HQ's "off today", the calendar's Today and Tomorrow, the overdue highlight and a new
      project's start date were a day behind between midnight and 1am in summer time.
34. **Heavy reads.**
    - `/api/team`, every MCP and phone call (`validateAccessToken`) and every document open
      loaded whole User rows, avatar image (up to ~8MB) included.
    - The expenses list loaded every receipt image; the client page loaded every document's
      .docx bytes.
    - Each wiki token action (a Launchpad edit, a blocker reply, a link preview) built the whole
      wiki to check the token; a narrow lookup with the same rules does it now.
    - The wiki's light load still read every code file's contents; monitors cost ~8 queries
      each per wiki load (now a few batched queries).
    - The Dispatch usage report scanned every business's messages. `@@index([createdAt])` on
      `DispatchMessage` (additive).
    - **Not done:** knowledge search has no text or vector index (`tsv`, `embedding`). The
      columns are `Unsupported`, so an index made by hand may be dropped by `prisma db push`;
      it needs the migrate stage.
35. **Study, Proof and the Pulse agents.**
    - A study whose AI calls all failed (the budget's hard stop, a bad key) ended COMPLETED with
      empty interviews and no report; an error mid-run left it RUNNING for ever. Failures are
      FAILED now and the budget stop surfaces. Two clicks on Run ran it twice, each deleting the
      other's sessions; the run and plan claims are conditional (409). A study could be tied to
      another business's client, and PATCH could set any status.
    - Proof documents could be created without Docs edit, and linked to another business's
      proposal.
    - **The fix agent read other repositories with the business's GitHub token**: a file path
      from the model (so from a prompt-injected repo) like `../../other-org/private/…` was
      normalised by `fetch`. Every path is checked segment by segment and encoded now. The
      agent also checks the AI budget before each model call and stops at six fixes.
    - Gitwork's own Vercel token answered every business's scans of `*.vercel.app` URLs. It is
      used for Gitwork's scans only.
    - PageSpeed categories that couldn't be measured were scored FAIL (now inconclusive); two
      "run browser checks" at once duplicated rows.
    - Curator and Foreman cached an unreadable AI reply as "nothing found", so the same inputs
      never asked again; Curator lost one of two proposals applied at once.
36. **Roles, settings and the public routes.**
    - **"View as" could take over an account.** A Super Admin viewing as a teammate who also
      belonged to another business could reset that teammate's (global) password as if it were
      their own, and so sign in as them there. Self-service writes refuse while viewing as
      someone (password reset, the CRM mailbox, MCP connections, the rank check on your own row).
    - **An Admin could grant permissions they don't hold** through a person's overrides,
      including HR's sensitive data and expenses. Below Super Admin, a grant must be one you
      hold, and HR and expenses are Super Admin only.
    - Settings routes checked the role while their pages checked the permission, so narrowing
      Admin in Settings → Roles hid the page but not the API (API keys, integrations, Slack
      webhooks, custom hostname, models). They need both now.
    - Client bank details were decrypted for anyone who could edit clients; they need financials
      too. `maskKey` showed most of a short key and crashed on 9–10 characters. AES-GCM tags must
      be 16 bytes.
    - **Requests in a client's wiki answered anyone holding the share link**, without the wiki
      sign-in: create, edit, delete, screenshots, replies (with Slack pings), the team's names. A
      link shared for one section reached Requests too, and the integrator's intake token opened
      the client-facing routes. They need a signed-in wiki user or staff now; only the documented
      screenshot upload takes the intake token (`docs/client-intake-api.md`).
    - A DevSignal candidate could post their own test score (999 of 1) and resubmit stages; the
      Care webhook decrypted every connection for any random token (now format-checked, rate
      limited, constant-time; **a hashed token column is the real fix**); a document's view,
      comment and accept links were unthrottled and posted to Slack on every reload; GitHub
      monitor secrets were cuids; archived clients' timeline and brand links kept serving.
37. **CodeQL's first findings.** The new CodeQL workflow flagged 17 places in the code this pass
    touched. Real ones are fixed: an exponential regex on S3 hosts and a polynomial one on
    invite emails, App Store and Stripe links matched anywhere in a page (look-alike hosts
    counted), entities decoded twice, tag stripping that a single pass could leave a tag in
    (`src/lib/strip-tags.ts` repeats until none are left), and Drive queries that didn't escape
    backslashes. The two false positives were rewritten to read plainly rather than suppressed.

**Care.** Sync and reply now make one pinned host check (#1180) instead of two lookups, and §429's
"still open" note is closed.

**The repo.**
- **CI:** CodeQL runs on every PR, on `main` and weekly (`.github/workflows/codeql.yml`; results in
  the Security tab, not blocking). Dependabot opens one grouped PR a week for minor and patch npm
  updates and a monthly one each for Actions and the Docker base image; majors are ignored on
  purpose.
- **New files:** `SECURITY.md`, a PR template and `.editorconfig`.
- **README:** rewritten. It described the first proposal MVP on Next.js 16 and the long-gone
  `gitwork_api_session` cookie.
- **Lint:** the 41 warnings are cleared. ESLint now ignores a leading `_` on purpose-unused names.
- **Types:** the auth callbacks' `as any` casts are gone (the session fields are typed in
  `src/types/auth.ts`).
- **Removed or moved:** a stray `.tmp-lite.ts`, two screenshots, and a `playwright-core` symlink
  into a deleted temp folder are removed from the root. The three old build prompts moved to
  `docs/prompts/`.

**Not done: Dan's calls.**
- **Document numbers.** The real fix is `@@unique([workspaceId, documentNumber])`, which drops a
  constraint, so it must be applied by hand before it merges (§2).
- **Seats.** `syncBillingSeats` sets Stripe's quantity to the active members. A business that
  paid for more seats is cut back on its first team change. Decide which is right.
- **Expenses.** Any review status can follow any other, so a rejected expense can be marked
  reimbursed. Decide the allowed moves.
- **Monthly repeats on the 31st.** "Every month" from the 31st drifts to the 28th after
  February. Keeping the day needs somewhere to store it, such as a `repeatDay` column; `extras`
  is the Mac's contract and can't hold it.
- **Very busy mailboxes.** A Gmail or CRM read that hits its cap now keeps its sync time, so
  nothing is skipped. But a mailbox that always has more than the cap never moves forward. It
  needs pagination if that happens.
- **Deploys don't wait for CI.** `deploy.yml` runs on every push to `main` alongside Checks, so
  a red run never stops a deploy. A direct push with `--no-verify`, or a squash commit, reaches
  production untested. Start the deploy from `workflow_run` on a green Checks run.
- **The schema push in the deploy** runs `npx --yes prisma@…` as root with every production
  secret loaded, fetching Prisma fresh from npm. Build a `migrate` stage from the lockfile
  instead.
- **No healthcheck on the app container**, so a hung Node process stays down until someone
  notices. It needs a compose `healthcheck` and something on the box that restarts an unhealthy
  container.
- **The Content-Security-Policy** only sets `frame-ancestors`. Start a `script-src` policy in
  Report-Only.
- **`/tmp/foundry-cron.log`** grows for ever; it needs a logrotate rule on the box.
- **Licence codes**: one business can redeem a multi-use code more than once and stack the
  months. Decide whether that is intended.
- **Subscription event order.** Stripe events can arrive out of order. Ordering them needs a
  stored "last applied" time on the workspace (a schema change).
- **A deleted client's wiki stays open** to its users, and its share isn't turned off. Decide
  whether deleting a client should end their access.
- **Renaming a client changes its slug**, so links already sent (notifications, Slack, bookmarks)
  stop working. Keep the slug, or record old ones and redirect.
- **Invoice numbers can be reused after a delete.** The next number is the highest that still
  exists plus one. Either refuse to delete a sent invoice (credit note instead) or keep a
  counter that never goes back.
- **A turned-off share link works again** if sharing is turned back on, because the token is
  kept. Decide whether turning sharing off should revoke the link.
- **Password invites and resets.** An invite with no email lets its holder create a password
  account for any address, which the real person later lands in. Verify the address first, or
  require an email on invites that accept a password. A password reset also leaves existing
  sessions and tokens working; ending them needs a `passwordChangedAt` on `User`.
- **"View as" can write**, attributed to the person being previewed. Decide whether a preview
  should be read-only.
- **The "Developer rates" switch only hides money in the browser**; the API still returns it.
  Decide whether it is a display switch or a permission.
- **Team cost ignores `allocationPercent`**, so someone at 50% on two clients costs both in full.
- **Privacy requests aren't verified.** Anyone can ask, by the public form, for someone else's
  account to be erased, and nothing checks they own the address. It needs a confirmation email
  and a `verifiedAt` on the request before Erase is allowed.
- **Phone tokens can't be revoked** (30 days, stateless), and the phone and Mac POSTs have no
  idempotency key, so a retried leave request or to-do is made twice. Both need a column.
- **"Who HR looks after" doesn't narrow HR's view of personal details and HR documents.** Decide
  whether it should.
- **Provenance's register** still matches a schedule to a mark by project name on screen.
- **Foundry OS recordings filed under a client** still show in the client's meeting list and
  Dispatch's evidence pack. Only the recording's owner can file one there now.

**Still open.** The check resolves the name once, and imapflow and nodemailer resolve it again
when they connect, so a name whose DNS changes in between could still reach a private address.
Closing that means connecting to the checked address itself, which is a larger change to both
libraries' setup.

## §431 — `/api/me`: the iOS app reads who you are with its own token

**Why.** The iOS app is being rebuilt from the ground up on iOS 27. Its Home tab draws each
person's dashboard, and it needs what the web's `/api/account` already returns: role and its
name in this business, live permissions, the products switched on, the dashboard. But
`/api/account` reads the browser session (`auth()`), so the app's mobile token was refused there.

**What changed.**

- `GET /api/me` resolves the caller with `requireAuthedUser(request)`, so it takes the mobile
  token (and a browser session), and runs the workspace gate like every other route (§368).
  It returns the profile below, plus the business's identity for the app's tint and logo
  (`workspaceIdentity`: name, product name, accent colour, logos), and `home`: the dashboard to
  draw, already resolved.
- The profile both routes return is built once, in `src/server/account-profile.ts`
  (`accountProfile`), so the web's settings and the app can't drift apart. `/api/account`
  spreads it, and keeps what is only the web's: syncing the Google name, billing, and the
  one-time member tour.
- `resolvedHomeLayout` (`src/lib/hq-layout.ts`) is the dashboard the app draws: the role's
  layout (or Foundry's default for that kind of role), the person's own arrangement over it,
  then only the blocks their permissions show. Pure, and tested with the same cases as HQ.
- **No billing in `/api/me`.** The app never shows plans or prices (App Store rule 3.1.1), so
  the route doesn't send them. `src/__tests__/api-me-route.test.ts` fails if the route or the
  shared profile mentions billing, a plan, Stripe or checkout, if `/api/me` reads `auth()`
  instead of the token, or if either route stops using `accountProfile`. Checked: it fails
  with a billing field put back.

**Not changed.** Nothing the web shows. The existing source tests for the dashboard fields
(`hq-layout.test.ts`) now look for them in the shared profile.

## §432 — A proposal Dispatch makes can be changed before it's confirmed

The iOS app (rewrite, Dec 2026) shows a task Dispatch proposes as a short card: the task, whether
the client will see it, Cancel and Create Task. Create Task opens a sheet with the title, owner
and due date filled in, and the person can change them before the task is made. Until now the
confirm call carried only `{decision}`, so anything changed in that sheet would have been lost.

`POST /api/dispatch/actions/[id]` now takes an optional `edits` on confirm:

```json
{ "decision": "confirm",
  "edits": { "tasks": [{ "title": "…", "dueDate": "2027-01-05", "assignToMe": true }] } }
{ "decision": "confirm",
  "edits": { "title": "…", "dueDate": null, "status": "IN_PROGRESS" } }
```

- **Which actions.** `create_tasks` and `create_subtasks` take `tasks`, one entry per proposed task
  in the same order (a list of another length is refused). `update_task` takes `title`, `dueDate`
  (`null` clears it) and `status`. Any other kind with edits is a 400 "This can't be edited".
- **Nothing the proposal couldn't do.** There is no field for an assignee: `assignToMe` makes a new
  task the asker's or nobody's, the rule Dispatch's own proposals follow, and the executor checks
  it again. An edited update still goes through `mayChangeTask` when it runs.
- **Checked first.** Edits are validated before the proposal is claimed, so a bad edit leaves it
  pending and the person can try again. Cancelling ignores them.
- **The record matches.** An edited proposal's stored `payload` is replaced with what was actually
  done.

The merge is pure, in `src/lib/dispatch/action-edits.ts`, with its tests beside it; the executor's
tests (`decide-action.test.ts`) cover edits applied, a bad edit leaving the proposal pending,
cancel ignoring edits, and an edited update still refused on someone else's task. Proved by
letting `assignToMe` add a second person: three tests failed.

§430 and §431 are used by open PRs #1176 and #1177.

## §433 — A task on the Plan's Timeline opens a card: who's on it, and its acceptance criteria

Dan asked for a task on the Timeline to open on click, showing the task's title, who's on it and
its acceptance criteria, "and any other details a client would need to see". A task bar used to
carry only the browser's one-line tooltip (title · behind · sign-off). Clicking a bar or a name
opened the full card dialog, but only for cards the viewer could act on. For the team's dev
tasks, clicking did nothing.

**What changed.**
- **The card.** `src/components/clients/wiki/wiki-board-timeline-peek.tsx` shows:
  - what kind of work it is, and its title;
  - **Assignee(s)**, or "Not assigned yet";
  - its status and sign-off;
  - its release, with that release's dates;
  - its due date, and "overdue" when it has passed;
  - when it was done;
  - its estimate and priority (only when not Medium);
  - progress across its linked tasks, its checklist, what it waits on, and its area;
  - **its acceptance criteria**, rendered as markdown, or "None written yet.";
  - the start of its description.

  The facts come from `peekFacts`, which is pure and tested.
- **How it opens.** Pointing at a bar shows the card at the pointer. Clicking a bar, or a task's
  name in the rail, keeps it open. Esc, a click elsewhere or a scroll closes it. **Open card**
  opens the full dialog, and only appears for a card the viewer may open. Every task opens its
  card now, the team's dev tasks included. The bar's `title` is gone, so one tooltip doesn't
  draw over the other; its full name moved to `data-full-text`, as on the Gantt (§237). The card
  renders through a portal with `position: fixed` and stays inside the window.
- **Acceptance criteria reach the board.** `WikiBoardCard.acceptanceCriteria` is read from
  `Task.acceptanceCriteria`. The client's copy carries it for product cards and for the
  client's own cards. It also carries it for the team's dev tasks when "Client sees" includes
  them, because it is the brief the work is checked against, not internal notes. A dev task's
  description, which holds the team's notes, still never goes. The card dialog shows the
  criteria too, read-only.

Tests: `src/components/clients/wiki/__tests__/wiki-board-timeline-peek.test.tsx` covers the
facts, pointing at a bar, clicking, Open card, Esc, the rail, and a task the viewer can't open.
`src/server/__tests__/wiki-board.test.ts` covers the criteria in the client's copy, a dev
task's included, without its notes.

## §434 — A client's bank summary only reaches people who can see money, and the client detail blanks money unless asked

§428 (item 2) blanked the retainer and the lead value on `GET /api/clients/[slug]`, and §430 gated
the lead value on Portal's list and the full bank reveal. What this adds, from the same review:

- **The bank summary still went to anyone who could open the client.** The record's `bank` (on
  file, currency, last four digits of the account) is now in `CLIENT_FINANCIAL_FIELDS`
  (`src/server/client-financial-fields.ts`), so it is blanked and dropped with the rest.
- **The blanking lived in one route.** `getDerivedClientDetail` now takes `{ includeFinancials }`
  and **defaults to false**, so a new caller gets the safe answer. The detail route passes
  `!viewer || canViewClientFinancials(viewer)` (§428's rule: no identity is a trusted API-key
  caller) and no longer blanks on its own; it keeps §430's lead check first. MCP `get_client`
  passes `canViewClientFinancials(user)` (it already put the retainer in its answer only for
  financial viewers); `list_platforms` and the Starters merge never read these fields and keep the
  default.

**On the page.** The Retainer block in Edit client (§351) shows only to financial viewers, and the
payload leaves the retainer out for anyone else; the pending-review checklist's Bank details row is
left out for them too (it would have said "Not on file"). Everything else already coped with null:
the Bank details button and modal render only when `bank.onFile`, and the lead card and Lead CRM
only reach Super Admins.

`src/app/api/clients/__tests__/client-detail-financials.test.ts` drives the real routes and the
real `getDerivedClientDetail` over a stubbed Prisma: a developer gets nulls, a
`clients.viewFinancials` holder, a Super Admin and an API key get the figures, a non-financial
editor's save drops the fields and a financial editor's keeps them, `getDerivedClientDetail` blanks
by default, and the list blanks `leadValue`. It also covers §430's bank reveal: a non-financial
manager and a financial viewer without `clients.manage` get 403, no signed-in person gets 401, and
in each case nothing is decrypted; a financial manager and a Super Admin get the account, and the
audit entry names them. Checked by putting the old code back: the protective cases fail.

**Not changed.** MCP `update_client` still lets a `clients.manage` holder set the retainer: it is
an explicit write, not a save that echoes a blanked form. Platform credentials
(`revealClientPlatform`) are not money and keep their `clients.manage` gate.

## §435 — Deploys wait for CI, the route guard checks what it trusts, and the rest of the quality pass's list

The follow-up to §430: the items from its "Not done" list that could be finished from the repo.

**Deploys wait for CI.** `.github/workflows/deploy.yml` ran on every push to `main`, in parallel
with Checks, so a commit whose tests failed was already live by the time they did. It now runs on
`workflow_run` once Checks completes, and ships only a successful run from a push to `main`. It
builds and tags the commit Checks passed (`workflow_run.head_sha`, as `RELEASE_SHA`), not whatever
`main` had become by then. Run it by hand from Actions to deploy without waiting (a rotated
secret, an emergency). `main` also refuses force-pushes and deletion (a repository ruleset).

**The route guard checks what it trusts.** `route-authorization.test.ts` used to accept any
handler that resolved the caller and passed it to some server function, without asking whether
that function checked anything: §430 found about twenty routes that slipped through that way. Now
such a handler passes only by calling a function on `GATED_CALLEES`, imported from the file that
entry names, and a second test reads each listed function and fails unless it really asserts a
permission, a role read from the database, or calls another listed function. 154 functions are
listed (136 handlers); 82 handlers that read or change only the caller's own data have a verdict
saying so. It found one more gap: `GET /api/audit-log` checked the role in the session token, so a
demoted Admin kept reading the audit log until their token was re-minted. It now reads the role
from the database (`requireAuthedUser` + `assertAtLeastAdmin`).

**The production container reports its own health.** `docker-compose.yml` gives the app a
healthcheck on `/api/health` (Node's own fetch; the image has no curl), so `docker ps` shows
"unhealthy" for a wedged process rather than "Up". The file's hash is in
`deploy/compose-history.sha256`, so the deploy replaces the box's copy.

**A content security policy, report-only.** `next.config.ts` sends
`Content-Security-Policy-Report-Only` with every page: broad for now (inline scripts and `https:`
sources), with `object-src 'none'`, `base-uri 'self'` and `form-action` already tight. It blocks
nothing; watch the browser console across the app, narrow the sources, then enforce it.

**The cron log rotates.** Every crontab line appends to `/tmp/foundry-cron.log` and nothing
trimmed it. `deploy/run-cron.sh` moves it to `.1` past 20 MB, so the two never hold more than
about 40 MB. Tested in `src/__tests__/deploy-scripts.test.ts`.

**One monitor scan per push.** A GitHub redelivery, a burst of pushes or the hourly cron at the
same moment each started a full Pulse scan of one monitor. `triggerMonitorScan` now claims the run
with a conditional stamp on `lastRunAt`, so one caller per two minutes gets in
(`src/server/pulse-agents/__tests__/monitor-run-claim.test.ts`).

**Dispatch's web search decodes entities once.** `htmlToText` in `src/lib/dispatch/wide-search.ts`
decoded `&amp;` first, so `&amp;lt;` became `<`. It now uses `stripTags` and the single-pass
`decodeEntities`.

**The wiki's light load no longer builds the whole board.** A wiki opened without its board
(`board: false`) still ran the full board build to work out the summary. `loadWikiBoardSkeleton`
in `src/server/wiki-board.ts` reads only what the summary uses and lays it out the same way;
`wiki-board-skeleton.test.ts` proves the summary equals the full board's.

**CodeQL's first full scan of `main`.** 104 alerts were open, from before the workflow existed.
14 were real and are fixed:
- three regexes that backtracked on input a scan or Slack controls: the Dockerfile tag check in
  `containers.ts` (exponential), the "use client" comment pattern in `web-repo-source.ts`
  (exponential), and the Slack mention label in `dispatch/resolve.ts` (quadratic);
- the DocuSeal route treated any address containing "example.com" as a placeholder, so a real
  signatory at `myexample.com` had their address swapped or the send refused (`isExampleEmail`);
- DevSignal's access cookie was a bare sha256 of the shared password, which anyone holding the
  cookie could test guesses against offline. It is now an HMAC keyed by `AUTH_SECRET`; existing
  cookies ask for the password once;
- eight places decoded `&amp;` before the other entities, so a typed `&lt;` came out as `<`.

37 more were rewritten to say the same thing in a form CodeQL can follow: one-pass trims and email
shapes in `src/lib/linear-text.ts`, host checks by `isHostOrSubdomain` rather than a substring,
`stripTags` in place of one-shot tag regexes, a sturdier image-proxy SVG clean-up (its CSP sandbox
is still the real control), and crypto for fallback ids. Tests in
`src/lib/__tests__/codeql-linear-rewrites.test.ts` and `devsignal/__tests__/apply-cookie.test.ts`.
53 were left: Pulse's own detectors (patterns it looks for in scanned code, not sanitisers),
browser navigation already behind `assertScannableUrl`, non-secrets in localStorage, and two
quadratic mention patterns whose fix would change which names parse. The two "system prompt
injection" alerts on `completeText` in `ai-provider.ts` were dismissed as by design: it is the
shared helper that passes on each feature's own prompt.

**Still Dan's:** requiring CI before a merge to `main` (it would refuse the direct pushes §2 allows
for small fixes), the Prisma migrate stage, the knowledge-search GIN/HNSW indexes and the hashed
Care webhook token (both need SQL applied by hand), the Stripe
`checkout.session.async_payment_succeeded` webhook event, and the decisions listed in §430.

## §436 — Every MCP tool asserts authority, reaches a gate the test has read, or says why it needs none

§435 made the API route guard read what it trusts. The MCP tools had no guard as a whole: the
scope tests (`mcp-tools-scope`, `document-tools-scope`, `pulse-tools-scope` and the per-module
tests) run named handlers on mocks, and `tool-catalog-parity` greps about a dozen writers for
`assertCan(`. A new tool that handed the caller to a function that only scoped by workspace
passed all of them.

`src/server/mcp/__tests__/mcp-tool-authorization.test.ts` splits every tool out of
`src/server/mcp/*.ts` (276) and fails one that neither asserts authority itself nor calls an
entry on `GATED_CALLEES` (35 functions, keyed `name@file`, with the call resolved to that file:
defined there, imported, or handed in from `handler.ts`). A second test reads each listed
function's own source and fails unless it asserts authority or calls another listed gate; a
third fails on entries nothing reaches. `isExternalRole` only counts as a gate in the form
`if (isExternalRole(user.role)`, because `actorFor` uses it to label a change, not to refuse one.
Two tools have verdicts: `list_studio_options` (a fixed catalogue) and
`delete_dispatch_conversation` (the caller's own chat, as its REST route).

No tool needed fixing. The workspace gate (§368) was confirmed on every way into the tools:
`/api/mcp`, Dispatch's tool loop and confirmed actions, and the Foundry OS phone.

**For Dan:** the wiki's own `GET .../wiki/costs`, `/comparisons`, `/estimates` and `/insights`
routes need Manage clients, but the whole-wiki route serves the same sections to anyone who can
see the client. Whether to tighten the whole-wiki route is a product call.

## §437 — Production, CI and the engines move to Node 26 together, and the component tests run on it

Dependabot's #1184 moved the Docker image to `node:26-alpine`, but CI ran on Node 22, so the
runtime production would run was never what the tests ran on. `checks.yml` (all three jobs),
`package.json` `engines` and the lockfile now say 26 as well, and `.npmrc`'s `engine-strict`
makes a dependency that refuses 26 fail `npm ci` rather than install.

Node 25+ has a global `localStorage` (Web Storage) that, without `--localstorage-file`, is an
empty getter shadowing jsdom's, which failed 19 component tests on Node 26 with "Cannot read
properties of undefined (reading 'clear')". `vitest.config.ts` passes
`--no-experimental-webstorage`, which Node 22 also accepts, so jsdom's storage is used again.
Rollback, if production misbehaves on 26: Actions → VPS ops → `rollback`, then revert this.

## §438 — The content security policy reports what it would block, and scripts are narrowed to what the app loads

§435 added a `Content-Security-Policy-Report-Only` header but gave it nowhere to report, so the
only way to learn what it would block was to open the browser console on each page. Browsers now
post violations to `/api/csp-report` (`report-uri`, plus the Reporting API's `report-to csp` and a
`Reporting-Endpoints` header). The route stores nothing and reads no workspace data: each
violation becomes one log line, `docker logs foundry | grep csp-violation`, holding only the
directive, the blocked origin (or `inline` / `eval` / `data`) and the page's path, with any
segment of 20+ characters collapsed to `:id` so a share token never lands in a log. At most 20
violations are read from one post, and each address gets 30 posts a minute, counted in memory
(`src/lib/csp-report.ts`). It is in `PUBLIC_API_PATHS`, since browsers send reports with no
credentials, and has a verdict in the route guard test.

`script-src` is narrowed to what the app's code loads: itself, Next's inline bootstrap, and
Cloudflare Turnstile (`challenges.cloudflare.com`, for the public scanner and sign-up). `eval` is
gone; a report will show if anything still needs it. Pictures, frames, fonts, styles and
connections stay broad: clients' logos, embeds and brand fonts come from hosts the code can't
list, so those wait for the reports. **To enforce it:** after a week or two of normal use, read
the log, narrow each directive to the hosts it shows, then rename the header to
`Content-Security-Policy`.

## §439 — A task on the wiki Timeline's Gantt opens its card too

§433 gave the Plan's Timeline a card per task, but the wiki's Timeline page (and the Plan's
Phases view) draw a different chart, `GanttChart`, whose rail lists each phase's or release's
tasks as plain text. A client opening "S02: Simplification week 2" saw seven task names and could
do nothing with them.

Those names are now buttons when the task has a card: pointing at one shows the same card as
§433 (`TimelineCardPeek`): who's on it, status, sign-off, release and dates, due, estimate,
checklist, what it waits on, acceptance criteria, the start of the description. Clicking keeps
it open until Esc, a click elsewhere or a scroll. There is no "Open card" here: the Gantt has no
card dialog to open. Overdue is only flagged where the chart shows slippage, which the client's
copy doesn't.

The cards come with the timeline: `loadWikiTimeline` collects the ids of every task it lists and
`loadTimelineCards` (`src/server/wiki-board.ts`) returns the client's copy of each, the same copy
`loadBoardCard(…, forClient)` gives: a dev task as `titleOnlyCard`, so its description never
goes, whether or not the Board is on. Cut down for the page: no images or stage history, a
description over 1,000 characters shortened. A failure loses the cards, not the timeline: the
rows stay, as text. `WikiTimelineTask.id` is optional, so the linked clients' charts and older
payloads keep plain rows. Not yet on the public `/timeline/[token]` share or RoundUp's chart,
which build their tasks separately (`client-timeline.ts`).

## §440 — The public timeline share and RoundUp open a task's card too

The two other client-facing Gantts §439 left out now open a task's card the same way: the public
`/timeline/[token]` share and RoundUp's work timeline. `getPublicTimeline`
(`src/server/client-timeline.ts`) carries task ids and the client's copy of each listed task's
card from `loadTimelineCards`, as the wiki Timeline does, so the share now says who is on a task
(by short name), its status and its acceptance criteria. It still sends no emails and never a
dev task's notes; the file's header said "no assignees" and now says what does go. A failure to
load the cards serves the share without them. RoundUp reads the cards already on
`wiki.timeline`. The lookup the three charts share is `useTimelineTaskCard`
(`src/components/tasks/use-timeline-task-card.ts`).

## §441 — A permission-gated element no longer breaks hydration when the account loads first

CI's smoke job failed once on `/app/docs` at 390px with React error #418 (args: `HTML`), and passed
on the next run and on other PRs from the same base. `HTML`, not `text`, means an element was
missing or extra, not a different string, so it was not a clock or a locale: React reports a text
difference as `text`. The Docs library never renders a date on the server at all, because its
documents load in the browser.

`ProposalList` sits in its own `<Suspense>` (`docs/page.tsx`), and React hydrates a
server-rendered boundary in a later, low-priority pass than the shell around it. The shell's
`useAccount()` starts `/api/account` as soon as the shell hydrates. When that answer lands before
the boundary's turn, React Query gives the hydrating list the cached account, and
`usePermissions()` turns on New Document, Analytics and "Whole workspace". The server rendered
none of them, having no account. How fast `/api/account` answers decides it, hence one failure in
several runs.

`usePermissions` now answers as the server did while the component is hydrating: no account, and
`isPending` true. That is the house rule from `hydration-safe-storage.test.ts`: render the same
thing on both sides, adopt the browser's value after. `useHydrated()` (`src/hooks/use-hydrated.ts`,
on `useSyncExternalStore`) is false on the server and during hydration, then React re-renders the
component with `true`. Anything mounted later on the client gets `true` at once, so navigation
doesn't flicker. This covers every `usePermissions` caller on every page, not only Docs; the five
that read `isPending` already treat it as "not known yet". A component that reads `useAccount()`
directly inside a boundary can still hit this, so give it the same treatment.

`proposal-list-hydration.test.tsx` renders the list on the server with an empty cache and hydrates
it with the account already cached, which is the race lost every time. It failed with React's
"server rendered HTML didn't match the client" on the Analytics link before the change, and passes
after it, with New Document showing once hydrated.

## §442 — The iOS app opens a client's wiki on the web already signed in

The wiki sections the iOS app doesn't draw itself (Launchpad, Charts, Code Handover and so on) open
in a Safari view inside the app, which has its own cookies, so it asked for a sign-in. The app's
token works only on `/api`, and nothing turned it into a web session.

- `POST /api/me/web-session { path }` (`src/app/api/me/web-session/route.ts`) gives the app a link.
  Only the app's own token may ask: an API key or a browser session gets 403. `path` must be a
  client's wiki (`wikiPathForAppSession`, `src/lib/app-web-session.ts`), judged after it is
  resolved, so `/wiki/../app` is refused.
- `GET /api/auth/web-session?code=…` uses the code up, signs that browser in through the
  `app-web-session` provider in `src/auth.ts`, and goes to the page. The page is stored with the
  code (`WebSessionCode`), so the link has no redirect address in it.
- The code is 32 random bytes, stored as a SHA-256, lasts a minute, works once, and re-checks that
  the person is still an active member (`src/server/auth/web-session-code.ts`). A refused code
  still opens the page, which asks for a sign-in as before.
- The session ends after 8 hours whatever happens (`appSessionEndsAt`, checked in both jwt
  callbacks). Auth.js renews a session whenever it is read, so without that it would roll on.
- A link followed from another website never signs anyone in, and a browser already signed in
  keeps its session: otherwise a link could sign someone in to an account that isn't theirs.

⚠️ The session is a full one, not limited to the wiki: the wiki sends a team login into Portal,
which is the ordinary app. The path limit is about where a link can land, not what it can reach.
The app clears the Safari view's cookies when someone signs out of it.

New table, additive only. Spent codes are swept with the reset links (`privacy-retention`).

---

## §443 — The phone sends its own transcript, and gets a home screen's worth of the day

Foundry OS now transcribes on the phone, so a recording no longer has to wait for the server's
worker (still held for its capacity benchmark). Two additive routes under `/api/os/v1`, no schema
change.

- **`POST uploads/{id}/transcript`** (`submitPhoneTranscript`, `src/server/os/worker.ts`) takes the
  same body as the worker's route and shares its write and analysis (`storeTranscript`). It is a
  compare-and-set from QUEUED or FAILED, so the worker and the phone can't both win: a claimed or
  finished upload is a 409 and stays as it is. FAILED is allowed on purpose: the phone's copy
  rescues a recording the worker gave up on, and the old `summaryError` is cleared.
- **No words is a 422, not NO_TRANSCRIPT.** The phone's model is English only, so silence from it
  may just be another language. The worker decides.
- **`GET today`** (`src/server/os/today.ts`): the caller's own events, dated tasks
  (`listMyDueTasks`, the `getTaskAttention` scope) and open action items from their recordings.
  A calendar that is connected but couldn't be read says `unavailable`, never an empty day.
- `getCalendarEventsBetween` came out of `getTeamCalendarEvents`, which now calls it with the
  month grid. The team calendar is unchanged.
- Tests: `phone-transcript.test.ts`, `today.test.ts`.

## §444 — Social: a LinkedIn planner for each person, with images and carousels

`/app/social`, a card in HQ's header and in ⌘K. Everyone inside the business has their own planner;
Admins can open a colleague's and write for them. **Foundry never posts anything**: it hands over
the words and the images, and the person posts.

- **Write**: pick a topic, how many, and one image or a carousel. Each post is its own light call
  (`writePost`, `src/server/social-writer.ts`), so the first shows while the rest are being written
  and one failure doesn't lose the others. Needs `ai.generate`, and counts towards the AI budget
  under the new `SOCIAL` module.
- **What the writer may say** is only what is on the person's profile ("Voice and facts"), plus the
  business's own topics. It never reads My work, meetings or client facts, because a post is public.
  `cleanPost` (`src/lib/social/clean.ts`) then checks the reply: a price is always "from", dashes go,
  and an unknown picture or brand falls back to a safe one.
- **Drafts** stay in the browser (`src/lib/social/drafts.ts`, 30 at most) until "Save to planner".
- **Images are never stored.** A post keeps a few words per page (about 1KB), and the browser draws
  1200×1500 PNGs from them (`src/components/social/draw.ts`), in Gitwork's or a client's own brand
  colours, typeface and logo. Only photos someone uploads are kept (`SocialPhoto`, shrunk first).
- **One image or a carousel**: the switch keeps the first page and builds the rest from the post's
  own points (`carouselFrom`). LinkedIn takes a carousel as a PDF, so that is what "Carousel"
  downloads; the pages also come as separate PNGs.
- **Getting it out**: Copy post, Copy image, and Open in LinkedIn, which copies or downloads the
  image and opens LinkedIn with the post already typed in. On a phone it uses the share sheet.
  Safari only allows a copy inside the click, so the image is drawn before anyone asks for it.

⚠️ This repo is public. The built-in facts and photos are only what gitwork.co.uk already shows;
people's own facts and unposted drafts belong in the database.

⚠️ LinkedIn's `?shareActive=true&text=` address is not documented. It worked when checked on
23 December 2026. If it stops, the post is still on the clipboard.

New tables, additive only: `SocialPost`, `SocialProfile`, `SocialPhoto`, and `AiModule.SOCIAL`.

## §445 — Integrations: any tool, matched to the board, and an AI that reads links

The Integrations card had one button, "Connect Jira". It now says **Add**, names no tool, and
opens a picker. Everything behind it became one sync engine with an adapter per tool, so the next
tool is one file. The operator's guide is [`docs/integrations.md`](../integrations.md).

- **Tools**: Jira (sign-in), Linear, GitHub Issues, Trello, Asana and ClickUp (the client pastes a
  key on their own connect page), a **data feed** (any address returning JSON or CSV, a published
  Google Sheet included), and the **AI collector**. The list is `src/lib/integrations/providers.ts`;
  adapters are `src/server/integrations/adapters/`, and `ADAPTERS` is typed so a provider without
  one doesn't compile.
- **The engine** (`src/server/integrations/engine.ts`) replaced `jira/sync.ts`. It keeps §193's
  rules: the client's tool wins a clash, and a comment says what Foundry had.
- **Matching** (`src/lib/integrations/board-match.ts`): a new item whose title is exactly one
  card's is linked to it; two cards with that title, or only a close one, goes to **Review**;
  anything else becomes a card. Never matched: sub-tasks, archived cards, cards another
  integration holds. Linking never changes the card: the tool's values are the baseline, so only
  what changes there afterwards comes across.
- **Review** (`IntegrationReview`, `reviews.ts`): link, add or skip, ten a page. A skip is
  remembered. Each decision is its own transaction under the client's board lock, so two people
  can't both make the card.
- **The AI collector** reads up to five public links and pasted text and returns the pieces of work
  in them. **Everything it finds waits for a person**, an exact title match included. Every item
  must quote its source, and one whose quote isn't in the text is dropped and counted. A source is
  fenced and can't close its own fence; the model has no tools and follows no links. Light tier,
  behind the AI budget, cached by content. It runs only when asked, never on the schedule.
- **Dispatch and MCP**: seven Admin-only tools (`src/server/mcp/integration-tools.ts`), so "go
  through this page and bring back the work for Acme" becomes a Confirm card. None takes or returns
  a key.
- **Keys**: tried before they're kept, encrypted (`ENCRYPTION_KEY`), never in an address, an error,
  the card or the audit log. A feed goes through the public-address guard, and its header isn't
  sent on to another host by a redirect. A tool's own 401 is reported as 422, never 401, which our
  app reads as "you've been signed out".

⚠️ **Jira could not be connected in production from §193 until this.** The connect routes built
their redirects from `req.url`, which behind the proxy is the container's own address
(`https://0.0.0.0:3000/connect/…`), so the client was sent nowhere. Every address now comes from
`src/server/integrations/urls.ts`. **Never build a redirect a browser follows from `req.url`.**
Tests in `connections.test.ts` send the routes the container's address and check where they lead.

Not built here: writing back to any tool (Jira's came in §447). Each tool's adapter is tested against replies shaped like its API's, not a live account.

## §446 — Social: a post that names someone not in the facts is rewritten, then flagged

The writer's first live test (§444) named a real manufacturer that was in nobody's facts, although
the prompt forbade it, and the card said nothing. `strangersIn` (`src/lib/social/clean.ts`) now
compares every post, comment and image with what the writer was given and finds capitalised names
that aren't there. One found means one rewrite that lists the words to drop; one that survives puts
a note on the card. ⚠️ A name that opens a sentence can't be told from an ordinary word, so it isn't
caught: people still read a post before posting it.

## §466 — Pages check who's asking themselves, like the API does

`null` from `getEffectiveUserOrNull` means "a trusted key" in an API route, because the middleware has
checked one. A page has no such check, so there it only means nobody is signed in. The five pages that
load data on the server (`docs/[id]`, `docs/press/[id]`, the Pulse report, a client's wiki, `pulse/new`)
now use `pageUser()` (`src/server/auth/page-user.ts`) and load nothing without someone. Link previews
still get the title and image. The middleware drops incoming identity headers on every path, not just
`/api`. `page-identity.test.ts` covers both, and fails if a page under `/app` calls
`getEffectiveUserOrNull` or `workspaceIdForRequest` directly.

## §447 — Jira is two-way: a change made in Foundry is made in Jira

Editing a linked card's title, description, status, priority or due date in Foundry now changes the
issue in the client's Jira, on the next five-minute sync. The client still wins a clash. The guide
is [`docs/integrations.md`](../integrations.md).

- **Finding the edits.** No outbox and no hooks in the forty or so places that write a card: every
  one moves `Task.updatedAt`, and `IntegrationLink.localSeenAt` holds what it was when the link
  last looked (`touchedLinks`, `engine.ts`). ⚠️ A raw SQL `UPDATE "Task"` that doesn't set
  `updatedAt` would be missed. There are none.
- **Sending one.** Read the issue afresh, run the normal merge (so Jira wins on anything the client
  touched), send what's left, and store what Jira will now say as the base. Pushes run before the
  pull, for at most half the time budget.
- ⚠️ **Jira's search lags behind its issues.** Straight after an edit it can answer with the old
  values, which reads as the client undoing us. So the link keeps the issue's own `updated` from
  after the edit, and an older answer is ignored.
- **`holds`** (`src/lib/integrations/holds.ts`) is what is deliberately not sent, per field: what
  already differed when the two were linked, what Jira words differently (it has no "In review"),
  and what it refused, with the reason. A hold lasts until somebody edits that field.
- **Status is a transition**, one step at most (`jira-write.ts`). Two that fit equally, one asking
  for a field, or only "Won't do" for Done: refused, with the reason, never guessed.
- **Descriptions** go as ADF (`markdown-adf.ts`). If Jira's has something Foundry can't hold (a
  table, a picture, a mention), ours isn't sent: it would delete it.
- **What's refused** gets one note on the card, shows in the card's drawer and on the connection
  (`stuck`), and is tried again by Sync now. A timeout or 5xx is retried by the next run instead.
- **Add to Jira** in the task drawer (Admin+, `POST /api/tasks/[id]/integration`) is the only way a
  Foundry card becomes a Jira issue. Notes, assignees, subtasks and deletions never go.
- **`sendChanges`** on the connection: on for a new Jira connection, whose connect page says so; off
  for any that already existed. Switching it on starts from that moment.
- **For the next tool**: give its adapter a `writer` and set `writes: true` in `providers.ts`.

Tested end to end against a stateful stand-in for Jira's API (`jira-two-way.test.ts`), not a live
Jira.

## §463 — A failed write is sent once, not twice

The app's QueryClient (`src/components/providers/query-provider.tsx`) had `mutations: { retry: 1 }`,
so any write that failed was sent again a second later. A lost response looks the same as a
failure, so a create, send or payment that had worked could be done twice. One click on "Add to
Jira" made two POSTs: a 502, then a 409.

It came with the app's first commit (`5478513c`, March 2026), beside the same setting for reads, with
no reason given. It is now `retry: false`. Reads still retry once. `useAddCardToTool` (§447)
had switched it off for itself; it now relies on the default.

**Four hooks keep one retry**, each with its reason beside it: `useUpsertWikiPage`,
`useUpdateWorkspaceDefaults`, `useUpdateWorkspaceBranding` and `useUpdateOnboardingForm`. They store
whole values, so a repeat changes nothing, and their editors send a last save as you leave the
page, when there is nowhere left to show an error. Without the retry, one dropped request would
lose that edit silently.

Those four also have a `scope`, which makes React Query send them one at a time. Before, a retried
older save could land after a newer one and overwrite it.

Every other write now fails on the first failure, and its error shows about a second sooner.
Adding a retry to a hook means checking the route: no create, no email or Slack message, no
charge, no AI call.

Tests: `src/components/providers/__tests__/query-provider.test.tsx` runs them through the real
provider.

## §448 — Integrations: releases, timelines and epics come across, and any platform can be linked

The guide is [`docs/integrations.md`](../integrations.md).

- **Releases** (`src/server/integrations/releases.ts`, `src/lib/integrations/release.ts`). An
  adapter may list what its tool plans by: Jira fix versions, Linear projects, GitHub and GitLab
  milestones. Each is linked to a `ClientRelease` by an `IntegrationLink` with `entityType`
  `RELEASE`, compared field by field like a card, read before the items on every run. Made under
  the Changelog's own lock (§214), so two sources can't both make one.
- **A card's release is one more synced field**, held as the tool's id for it, or `foundry:<id>`
  when the tool has no such release. Moving a card between releases here changes `fixVersions` in
  Jira. ⚠️ When a release is deleted here its id is taken OUT of the base rather than compared: the
  difference would otherwise be sent, and take the version off the client's issues.
- ⚠️ **The client's version is never replaced on a guess.** If Jira now has the issue in a version
  that isn't a release here, ours isn't sent and the card says why. A release that was only ever
  kept here stays held when the client later makes a version with its name (`heldNow`); one
  somebody chose, or was told about, goes then (`later` on the hold).
- **An existing connection** goes over everything once when its first release is linked. A release
  somebody had already chosen on a card stays, and isn't sent.
- **Epics** become product cards, only when the card is made from the epic. ⚠️ Never on a card that
  was here: a product card's description is shown to the client (§124), and ours may be private.
- **An address for anything else** (`PUSH`, `POST /api/integration-push/[token]`,
  `src/server/integrations/push.ts`): Zapier, Make, n8n or a script sends an item and only the
  fields it sends are touched. The key is kept as a hash (`pushKeyHash`), shown once, and reads
  nothing. It goes through the same engine, so matching, review and the lock all apply.
- **GitLab, Notion, Airtable, monday.com.** The last three share `rowItem` with feeds: columns are
  read by name, then by kind. `every` in `providers.ts` spaces out the two that limit calls.
  ⚠️ Notion's API version is pinned to 2025-09-03: from 2026-12-01 a query returns only titles.
- **Where statuses go** (`src/lib/integrations/status-map.ts`, `namedStatuses` in `providers.ts`).
  Trello lists, Notion statuses and the like are only names, guessed from their words. The run's
  figures keep the names it has seen, the card says when one isn't recognised, and the team's
  answers live in `config.statusNames`. Saving reads everything again. ⚠️ A new answer isn't the
  client moving a card, so the engine doesn't let it win over one somebody has moved here.
- **Blank isn't unreadable.** A row with an empty release column is in no release; one whose column
  is a linked record or a relation says nothing, and the card's release is left alone.
- **Every adapter** now goes through one test of nonsense replies and a refused key. It found that
  an unexpected reply crashed Jira's project list; fixed.
- Schema: four enum values, `IntegrationConnection.pushKeyHash` and its index. Additive.

Not built: a version's name and dates back to Jira (it needs the `manage:jira-project` scope, so
every client would have to approve again), task start dates (a Foundry task has none), and a screen
for matching columns (they're found by name). Tested against stand-ins shaped like each API's documentation, not live
accounts.

## §449 — Recordings: your phone's voice notes on the web, and filing one under a client

Phone recordings had no page on the web, so nobody could find a transcript once it was sent.
`/app/recordings` (HQ's cards and ⌘K) lists your own: transcript, summary, decisions, action items
to tick off, and, when something is missing, why.

- **Only yours.** `asRecorder` refuses a guest and "view as"; every lookup is by your user and
  workspace, so a Super Admin gets a 404 for someone else's. The card shows for whoever may connect
  the phone (`mcp.connect`).
- **File under a client**, from the page or the phone (`GET /api/os/v1/clients`,
  `PUT /api/os/v1/uploads/{id}/client`). Only a client you can open. The dialog says who will then
  be able to read it. Portal's Meeting notes labels it "Voice note".
- **Fixed:** moving a meeting to another client kept `sharedWithClientAt`, so a note shared to one
  client's wiki appeared on the next client's. `reassignMeetingClient` now clears it on a move.
- **Rename and delete**, from the page or the phone (`deleteOsRecording`). Deleting takes the audio,
  transcript, notes and action items, and the client facts and search passages made from them
  (loose ids, so nothing cascades). The upload is locked first, and the audio goes before the rows:
  if the bucket won't delete it, the recording stays and says so. Moving it to another client clears those two as well. Board
  tasks made from it stay.
- **A failed summary can be tried again** from the page (needs `ai.generate`). Only the worker
  retried it before, and only while one is running.

No schema change. Tests: `src/server/os/__tests__/filing.test.ts`, `src/lib/__tests__/recordings.test.ts`.

## §464 — Foundry and the Wedge data hub: the console reads it, and Wedge's notes go to it nightly

Wedge has a data hub of its own that answers the routes the Golf Data console already calls.

- **Reading.** No new code: set `WEDGE_COURSE_API_URL` to the hub's address with `/foundry` on the
  end (the console adds `/api/v1/…`) and `WEDGE_COURSE_API_PASSWORD` to a hub key for reading.
  `WEDGE_COURSE_API_USER` is optional now, "foundry" when unset. The console's "not connected"
  copy pointed at Care's Analytics API connector, which is the Big Wedge app and never fed it.
- **Sending** (`wedge-hub-sync`, 05:37, `src/server/wedge-hub-sync.ts`). Wiki pages, Pages, meetings,
  releases, changelog and platforms as notes, and course requests as running totals (name, country,
  count). Off until `WEDGE_COURSE_API_URL` and `WEDGE_HUB_SEND_KEY` are both set. The send key is a
  second key: one reads, the other can only send.
- ⚠️ **The note ids are `foundry:<kind>:<database id>`** and a first copy is already there under them.
  Change the shape and the hub holds everything twice.
- ⚠️ **It is a list of what goes, not of what is held back.** Only rows filed to the Wedge client.
  Meetings: Google Meet only (§430), the summary, decisions and actions, whether or not the meeting
  is shared on the wiki; never the transcript, attendees or an email address. Pages: never
  `teamOnly` or archived. Platforms: name, purpose and link, with any sign-in stripped from the
  address. Documents, estimates, costs, invoices, staff and tasks are never read. Credentials and
  amounts of money are hidden with Dispatch's own redaction. Tests run a fake database that applies
  the real `where`, so a dropped filter fails as a leaked row.
- **A country that is an id** (an old intake bug) can't be turned into a name anywhere in Foundry, so
  those requests are left out and counted (`countryIsId`).
- **Everything is sent every night**: the hub ignores what hasn't changed, so nothing is stored here.
  It doesn't remove anything either: a note deleted or made team-only in Foundry stays on the hub
  until someone removes it there.
- **Failure is loud.** A refused batch answers 502 with the counts and raises an ops alert. A 401 or
  403 stops the run. Only counts, HTTP statuses and the hub's short error code are ever logged.

Not tried against the live hub. Sent twice to the hub's own code running locally: every kind was
taken, and the second run changed nothing.

## §450 — Client cards show people's account photos

A client card's row of faces read only the Staff record's picture (`Candidate.avatarUrl`), so a
developer whose photo is on their account showed as initials on the card and as a face on the
client's page. `computeClientDevTeams` (`src/server/client-metrics.ts`) now picks the photo the way
the page does: the account's, then the record's (`placementAvatarUrl`). Portal and the iOS app both
read it.

## §451 — Social: the next post up front, a guide for posting it, and a calendar

Dan: "make it easy to use". The planner (§444) had everything, but each post was a card among
twelve and what to do after pressing Open in LinkedIn was in nobody's head but ours.

- **Up next** (`next-up.tsx`): one post, big, at the top. Today's, else the last one missed, else
  the next one coming (`nextUp`, `src/lib/social/dates.ts`). It isn't repeated in the grid.
- **The guide** (`post-guide.tsx`) opens with LinkedIn and is there when you come back: paste the
  image (or add the PDF), press Post, copy the first comment, "I've posted it". ⚠️ LinkedIn and the
  clipboard must both be asked for inside the click, or the browser refuses, so the guide opens
  first and fills in what happened after (`Sent`). Foundry still never posts.
- **Needs you** has a `social` source: your own unposted posts for today and the fortnight before
  (`dueSocialPosts`). Never a colleague's, never while viewing as someone, never a guest.
- **Calendar**: drag a post to another day; a posting day with nothing on it offers to write one.
  Under `md` it is a list, and the day is changed inside the post.
- **Pictures are chosen by looking**: every one drawn with your headline and brand
  (`picture-grid.tsx`). Each scene has `sample` words; a picture you leave keeps its own words, so
  going back loses nothing. Headline colour is tapped word by word (`headline.ts`): the *stars* are
  still what is stored, but nobody sees them.
- **Change it by asking** (`POST /api/social/change`): stronger opening, shorter, punchier, warmer,
  your own words, or another picture idea. Only the half asked for comes back, and it goes through
  the same rewrite-once-then-flag as a new post (§446). The post itself vouches for the names in it.
- **Preview** shows roughly where LinkedIn cuts a post (`feed.ts`). LinkedIn doesn't publish the
  rule, and the page says it's a guide.
- **Bug found on the way**: two saves of one post could overlap, and a slow older one landing last
  put the old words back. Saves of a post now go one at a time (`in-turn.ts`).
- **The cursor jumped** (live since §444). A saved post is held in the query cache, which tells the
  page a moment late, so React put the old text back after each key and the cursor went to the end:
  a word typed mid-sentence landed at the bottom. ⚠️ Any text box bound to cached data needs
  `useTyped` (`src/hooks/use-typed.ts`). It also lets you type a space between headline words,
  which the headline's tidying used to swallow.
- **Nothing typed is lost.** Changes waiting to save, and drafts, live outside the page
  (`use-social.ts`, `draftStore`), so switching planner, saving while typing or a refetch keeps
  them. A failed save says so at the top of the page and is sent again when the connection is back.
  Anything that finishes later (an AI change, a photo, an Undo) is applied to the post as it is by
  then, and an AI change is dropped if you edited the post while it was being written.
- **Start from rough notes**: Write my own opens with the cursor in the box, and a short text gets
  "Turn notes into a post".

## §452 — Six more tools are two-way: Linear, GitHub, GitLab, Trello, Asana and ClickUp

Two-way sync was Jira's alone (§447). A client on Trello or Linear had their board copied in, and
anything done in Foundry stayed there. Now the same promise holds for all seven: title, description,
status, priority, due date and release go back, the client's tool wins, nothing is deleted there.

- **One writer, six tools** (`adapters/writer.ts`, `makeWriter`). It reads the item, leaves alone
  what can't be sent safely, makes the change, then reads what the tool now says. ⚠️ That last step
  matters: GitHub and GitLab answer 200 and silently drop a field the key's owner may not set.
- **Nothing is made up in a client's tool** (`write-back.ts`). A status goes to a list, section,
  status or label that's already there. "Cancelled" and "Won't do" are never picked for Done, and
  two that both fit are put to a person. A label is only touched if a status or priority is all it says.
- **A field with no home stays here quietly.** GitHub has no due date and Asana no priority, so the
  card keeps its own (a hold marked `own`), and a milestone's date doesn't write over it.
- **A key that can only read** is one message on the connection, not a note on every card. Changes
  wait, the reading carries on, and they go when it's reconnected.
- **One item isn't the key.** An item made private answers like a dead key, so before asking anyone
  to reconnect we check the connected project still opens (`readItem`). An item the account may not
  edit is held by itself once another has gone through; only when none does is it the key.
- **One bad field doesn't sink the rest**: a refused request with several fields is asked again one
  by one. Making an item is never asked twice, whatever the answer, so there's no second copy.
- **Refused rather than damaged**: a formatted Asana description, a description longer than we hold,
  and lines GitLab would run as commands (`/close`).
- **Existing connections don't change.** Send changes stays off until somebody turns it on, and most
  will need a key that can edit. New ones have it on, and the connect page says so.
- Schema: nothing.

Not built: Notion, Airtable and monday.com, whose columns are the client's own. Tested against
stateful stand-ins shaped like each API's documentation (`two-way-tools.ts`), not live accounts.
Three things their documentation doesn't settle, which reading back covers: whether an empty date
clears one in GitLab and in ClickUp, and the exact error Linear gives a read-only key.

## §453 — Notion, Airtable and monday.com are two-way too

The three left out of §452, because their columns are the client's own. Every tool with an API now
sends changes back: ten with Jira. Same promise, same tests.

- **A field goes back to the column it was read from** (`columnFor` in `feed-map.ts`, `table.ts`).
  It follows `rowItem`'s own order: a name we know with something in it, then the only column of
  that kind, then a blank one. ⚠️ Change one and you must change the other, or edits land in the
  wrong column.
- **What a table hasn't got stays here**: `lacks` on a writer can now depend on the item. A column
  we can read but not set (a formula, people) is refused by name.
- **No option is ever added.** Notion adds one for an unknown select name and Airtable does with
  `typecast`, so options are read first and `typecast` is never sent. monday.com gets no
  `create_labels_if_missing`.
- **Dates**: a range keeps its start, a time keeps its time of day (monday.com's is kept in UTC and
  shown in the client's zone, so the shift is worked out from both).
- ⚠️ **"The only column of its kind" is safe to read by, not to write by.** An independent read of
  this found a "Discipline" list that would have been set to Development when a card moved to Doing,
  and a "Start date" set to the due date. Now the options have to read like a workflow, and a date
  named for something else is neither read nor written.
- Column and option names are kept exactly, spaces included: a trimmed "High " made Notion a second
  High. Two monday.com columns with one name: the first is read and changed.
- monday.com's formatted long text only shows itself in API version 2027-01, so that one question
  is asked there; if it can't be answered the description isn't touched.
- **A Done tick box** is used when no status says done. On a monday.com board with no status column
  the group is the status, so the item moves group.
- "Working on it", monday.com's own default status, now reads as Doing. It was read as To do.
- Notion's text is joined as it is: a word half in bold used to come across with a space in it.
- Schema: nothing. Not tested on live accounts.

## §480 — Integrations: changes arrive in seconds, and are sent within a minute

A client moving a card used to wait up to five minutes to show on our board (30 on monday.com), and
an edit here waited as long to be sent.

- **The tool tells us** (`src/server/integrations/hooks.ts`, `hooks` on an adapter): Jira, Linear,
  Trello, Asana, ClickUp and monday.com. A call to `/api/integration-hook/<key>`
  only names items; what they say is read from the tool with the connection's own key. So a forged
  one could at worst have us look twice. Signatures are checked where there are any (Trello and
  monday.com sign nothing we can check with a pasted key, so there it's the 32-byte key alone).
- **Only what's waiting** (`runWaiting` in the engine): reads those items and sends cards changed
  here, and leaves the scheduled run's place, figures and errors alone. Whatever it misses, that run
  still finds. `integrations-now` calls it every minute; a notification calls it at once.
- `IntegrationNudge` holds what's waiting, so a call during a sync isn't lost and a burst is read
  once. A hundred or more, or a change that could touch any item (a renamed list), is one ordinary
  sync instead.
- ⚠️ **Asked only when Send changes is on.** The connect page tells everybody else that nothing in
  their tool is changed. Switching it off, disconnecting or removing cancels it.
- ⚠️ **Jira takes one address for the whole app**, so its calls all come to `/integration-hook/jira`,
  are held to Atlassian's signature, and find their connection by notification id AND site: the ids
  are only unique on one site.
- **monday.com and Airtable count calls** (200 a day, 1,000 a month on small plans), so theirs are
  gathered up for five minutes, and any tool that says "slow down" is left alone for 30 (`waitUntil`).
- An independent read found eight faults, all fixed: an epic move lost when a run stopped early, a
  notification left behind by disconnecting mid-renewal, a renamed Trello list read but not applied
  (it needs a full read), one failed renewal costing a week, and Jira's notification id outliving a
  change of site among them.
- `every` is counted from the new `lastPulledAt`. It was `updatedAt`, which a minute-by-minute run
  would have kept moving, so monday.com and Airtable would never have been read again.
- The card says a tool "tells us as things change" only once one has arrived, not on the strength of
  having asked.
- Schema: `lastPulledAt`, `waitUntil` and six `hook…` columns on `IntegrationConnection`, and `IntegrationNudge`.
  All additive.

- ⚠️ **Never GitHub or GitLab.** There it would be a webhook on the client's repo, and we don't touch
  repos (§470). Their changes still arrive on the five-minute check; edits here go out within a minute.

Not built: Notion (its notifications are set up by hand on its own site) and Airtable (each one
costs calls from a small monthly allowance). Not tested on live accounts.

## §481 — Integrations: say which column is which

Notion, Airtable, monday.com and data feeds have the client's own columns, read by name (§448). When
the name didn't match, the only fix was asking the client to rename theirs.

- **Match columns** on the row: status, Done tick box, priority, due date, release and description,
  each Automatic, a column, or not read. The columns are read from the tool as the dialog opens, and
  Automatic says which one it would be (`columnByName`, the same code that reads the row).
- The answers are column names on the connection's `config` (`src/lib/integrations/columns.ts`), and
  apply both ways. ⚠️ `rowItem` and `columnFor` both take them: miss one and an edit lands in the
  wrong column.
- A column given to one field is never guessed for another, and one that's been renamed or deleted
  is ignored, so the field goes back to being found by name.
- **Not read** means the field isn't on the item at all, so ours is left alone. Blank would clear it.
- Reconnecting a table that was disconnected keeps its answers, and the ones about statuses.
- An Airtable tick box that isn't ticked is left out of what it sends; it's now read as "not done".
- Schema: nothing.

## §482 — Client work: what's late, stuck or waiting, across every client

Each client's board answers "how is this client doing". Nothing answered it for all of them at once,
whichever tool each one plans in.

- **`/app/portal/client-work`**, from Portal's header and ⌘K. Every open task that needs a look, in
  one group: Client replied, Late, Waiting on client, Stuck (in progress five days or more), Due this
  week. The five figures are the filter, beside client, person and tool. Below it, a row a client.
- The groups and their wording are `src/lib/tasks/client-work.ts`. ⚠️ A task is in one group only, so
  the figures add up: a late task the client hasn't answered is Waiting, and says it's late too.
- **Whose**: active clients the caller can open (`listAccessibleClientIds`), subtasks left out. Guests
  never, and nobody without Portal (`assertClientWork`). A tool that needs reconnecting, or has items
  to review, shows only to Admins, who can do something about it.
- Counts cover every task; the list stops at 1,000 and says how many it left out.
- **Dispatch** has `client_work` and the MCP `list_client_work`, both on the same function and gate.
  Dispatch's is never offered in a client's channel.
- Portal's header keeps Client work, Summary board and Onboarding link as icons until `xl`: five
  labels didn't fit beside the sidebar on a tablet.
- Schema: nothing.

## §483 — Integrations: comments, both ways

What a client says on a card in their tool now shows in the card's notes, and one note at a time can
go back.

- **In** (`src/server/integrations/comments.ts`): eight tools, through `ProviderComments` on the
  adapter. Linked cards only, from the first run after connecting (`commentsFrom`), once each by the
  tool's id. Whoever's on the card is told. ⚠️ An adapter's `read` must leave out what the tool marks
  as private: Jira's role-limited and internal comments, GitLab's internal notes.
- **Out** (`comment-send.ts`): ⚠️ only from the drawer's tick box, one note at a time, never ticked
  for anyone. No sync sends one. Notes are the team's own working, and nothing in the words says which
  a client could read. Slack, Dispatch and MCP notes stay here.
- It opens with who wrote it and the business, as the key is often the client's own. The connection is
  held while it's sent, so a sync can't meet it there first and take it for theirs. Tried once; a
  failure is on the note, with Send again. One whose answer was lost is recognised by its exact words.
- Reading comments never fails a sync. A refusal is said once; a bad moment is come back for.
- Not Notion, Airtable, feeds, automations or the AI collector. Edits and deletions aren't synced.
- The drawer's notes are their own component, `src/components/tasks/task-notes.tsx`.
- Schema, all additive: `TaskComment.via`, `externalId`, `externalAuthor`, `sendState`, `sendError`,
  `sendAt`, an index, and `IntegrationConnection.commentsFrom`.

## §484 — Integrations: who's on it, both ways

Who's on a card now follows the client's tool, and the tool follows the card, for the seven tools
whose people can be listed: Jira, Linear, GitHub, GitLab, Trello, Asana, ClickUp. Runbook:
`docs/integrations.md` → People.

- **As a field.** `assignee` is one more field in the three-way compare, holding the tool's own ids of
  the *matched* people only (`src/lib/integrations/people.ts`, pure). Anybody else is invisible to the
  compare, so can't be moved by it. `peopleChange` is the one place that decides what to change
  there, and it refuses to replace a person of the client's.
- **Matches** live in the connection's `config.people`, one per member: `set` means a person said so.
  `settlePeople` (`src/server/integrations/people.ts`) looks again once a day and drops anyone who
  has left. When the matches change, `forgetPeople` takes `assignee` out of every link's agreed
  values, so a difference that was already there is held and not sent in bulk.
- **Matched by member, not by their person**: a Jira site can have hundreds of people, and only ours
  matter.
- ⚠️ **Prisma doesn't move `updatedAt` when only a many-to-many list changes**, and that's how the
  engine finds cards to send. Every place that changes `Task.assignees` on a card that exists now
  sets `updatedAt` too (tasks, the task clean-up, absence cover). Do the same in a new one, or the
  change won't be sent until something else on the card is touched. The tests' database behaves this
  way as well.
- GitLab is treated as having room for one: without a paid plan it silently keeps the first.
- Notion, Airtable and monday.com are left out: a people column there is the client's own, and needs
  matching as a column first.

## §465 — Recordings: hear them on the web, and say who's speaking

- **Audio** (`GET /api/recordings/[id]/audio`, `src/server/os/audio.ts`): the phone sends WAV pieces
  of about a minute; this serves them as one WAV and answers a `Range` by reading only the pieces it
  covers, so skipping about in an hour doesn't load the hour. Yours only (`ownOsMeetings`), like the
  rest of §449: filing a recording under a client shares its notes, not its sound. 410 once the
  30-day retention has taken the audio.
- **The player** (`audio-player.tsx`) sits under the title. Each turn's time in the transcript plays
  from there, and the turn being heard is picked out. `TranscriptView` takes `onPlay` for this;
  Scribe's meetings don't pass it and look as they did.
- **Names** (`src/lib/speakers.ts`, `src/server/os/speakers.ts`): each transcript line now keeps
  `voice` (SPEAKER_00) beside the name shown for it, so a name can be changed or cleared, and two
  voices can share one. Older lines have none and it is read back from "Speaker 1". No migration:
  it's inside `transcriptData`.
- ⚠️ Naming also rewrites the notes, but only where they say "Speaker 1". Once a voice has a name, a
  second change leaves the prose alone: "Sam" in a sentence may be another Sam. No AI is called.
- The phone can name them first and sends the names with its transcript (`names`), or PATCHes
  `speakers` on the upload or meeting afterwards. A summary being written meanwhile gets the names too.
- Naming doesn't touch client facts already taken from a filed recording.
- **For the phone's tasks and calendar screens**: `GET /api/os/v1/tasks` is the caller's own open tasks
  (200, soonest due first), `PATCH /api/os/v1/tasks/{id}` moves one of them through `moveTask` and
  says where it was, for Undo, and `GET /api/os/v1/calendar` is their calendar for a fortnight.
  Somebody else's task is a 404 even to an admin: the phone only lists your own.
- ⚠️ **A failed summary was never retried** though the page said it would be: only the transcription
  worker asked, and it isn't running. The minute job does it now (`retryOsAnalyses`), and picks up a
  recording left on "Writing summary" for 20 minutes, which a deploy part way through used to strand.

## §456 — The who's-off Slack post knows bank holidays, and leaves out people who have left

The post already skipped bank holidays itself (§430), but worked out when people were back from
weekends alone: leave to 24 December said "back Fri 25 Dec", leave to 31 December "back Fri 1 Jan
2027", and bank holidays counted as working days left. `formatAvailabilityDigest` now takes a
day-off test, and the server passes the same England and Wales calendar the post keeps. Approved
leave of someone archived since is left out too: archiving keeps the leave on file, and the post
went on naming them.

## §462 — Staff and Backstage, reviewed: actions that did more than asked, or failed quietly

A read through both products, fixing what was wrong rather than adding anything.

- **Cancel means cancel.** Pressing Cancel on the rejection note still rejected the leave or expense.
- **Deleting a hiring record** deleted a colleague's Foundry membership with none of the team rules.
  It now goes through `archiveMember` (never yourself, nobody at or above your role, never the last
  Super Admin, 30 days to undo). ⚠️ `StaffDocument` has no database link to `Candidate`, so a record
  with HR documents on file can't be deleted, from Staff or the pipeline: they would be stored with
  nobody able to see them.
- **HR documents**: a document sent back can be answered by the person (it stayed stuck), and the
  refused file is kept as an earlier version. HR adding a requested document themselves closes the
  request. HR's new file never overwrites one sent back, or an "Other" that may be something else.
- **Rates**: creating, moving, scoring or analysing a developer returned the rate the profile hides
  from people without `code.viewRates`. A test now reads every codeclear route for it.
- **An expense isn't filed twice** when only its receipt fails: trying again sends the receipt alone.
- **A placement ending later is a current client** in the picker and the People list, as it already
  was elsewhere. Left out, it couldn't be unticked, and saving opened a second one.
- Failed approvals, cancels and removals say why; lists that fail to load say so instead of "nothing
  here"; rejection notes show; approved leave asks before it's cancelled; people who have left drop
  out of HQ's staffing alerts; HR's "Coming up" shows the day, not only the month.

## §454 — What leaves for a client is only what they were given

A review of everything a client can receive: share pages, one-page links and Slack.

- **Documents.** The share page and the signing page handed the whole document to client components,
  so "view source" showed internal comments (a Scribe-drafted proposal keeps the meeting summary
  there), presenter notes, labels and sections switched off. `forPublicDocument`
  (`src/server/documents/public-view.ts`) is an allow-list for both; signing requests already sent
  are cut down as they're read. ⚠️ The cover reads a few fields from hidden sections: they're listed
  there, so a new read needs a line.
- **The wiki.** The client's copy carried sections that were switched off but filled in, and a link
  to one page carried every other page, the whole wiki's link and every page's link (behind the wiki
  sign-in). `scopeWikiForClient` (`src/lib/wiki-client-scope.ts`) empties what no page they have
  draws. ⚠️ A new section needs a line there as well as in `clientVisibleSections`.
- **Monday's plan.** My Day fills it with every client's work, and the same text went into every
  client's channel. Each client now gets only its own lines, plus any written without a client's name.
- **The standup dialog** ticked clients back on when My Day refreshed, and with nobody ticked a
  Monday plan still went to everyone. Both fixed.
- **Push to Slack and Broadcast** said "internal channel" but also post to the one shared with the
  client; they now say so. A cleared note is no longer replaced by the saved default. The Share
  timeline text says it shows people and acceptance criteria.

## §455 — Portal and onboarding, reviewed: details that were lost, or never saved

- **Bank details on an onboarding form.** The form fills the currency in itself, so going back to the
  bank step and pressing Next sent only that, and the server blanked everything already given. A save
  with no account field in it now changes the currency and nothing else. A row holding only a currency
  is no longer "on file", and never replaces a client's real details (`hasBankDetails`).
- **Defaults.** Country showed "United Kingdom" but saved nothing unless it was typed. A default the
  client can see is now their answer (`withFieldDefaults`); clearing it is an answer too.
- **Edit client** left emptied fields out, so a logo, phone number or channel could be changed but
  never removed. It also kept the old Slack channel's name beside the new channel.
- **Two clients with the same name**: one vanished from every list. Both show.
- **Onboarding forms** are looked up within the business (plus the shared ones).
- **Messages**: the same words sent to someone else within a minute were dropped as a double-submit.
  The recipients must match too.
- **Call notes**: a call fetched before Google had written the notes disappeared for good. It stays on
  offer for two days, and always in the picker. One filed under another client now says so.
- **Leads**: half-typed email domains were wiped on refetch, "Syncing…" never cleared, a follow-up
  due today read as overdue.
- The client timeline named private documents the list beside it leaves out.
- Edit and delete on platforms, designs and links can be reached on a phone, and deletes ask first.
  Failed saves and deletes across Portal say so.

## §457 — The client wiki, reviewed: forms that dropped typing, and edits that deleted notes

- **Launchpad's "Your details"** saved on every keystroke and locked every box while it did, so letters
  went missing and an email address was refused at its first letter. A typed answer now saves once, on
  leaving the box; saves go one at a time; a refused or failed one keeps the words and says so.
- **Editing a changelog version** deleted the notes of any platform without a tab in the form (one since
  switched off, "All platforms"), any entry with no notes, and any text under a heading the form has no
  box for. All are kept, and notes nobody touched go back exactly as they were.
- **A comparison table** closed as if saved when the save failed. It stays open with the changes, and an
  edit waiting to autosave is sent when you leave the page.
- **Pages**: going to another section mid-edit lost the writing. Coming back opens on it.
- **On the client's own link**, a request or page they'd just sent vanished from the list after a look at
  another section.
- **Requests**: when only the screenshot failed, the form said the request had, and trying again was
  refused with "Invalid wiki token". The request is kept, the screenshot problem is said, and a true
  duplicate title says that. The client's device and OS version are saved now; both were dropped.
- **Charts**: editing one erased notes written over the MCP, and a failure part way left it empty. It's one
  transaction now.
- A finished task no longer asks the client to unblock it. Course requests keep the day they were first
  sent. An unassigned document can only be added to a wiki in its own business. A link shared for one
  section can't write to the Launchpad. Failed saves in the wiki's settings, code and monitors say so.

## §458 — Tasks, reviewed: blocked work that never showed, and a day-early "overdue"

- **Blocked tasks never looked blocked.** The task list sent no blocked fields, so a card had no red
  stroke or badge and Dispatch counted nobody's work as blocked. The list now carries the first 200
  characters of the reason and its dates.
- **Subtask progress was always 0%** on cards: the done count was only worked out in the drawer.
- **Due today showed as overdue** on cards, the list and the Desk. One rule now: `isPastDue`
  (`src/lib/tasks/due.ts`), which compares days.
- **Descriptions were missing** from Slack project updates set to show them, from the CSV download, and
  from the MCP's `list_tasks` search. Asked for only where they're needed (`withDescriptions`).
- A task or release on an **archived project** couldn't be saved at all. The project is only checked when
  it changes.
- **"Published" was said when Slack had refused** the roll-up, the daily update or a broadcast. Each now
  says so, and a broadcast names the clients it didn't reach.
- **Bulk actions** covered tasks a filter had since hidden. Selection follows what's on screen.
- A link to a deleted task loaded for ever, and "Delivers" did nothing with a task already open. Comment
  notifications showed mention codes. Cards show a release's changelog number where a client uses those.

## §459 — HQ, My work, Money and the shared pickers, reviewed

- **Quick add** read any word starting like a month as one: "Send 3 marketing emails" became "Send
  emails" on 3 March. Only whole month names, their three letters and "sept" count.
- **⌘K** put "Add to my work" above the tasks and people it had found, so Enter made a to-do. The offers
  come last, and a to-do that couldn't be saved says so. Rows loading under a still pointer no longer
  move the selection.
- **"Make it a client task"** could put a second task on the board when only removing the to-do failed.
- **A see-through logo** came out on a black box (JPEG has no transparency). It's kept as PNG.
- **A pasted "+353…" number** was saved with +44 in front. A whole international number now picks its own
  country (`readPhoneInput`), and a bare +1 reads as the US, not Antigua.
- **Marking a notification read** moved it to the top, because Prisma moves `updatedAt` and the list
  sorts by it. Those two writes are raw SQL now, tested on a real database
  (`tests/isolation/notifications-read.test.ts`).
- **"All clear" when a load had failed**: Needs you, My tasks, Pulse, notifications, the Desk's meetings
  and the developer dashboard now say they couldn't load.
- **Analytics**: approved leave and bank holidays counted against someone's check-in rate, and today's
  end-of-day update was "missed" from the morning. AI cost bars printed 12000 for $1.20.
- **Money**: a paused client's deals and invoices had no name, and lists that stop at eight say how many
  more there are.
- Posting an incident update keeps the text when it fails. A new photo shows after an old one failed.

## §460 — Docs and Press, reviewed: edits that could be lost, and the wrong document restored

- **"Restore unsaved changes" could put one document inside another.** The editor keeps one crash snapshot
  per browser and offered it on whatever opened next. The host now passes `documentKey`, and the snapshot
  and version history are kept per document. Versions saved before this were filed under "Untitled"
  whichever document they came from, so they no longer show.
- **A failed save was never tried again**, though the editor thought it was saved. It's kept, retried every
  15 seconds and when the connection returns, and closing the tab warns. A refusal says why.
- **Up to 30 seconds of typing was lost by clicking a link inside Foundry.** Press saves three seconds after
  typing pauses, and when the page is left.
- **Sign** could send the stored file without the latest edits when the save had failed. It now says so.
- **File → New** is gone from Press: it did nothing.
- **DocuSeal**: declining on DocuSeal's page is recorded and the team told, and the "everyone's done" event
  no longer rewrites when each person signed.
- **A discount typed on a quote line ("-50") became a £50 charge**, because the minus was dropped.
- **Library**: a refused archive, delete, duplicate or restore says why (the bulk route answers 200 with a
  verdict per document). The Archived shelf offers Restore, and a restored document keeps the client's
  answer (`restoredStatus`). A copy keeps its client. Press and Decks are in the type filters.

## §461 — Dispatch, reviewed: questions it misread in Slack, and chats that stopped working

- **In Slack, tagged people, pasted links and "&" never reached Dispatch**: "what's @Howard working on?"
  arrived as "what's working on?". It gets the words as typed now. A DM with a picture was ignored; it's
  answered, and Dispatch knows there was a file it can't open.
- **An interrupted answer broke that chat for good.** A tool call with no result is refused by the AI on
  every later question. `repairHistory` takes such halves out on replay and leaves whole chats untouched,
  so their cache still matches.
- **"What am I working on?" left out subtasks**, so it could say "nothing". Lists that stop early, and
  Slack searches that didn't reach everything, say so.
- **Cards**: hour estimates are kept; one task failing says which, instead of "failed" over the ones made;
  five more actions carry "your client will see this"; a confirm that loses its connection can be retried
  (each runs once only). Confirming refreshes the page behind.
- **The panel**: a question that fails goes back in the box. Paused, archived and lead clients can be asked
  about. A failed load no longer reads as "not switched on" or "nothing yet".
- **Slack "Add comment"** closed as if it had worked when it hadn't. The person gets their words back by DM.
- **Dates in Excel files** in the library were read as numbers (46387). Files already there need Read again.

## §467 — Sign-in, billing, roles and MCP, reviewed

- **A document sent for signature could still be changed over MCP.** `replace_press_file`,
  `set_press_content` and the rest now refuse a locked document, as the editor does (`pressEditLock`).
- **Connecting Claude lands in the business the person was in.** The authorisation code carries the
  workspace it was approved in, where it used to connect to whichever business the person joined first.
- **Permissions taken off Admin or Staff came back.** A saved role matrix records the permissions that
  existed when it was saved (`_known`), so only ones added to Foundry since are filled in from the defaults.
- **Billing**: a late invoice payment no longer revives a cancelled subscription. A sign-up that fails
  halfway gives its link back, so the person can try again.
- **Someone removed from a business stays removed** when they sign in with Google again. A new person who
  joins that way is counted as a seat straight away.
- **Password accounts outside Gitwork can edit their own name.** Anyone can disconnect their own Claude,
  not only Admins.
- **Merging two accounts** moves the person's documents, signature requests, invites, broadcasts, messages,
  handovers, reminders and absences first, where deleting the old account took them with it. My work isn't
  moved: only its own routes may read it (§291).

## §468 — Pulse, monitors and scheduled work, reviewed

- **Two services that went down in the same moment silenced each other**, so nobody was told. Only the one
  announced earlier counts now (`shouldPostAlert`), so exactly one of them posts.
- **A failing monitor was checked every two minutes, not every minute**: the time is stored when the check
  ends, a second past the cron. Checks may run 30 seconds early (`CHECK_SLACK_MS`).
- **Re-scan and benchmark** dropped the platform and target markets, so the new score wasn't comparable with
  the old one. They, and "Set up monitor", say when they fail.
- **Weekly summary**: an issue is "fixed" only when its check passed. It used to be anything missing from
  this week's failures, including checks that were switched off or couldn't run.
- **Pulse alerts** name the problem instead of its key, and a first run calls nothing new.
- **Retention**: one business's broken Drive stopped the sweep for everyone, and the Dispatch chat and phone
  audio deletions with it. An archive is never marked deleted while its file can't be reached.
- **Who can do what**: monitors are for the team only; a monitor's client is checked; renaming, deleting,
  retrying and cancelling a scan need the same access as opening and starting one. Cancelling a scan that
  has just finished leaves its result.
- **Auto-fix** offers only what it can put in a pull request (`src/lib/pulse-fixable.ts`), instead of
  promising to fix every failing check. A repo scan usually has none.
- A scan that can't be found says so, where it read "Loading…" for ever. The Monitors page keeps showing the
  last answer when a refresh fails.

## §469 — Studio, Settings, Starters and Handbook, reviewed

- **Saving someone's access could wipe their clients.** When the list failed to load, Save wrote an empty one.
  It's now only written when it loaded and was changed.
- **Edited starters went back to the shipped text on every deploy**, and archived ones came back. A starter
  with a saved version is left alone (`src/server/starters-edited.ts`).
- **Studio said nothing when the browser was full**, and the design was gone on reload. It says so once
  (`useAutosave`). A failed export says so too.
- **Reopening Canvas restyled the design** for the client already picked, over the person's own colours. It
  only restyles when the client changes.
- **Opening a saved Screenshots or Icons design** replaced the one on screen for good; there's an Undo.
- **Screenshots**: a translated headline can be emptied and written again. **Canvas**: "Same size" copies the
  first layer picked, and clicking a template's name renames it instead of loading it.
- **Email settings**: the from name and reply-to can be cleared.
- **Starters and Handbook**: deleting, duplicating and saving say when they fail, a recipe asks before it's
  deleted, restoring a version shows its prompt, and Cancel on a Handbook article closes the editor.

## §470 — Pulse never writes to a repo, and green and amber words can be read

**Pulse reads repos, and that is all it does.** Dan: "We don't touch repos." Two things wrote to them:

- **Auto-fix** had an AI edit a client's files and open a pull request. The agent, its route, its
  button and its permission (`pulse.fixAgent`) are gone. A saved role that still lists the
  permission simply has it ignored.
- **A repo monitor's alert** opened a GitHub issue on the client's repo. An alert now goes only to
  the bell, email and the Slack channel chosen for Pulse alerts.

The login page and the "What Pulse checks" page no longer promise fixes. `GITHUB_TOKEN` needs read
access only. A test in `fail-closed-guards.test.ts` fails if Pulse or code health sends GitHub
anything but a read. Integrations is separate: a client's linked GitHub Issues board still syncs both
ways (§452), because someone chose to link it.

**`--success-text` and `--warning-text`.** The 500s are fill colours: as words on white they measured
3.3:1 and 3.2:1, below the 4.5:1 that small text needs. Green and amber words now use darker tokens
in light mode; dark mode, bars, dots and icons drawn as fills look the same. Printed documents keep
their two-colour rule.

**On a phone:** the Money page's Record a deal button, the Docs library's counts and the timeline's
Year button were cut off, and an overdue task's title on HQ was squeezed to nothing by the client's
name. All fit now. The initial on a leave bar is readable, and Studio's colour box has a name for
screen readers.

## §471 — Social is for the whole team: AI writing for everyone, and three questions to start

Dan: "everyone needs this... we just started with Steve and Harry". Everyone inside the business
already had a planner and the HQ card (§444), but only Admins and holders of `ai.generate` could use
the writer, and a new person landed on an empty page set up with the company's facts, not theirs.

- **The writer is open to everyone on the team.** ⚠️ It is the one place AI doesn't need
  `ai.generate`. Without that permission a person has 30 requests a day (`DAILY_LIMIT`,
  `withinDailyLimit` in `src/server/social-writer.ts`), and the business's AI budget still stops it.
  Guests are still refused, by `plannerOwner`.
- **Start here** (`start-here.tsx`): what you do (filled in from their Staff job title), what you're
  good at, and what to talk about, then their first three posts. It saves the same profile as "Voice
  and facts": their answers go above the business's own facts. Shown until a profile is saved or
  there is a post or draft; an Admin can do it for a colleague.
- **Colleagues don't sound alike.** They write from the same company facts, so the writer is told the
  opening lines colleagues have already **posted**, and each person starts from a different way in and
  picture. A colleague's post still being planned is never sent.
- The list of people says how many posts each has waiting, and **Studio has a Social planner button**
  (not in the demo, which has no planner).
- HQ's row of places shares its width between the cards someone has; with four, "Dashboard" was cut short.

## §473 — Social: posts that differ, no promises the facts don't make, and planners only Super Admins can open

Dan: "is this something you would be proud of putting in front of someone?" Five posts written live
for one planner said no: the same pitch, price and closing question five times, a picture promising
"4 weeks" for work that takes "4 to 6 weeks", "heard that a lot lately" on behalf of someone who
hadn't said so, and "This names Gitwork. Are they happy to be in a post?" on nearly all of them.

- **Posts written together are different posts.** They're written side by side and can't see each
  other, so each is now given its own shape (`SHAPES`: useful, a moment, an opinion, how it works, a
  myth), way in, picture and starting fact, moved on by how many posts and drafts came before. Most
  sell nothing: a price or an offer only where the shape or subject is about one.
- **`src/lib/social/claims.ts`** finds prices, percentages and counts the facts don't have, the short
  end of a range on its own, and stories put in someone's mouth. Like an unknown name (§446), it gets
  one rewrite, then a note on the post. ⚠️ It reads patterns, so it can miss a claim put another way.
- **Planners are private.** Only the owner and **Super Admins** can open one (`canOpenOthers`); it was
  any Admin. The page says so.
- A business that keeps itself as a client isn't asked for its own permission; the 80% picture no
  longer prints the number twice; a new batch shows in date order; a long post in Up next fades out.

## §472 — Profiles: a photo picker that doesn't freeze, skills for everyone, and one profile

Reported by the team: changing a profile photo froze the page, someone in QA could find nowhere to
add skills, and "View" opened a page that didn't look like the profile.

- **The freeze.** The photo dialog read the original file into the page as text and drew it twice,
  again on every slider move. `src/lib/photo-prepare.ts` now makes a small copy first, off the main
  thread. A 22MB, 48-megapixel photo shows a progress bar at once and a preview in under half a
  second. Drag to move it, zoom with the slider, wheel or a pinch; drop or paste a photo in. What's
  saved is the framed square, always under 100KB (`SAVED_BYTES`: quality first, then size). ⚠️ Never put a chosen file on the page as it is.
- **A Google photo is saved as its address.** It used to be saved as "nothing", so only the person
  themselves saw it. Your own stored photo sent back unchanged now means "keep it"; it used to wipe it.
- **Skills are for everyone** (`src/lib/profile-skills.ts`), in the profile editor's own Skills
  section, with ideas that suit the job. They're the same columns as a developer's stack, so a
  developer has one list. The Code module's stack filter reads developers only.
- **One profile.** `profile-sections.tsx` draws About, Experience, Skills and the rest for both the
  public page and the Profile tab inside Foundry, from one read (`pageOf`). The HR and work cards
  are on the Work details tab. Your own opens on Profile; someone else's opens on Work details.
- **Every part has an Edit, every gap an Add**, and each opens the editor at that part. On the public
  page they link to `/app/backstage?area=me&edit=<part>`; only the owner sees them.
- An experience entry with no title is asked for, not dropped. Choosing initials no longer leaves a
  broken picture on the public page. `/demo/staff/me` is your own profile in the demo.

## §481 — A client's notes card takes any call, and voice notes, not only Google Meet

A voice note filed under a client opened in a window made for Google Meet: a camera and "Call", its
words under a tab called "Gemini notes", and nowhere to hear it. Now:

- **The transcript** is a tab of its own, built from the recording's timed turns (`transcriptData`).
  `transcriptText` is only parsed for calls: a short note has fewer than the three turns
  `parseTranscript` needs, which is why it was taken for Google's notes.
- **The player** (`audio-player.tsx`) sits above the tabs and the transcript plays from any turn, but
  only for whoever recorded it: `filedRecordingSound` answers `mine: false` for everyone else, Super
  Admins included, and the page says so. Filing shares the words and notes, not the sound (§465).
- **What it is** comes from how it was recorded (`OsUpload.mode`, `recordedLabel`): a voice note, a
  recorded meeting, an interview. That is how a Zoom or Teams call gets here: the phone records it.
- The card's wording no longer assumes Meet. ⚠️ Notes that arrive **by themselves** still come from
  Google Meet only.

## §475 — Pulse says what to fix first, reads a site and its code in one scan, and stops accusing healthy ones

Pulse asked good questions and gave the answers badly: 60 rows of equal weight, in the checks' own
words, with the same problem listed three times and a fair number of them wrong.

- **Issues, not rows** (`src/lib/pulse-issues.ts`). Checks that are one problem seen from several
  places are one issue (`pulse-issue-groups.ts`), in three groups: Fix first, Fix next, Nice to
  have. The scan page, the shared report, the printed report, the Projects list, Dispatch and the
  MCP all count with it, so they can't disagree. Keys, scores and Settings switches are untouched.
- **Guidance** (`src/server/pulse-checks/guidance/`): for each check, what the problem is, why it
  matters and how to fix it, in plain words, with who does it and how long it takes. Not yet
  written for Payments and Email Deliverability (`NOT_WRITTEN_YET` in `guidance.test.ts`); those
  show the check's label. `nice-to-have.ts` lists checks that are never more than an improvement.
- **Copy prompt to fix**: every issue, and the whole list, as a prompt for Claude Code, Cursor or
  Lovable (`pulse-fix-prompt.ts`).
- **A site and its code in one scan** (`src/server/pulse-lite/combined-scan.ts`). New scan takes an
  address and a repository; `runScan` runs both and keeps the better answer for each check, so a
  question the page couldn't settle is settled by the code. The MCP's `pulse_scan` and
  `POST /api/agents/pulse-scan` take both too. The gate adds the source policy to the site's. A
  repository Pulse can't open is a gap in a site scan and a failed scan on its own, never 0/100.
  A score is only compared with scans of the same thing (`comparableScans`).
- **AI code review** (`src/server/pulse-review/`): on request, a model reads the code the checks
  can't judge (who may see whose data, money, tenancy), then a second pass tries to refute each
  finding, and a quote that isn't in the file is dropped. Kept on `agentData.review`, budget
  checked, never part of the score or the gate. A guest gets it for public repositories only.
- **Ask Dispatch** from a scan, through the `pulse_findings` tool.
- **App-shell sites** are read as a visitor sees them: the crawl and the page checks open them in
  the browser. The crawl no longer reports "homepage did not answer" because another check's slow
  probe had tripped the shared host breaker.
- **A sign-in page isn't asked for testimonials.** When the address opens on one, questions about a
  public site are left out and the coverage note says so (`opensOnSignIn`, `PUBLIC_SITE_QUESTIONS`).
- ⚠️ **"Couldn't look" was being shown as clean.** Code intelligence printed a green "None" for
  vulnerabilities and exposed secrets when GitHub hadn't answered. It reads the checks now
  (`pulse-code-facts.ts`) and says "Couldn't check".
- **Accuracy.** Around a hundred checks were corrected against 15 live sites and a set of open
  source repositories, and against Foundry itself. Each has a test for the healthy case that was
  accused and the bad case that must still be caught (`audit-2026-12-*.test.ts`). Some were
  missing real problems: Google Play's target level, unsupported Electron and React Native, and
  Flutter's logging check, which had it backwards.
- **Two new checks**: `framework_known_exploited_version` and `dependency_malicious_packages`.

⚠️ The AI review and write-up were tested with stand-ins, not a live provider: there was no key to
hand. Run one review on a repository you know before relying on it.

## §476 — Pulse: a handover for whoever picks the product up, a to-do list across projects, ready-made fixes, a speed lab, pictures of each problem, journeys and a deploy gate

§475 made the findings right and readable. This is the rest of the job: knowing what to work on,
fixing it, proving it, and learning a product somebody else built. None of it uses AI.

- **Handover** (`src/lib/pulse-map/`, `pulse-handover.tsx`, `?tab=handover`). Reads the repository's
  own files and lists what the product is, how to run it, what to open first, what to change with
  care, every page, API route, data model, service, setting (names only, never a value) and
  schedule, and what nobody has written down. Downloads as Markdown; the MCP gives the same text
  with `pulse_scan_result` and `handover: true`. The map is on `agentData.productMap`, served by its
  own route because the public report is made of the scan record. A guest gets it only for a
  repository known to be public. Every pattern in it is linear: a repository's files are a
  stranger's input.
- **To do** (`/app/pulse?view=work`, `src/lib/pulse-work.ts`): the serious open findings of every
  project, worst first then quickest, filtered by mine and nobody's. Same issues, order and wording
  as the Findings tab. Nice-to-haves stay on the scan.
- **Ready-made fixes** (`src/lib/pulse-fix-kit/`): the file, header or DNS record itself, written for
  the hosting that was detected. A value the scan did not see is `REPLACE_ME`, never a guess, and
  fixes that share a file are merged. The facts are collected during the scan
  (`agentData.fixFacts`) and never reach the public report. Nothing is written for a dismissed
  finding.
- **Check again** (`src/server/pulse-recheck.ts`): re-runs just what a finding needs, and says fixed,
  still there or couldn't tell. It never changes the scan's score.
- **Deploy gate** (`docs/pulse-ci.md`): `--new-only` fails a build for what it made worse, not for
  what was already there. The project page writes the workflow file.
- **Speed lab** (`src/server/pulse-speed/`, `pulse-agents/speed-lab.ts`): Pulse loads the page on an
  emulated phone and names the files that cost the time. Real-user data decides first, then
  PageSpeed, then this. It runs last and alone, and adds 25 to 50 seconds. Never on the free scan.
- **Where on the page** (`src/server/pulse-evidence/`): pictures at three widths with each problem
  outlined, on the finding, the new **Pages** tab and the shared report. `PulseScanImage`, kept for
  the newest five scans of a site and never past 180 days, about 0.1 to 1 MB a scan. Four new checks
  came with it: sideways scroll, cut-off text, covered controls and broken images.
- **Journeys** (`src/server/pulse-journeys/`): scripted steps (sign in, add to basket) walked in a real
  browser on demand, hourly or daily, saying which step broke. PASSED, FAILED or COULD_NOT_RUN: a bot
  check is never reported as the product failing. A step that would send a form is refused unless it
  is ticked, a saved secret is typed only into the site or its sign-in page and is scrubbed from
  everything kept, and the SSRF guard covers every request. Needs `ENCRYPTION_KEY` for secrets.
  `PulseJourney` and `PulseJourneyRun`; the `pulse-journeys` cron runs every ten minutes.
- **Exports**: findings as SARIF and CSV, and the libraries as a CycloneDX bill of materials.
- **Supabase**: row-level security is worked out table by table from the migrations, so "couldn't
  tell" became an answer where the code settles it.
- **A scan that could not open its subject is not a score.** 0 is no longer compared with, so a
  project stopped reading "up 97" after one failed scan.
- **The Handbook has "Using Pulse"**, and its articles now say which seed version last changed them
  (`since`), so adding one no longer overwrites everyone's edits to the other thirty.

⚠️ Not proven in production yet: the map from a full checkout (it needs a GitHub token; the readers
were run over five real repositories on disk), journey alerts by email and Slack, and saving a
journey secret through the screen.

## §477 — Pulse: what the other tools had that it did not

Dan asked for every tool like Pulse to be looked at and beaten. The main ones in each area were
read (secret scanners, code security, dependency tools, developer portals, handover tools, site
speed, uptime, privacy and SEO checkers), and what was missing was built here, in Foundry's own
code. None of it uses AI, and nothing was copied.

**Reading the code**
- **Every text file is read for keys** (`code-health/every-file.ts`), not the 18 likeliest, and so are
  the one-line dangerous-code rules. A clean sample no longer passes: with no checkout the answer is
  "couldn't check" and says how much was read. A key's value never leaves the reader.
- **Vulnerable libraries say what to do**: live product or developers only, which library brings each
  one in, whether the code imports it, how likely an attack is (FIRST's EPSS), and "Upgrade X to Y,
  clears N warnings". A developer-only problem is a warning, no longer a failure.
- **`runtime_end_of_life`**, **`dependency_undeclared_imports`** (a FAIL only when the name does not
  exist on npm, so anybody could register it), **`dependency_deprecated_packages`**,
  **`dependency_registry_sources`**.
- **Who can call each address** (`src/server/pulse-map/route-guards.ts`): the Handover's API list says
  what Pulse saw in front of every route, server action, tRPC procedure and edge function, with
  unguarded writes first. **`route_auth_outliers`** warns only when the project has a clear habit
  (eight guarded writes, 80%) and a few routes break it. "No check seen" means read this line.
- **Supabase**: functions anyone with the public key can call, and buckets anyone can list.
- **`save_errors_swallowed`** (a save, payment or email inside an empty `catch`),
  **`code_hidden_characters`** and **`agent_config_safe`** (instructions a person can't see, and AI
  coding tools set up to run a download), **`docs_match_code`**.

**The Handover**
- Diagrams of how it fits together and how the data joins up, which tables look like they hold
  personal data (by field name), and how many commits there have been since the scan.
- **Only a person can confirm** (`src/lib/pulse-signoff.ts`, `PulseSignOff`): eight things no scan
  can see, such as whether a backup has been restored. Each keeps who said it and when, is asked
  again when it is old, and never touches the score.
- **An accepted risk can come back on a date** (`PulseFindingState.reviewAt`).

**The live site**
- **What the browser itself complains about**: script errors, the site's own files that fail to load,
  and the rest of the console. A FAIL needs two sightings, and never comes from a file that refused
  Pulse.
- **Encryption**: TLS 1.0/1.1 still accepted, and a certificate chain with a piece missing (fine in a
  browser, refused by some phones, apps and webhooks). Pulse proves the missing piece and reads the
  site with verification still on. It checks first that this machine can offer the old versions, so
  "refused" is never our own refusal.
- **`spf_record` counts lookups the way a mail server does**, through every include. Over ten, the
  whole record is ignored. **`domain_registration_expiry`** asks the registry.
  ⚠️ `rdap.org` answers 403 to a request that does not say who is asking, and the uptime monitors'
  own domain-expiry lookup made exactly that call. Both now share `src/server/domain-registration.ts`.
- **Links to other sites** that are gone (404 or 410 twice, or a domain that no longer exists).
- **Typed details sent before Submit** (`form_data_shared_before_submit`,
  `pulse-agents/typed-data-agent.ts`). Pulse loads a form page, **cuts the browser off from the
  internet for good** (`cut-off-gateway.ts`), and only then types made-up details and watches who
  they would have gone to, in plain text or hashed. It never presses Enter and never clicks. Internal
  scans only, never the free one.
- **Cookies as a table to paste into the policy** (Technical tab, Markdown or HTML): name, who sets it,
  what for, how long, and whether it arrived before a choice. Names only, never a value.
- **"What if this company's script were gone?"** on the speed card: loads the page without it, and
  with it hanging, and says what changes.

**Safety and truth**
- ⚠️ A repository is a stranger's input. A file of 400 KB of blank lines held the map for over a
  minute; long runs are cut short before any pattern reads them (`src/lib/pulse-map/squash.ts`).
  The search for `"use client"` had the same fault on a run of slashes; one safe pattern (`USE_CLIENT`)
  now serves both places that ask.
- A key on a minified line is judged by the text beside it. The word "sample" anywhere in the bundle
  used to excuse a live key.

## §478 — Six rules settled: leave, wiki documents, the who's-off post, Press on client pages, Withdraw, and client days

Questions the reviews (§454–§470) left for Dan, answered 24 Dec 2026.

- **Leave that has started can be cancelled** by the person whose it is, as before. The question now
  says the days already taken come back too.
- **Putting a Foundry document on a client's wiki needs "Share documents publicly"**, whether or not
  it's shared already: the client can read it there. The from-doc route, `add_document_to_wiki` and
  `add_resource` all ask, the route also checks the document is one you can open, and the buttons are
  hidden without it. Adding a link or uploading a file is unchanged.
- **The who's-off Slack post never says what kind of leave it is**, for anyone. ⚠️ Naming only
  holidays would give sick and unpaid leave away, so the type isn't passed to the formatter at all.
- **Press documents are listed on the client's page**, cut to what you can open in Docs, and open in
  the Press editor. They never create a client, and a sent or signed one isn't "Commercial sign-off".
- **Press → Sign has a Withdraw button** while a request is out. The links stop working, the request
  is cancelled in DocuSeal as well (best effort, `archiveDocuSealSubmission`), and the document can be
  edited again without reloading. Refused once everyone has signed. Sending again cancels the old one
  in DocuSeal too.
- **A one-client "Push to Slack" doesn't add to that client's days**: only the daily update does.
  It already worked this way; a test holds it.

## §485 — Everyone on a client's team can play the recordings filed there

Filing a recording shared its words and notes but not its sound (§465, §481). It now shares all three:
whoever can open the client in Portal gets the player. That is everyone on staff unless their
"see all clients" permission is off, the same people who could already read the transcript.

- One rule, `canPlay` in `src/server/recordings.ts`, answers both the client's page and
  `GET /api/recordings/[id]/audio`: whoever made it, or anyone who passes `assertClientAccess` for the
  client it is filed under. Never a guest, and never while viewing as someone. Everyone else gets a 404.
- An unfiled recording is still only its maker's, Super Admins included. Taking one back off a client
  takes the sound back too, because the rule reads where it is filed now.
- Renaming, naming speakers, refiling and deleting are still only for whoever made it.
- The client never hears it: a wiki share is the summary, not the recording.
- ⚠️ It applies to recordings filed before this too.

## §486 — The dashboard, reviewed: failures drawn as "all clear", Slack posts that didn't ask, and dead cards taken out

A pass over HQ for fixes, not features.

**Said something that wasn't true**
- A failed request came out as an answer: 0 documents, "No clients yet", "Calendar not connected",
  "Nothing waiting on you", "No developers… run the team seed", or a grey block for good. Every tile,
  figure and card now says it couldn't load and offers another go (`LoadFailed`, `tile-parts.tsx`).
- The Desk said "posted ✓" for a standup Slack had refused. It shares My Day's wording now
  (`standupPushMessage`). The roll-up ticked its own failures green, and put the reason for a failed
  push behind the open dialog.
- Mail's "N NEW" counted newsletters it had folded away; last night's mail showed a time with no date;
  Calendar grouped by the calendar's day, not the reader's. Clients' "ACTIVE" counted all of them.

**Did something without asking**
- The Desk's Push AM and Push PM went to every client channel on one click. They open My Day's preview
  (`push-confirm-modal.tsx`, moved out of `my-day.tsx`). The per-task button asks as well.
- **The preview reads what the post reads.** The post carries subtasks and My Day's lists don't, so a
  client the preview never showed could get an update, and someone whose only work was subtasks was
  told there was nothing to send. `MyDayDTO.posting` is the post's own read. A channel that refuses
  is named with its client.
- A business without Docs or Backstage isn't told those "couldn't load": it was refused, for good.

**Didn't work**
- An expenses reviewer never saw a claim on the Desk: it checked the leave permission for both. An
  Admin holding neither was shown a section the server refuses. ⚠️ Admins don't get
  `backstage.approve` or `backstage.expenses` by role; `can()` in `dashboard-config.ts` says they do,
  so don't use it for those two.
- On a phone an in-progress task had no title: its ID, client, date and button took the row.
- Lists in tiles jumped to the top on every refresh or resize (`measure` in `app-overview.tsx`).
- "Show 0 more in progress"; two "more" links under Upcoming; the Agentic card numbered 02 after tile
  06; My Day's 01 to 03 whatever sat above it. `+ Task` was hover-only, so touch never had it.
- The onboarding email said Gitwork whoever sent it, and Docs left declined documents out of its split.

**Taken out**
- Seven cards nothing imported (approvals, CodeClear, meeting summary, overdue tasks, Proof, sign-off,
  tasks), the tile `size` prop and the layouts it could never reach, the Standups figure that was
  always off, and the client helpers only those used. Their API routes stay.
- "N need a look" and its dots on Clients, as §396 did in Portal.

## §487 — Staff and Hiring, reviewed: anyone could open a developer's details from /apply, and "current" meant five different things

A pass over People, profiles, HR, Developers, Pipeline and DevSignal. No schema change. The four
gaps it found are closed at the end.

**DevSignal, what a candidate can reach**

- **`/apply` handed over an existing developer's record.** Typing somebody's GitHub username (they are
  public) returned a private link to *their* record: name, email, location and links, and the right to
  edit them. Applying now only ever starts a new record (`DevSignalError`, 409); a reviewer can still
  assess someone already on file. A link to someone on the team or on the roster neither shows nor
  changes their details, and skips those two steps (`detailsLocked`).
- ⚠️ **`DEVSIGNAL_ACCESS_PASSWORD` must be set in production or `/apply` stays shut.** The fallback
  was a word in this public repo. `accessPassword()` is null on production without it.
- **A candidate who paused was locked out.** "Submitted" was read from `status`, which moves on after
  the first step. It is now every step handed in, or a person's decision. The completion funnel had
  the same fault. Going back to a step already sent says so, rather than refusing the form.
- **A recording that couldn't be transcribed was filed with nothing in it**, and the step then closed.
  It is refused so they can try again, and the recorder is hidden when no speech service is set up.
- **"Run automated stages" ran without consent.** It is refused until they've agreed to the notice.
- **Reviewers can read what was submitted**: code, answers and the reason for each score are on the
  assessment. The interview card opens on what was saved, not 70 across the board.
- The paste flag could not fire, because a paste's own change counted as typing. Unscored stages were
  read as a score of nought by the calibration. Two people without a GitHub username were "duplicates".

**Who is on a client, and who has left**

- **One rule for a current placement**: `isCurrentPlacement` / `currentPlacementWhere`
  (`src/lib/staff.ts`). An end date counts until that day is over. People, the profile, Developers,
  Portal's picker and HR each had their own version.
- **Changing someone's clients goes through `setCurrentClients`** (`codeclear-placements.ts`): the
  ones left alone keep their dates and repo scope, and the repo scope is dropped when a schedule row
  moves to another client. A placement can't end before it starts, or point at another business's client.
- **One rule for leavers** (`activeDeveloperWhere` / `archivedDeveloperWhere`): a record linked to a
  login follows that login, whatever email is typed on it. HR's reminders and supplier counts use it too.
- **Two developers went back to Off Bench every time the server started.** Bootstrap reset them; gone.

**Staff**

- Saving the employment card for someone whose supplier has been archived no longer fails, or drops
  the supplier. HR's Monday digest counts only the documents of the people it looks after.
- "Same person as…" carries the public profile across, so a link already shared still opens.
- An hourly rate is only sent when it was changed, and can be cleared.
- Roles are called what the business calls them on the profile too. Failed loads and failed saves say
  so instead of showing an empty list, and controls the server would refuse aren't shown.
- After any change `refreshStaff` (`src/hooks/staff-refresh.ts`) refreshes every screen showing that
  person. ⚠️ Never a bare `["staff"]` invalidation: it re-reads the open personal details, which the
  access log records as a second look.

**Removed**: `POST /api/codeclear/admin/sync-dev-groups` (nothing called it), the calibre breakdown,
the old GitHub-run client helpers, DevSignal's own notice component, and `window.confirm`.

**Then the four things the review first left alone**

- **An assessment can finish.** Two stages could never be answered, so every one stayed in human
  review. `profile_connections` now has a runner (GitHub, plus a LinkedIn or portfolio link; it calls
  nobody and keeps yes or no). Identity is confirmed by a reviewer, who says how they checked
  (`recordIdentity`, the stage's `humanOverride` columns). ⚠️ There is still no paid identity check:
  the candidate's step used to run a mock one and call it verification, and now says a person will do
  it. Promotion is still only ever a person's decision.
- **An erasure request can be carried out** (`eraseForRequest`, Admins, from the assessment). Someone
  held only for vetting goes completely. Someone on Staff, in Developers, or with a placement or HR
  document keeps that record and loses everything DevSignal has. One audit line is kept, naming
  nobody. ⚠️ Asking still deletes nothing by itself, and database backups keep a copy until they expire.
- **Promoting puts them on Staff**, as a developer (`PROMOTED_TO_STAFF`). It only published them, so
  People, HR, Backstage and search went on leaving them out. `moveEarlierPromotionsToStaff` moves the
  ones already promoted at start-up. They still can't sign in until they're invited.
- **An end date set ahead no longer cuts a developer off early.** Client access, the wiki team and its
  photos, @mentions, dev counts, cost, Analytics, the CV and MCP all read an end date as "gone" the
  moment it was typed. They use the one rule now. Pausing, archiving or deleting a client ends those
  placements too, where it used to miss them.
- **A paused, archived or deleted client gives nobody access**, whatever its placements' end dates say:
  `placementClientIds` asks the client as well. Pausing one used to leave placements that already had
  an end date, and those count again under the rule above. The task pickers use the same rule, so
  someone is still offered on their last day.

## §488 — The Handbook: every article rewritten with checked figures, nine new ones, and the page fixed

Dan asked for a review with fixes rather than features, then for the articles to be brought up to
date and filled out. All 31 are rewritten, nine are new (testing, UI copy, accessibility, web
performance, webhooks, data protection, dependencies, monitoring and backups, AI coding tools), and
Using Pulse (§476) is unchanged.

**The articles.** Figures come from a source named at the foot of the article, checked in December
2026, and what they say about Foundry was checked against the code. Wrong before: advice to run
`db push --accept-data-loss` on production during an incident, commands and CSS tokens that no longer
exist, and route examples that forgot `workspaceId`.

**Who reads it.** Dan chose everyone inside the business. Staff and developers read what's published;
drafts, archived articles and every change stay with Admins, and guests are refused. The rule is
`canReadHandbook` / `canManageHandbook`, and the API leaves drafts out of the list, the section
counts and the article itself (404).

**A new version no longer overwrites edits.** `handbook-shipped.json` holds a fingerprint of every
article each seed version shipped. An article that still matches one is refreshed; an edited one keeps
its text, and a deleted one stays deleted. This replaces the `since` field added with Using Pulse, and
the inline copies in `handbook-catalog.ts` that nothing read. After editing a built-in article, bump
`HANDBOOK_SEED_VERSION` and run `npm run handbook:shipped`; a test fails if you forget.
⚠️ Fingerprints start at version 4, so an article somebody edited before this keeps its old text,
the incident advice above included. Check those by hand.

**Fixed.**

- A line starting `:::` that wasn't a known block, or a code fence such as ` ```c++ `, froze the tab,
  in the editor as well.
- Links between articles went to the library. They open the article, in the same tab, by its slug.
- Opening an article marked it "Updated today", and pinning one made you its author.
- An author's search words were expanded on every save, until the article was refused as too long.
- Failed loads and saves say so. Section counts follow the search. Leaving with unsaved changes asks.
- Delete is on the article page, behind a confirmation, and off the cards.
- `.nvmrc` and `.node-version` said Node 22 while the install needs 26, and the README's setup steps
  missed `.env` and the `vector` extension.
- ⚠️ `handbook-shipped.json` also holds the text an article **first** went out with (`4-first`,
  `5-first`). SQL, Bash and Using Pulse were changed after their version shipped without a bump, so
  live never got those edits; without the first text they'd have been taken for edited and kept.
- The leaked-secret steps say which secrets a deploy doesn't change, so a leaked one isn't left working.

## §489 — The who's-off post reads bookings either side of a bank holiday as one break

On 24 December it said Dan was on their "last day, back Tue 29 Dec". They were back on 4 January: the
24th and the 29th to the 31st were two bookings, with only Christmas between them, and each was read
alone. `joinBreaks` (`src/lib/availability-digest-format.ts`) now joins one person's bookings when no
working day falls between them, so the server fetches later leave as well and the formatter lists only
who is off in the day or week the post is about. A half day at the join is time in work, so it keeps
them apart. The people count goes by person, not by name.

## §490 — Dispatch's library reads scans and pictures on an OpenAI or Gemini key, not only Anthropic's

§397 moved Dispatch and the phone onto any of the three providers, but the library still needed an
Anthropic key to read a scanned PDF or a picture, and marked the file "needs a look" without one.

- `src/server/dispatch/library-read.ts` picks the provider the way Dispatch does
  (`chooseAssistantProvider`: Anthropic first, then the provider chosen in Settings → Integrations,
  then OpenAI, then Gemini) and reads on that provider's cheap model (`ASSISTANT_MODELS[p].everyday`).
- **Anthropic and OpenAI** go through the shared `assistantModel(...).step`. A PDF is a `document`
  block, which the OpenAI translation now sends as Chat Completions' `file` part (OpenAI takes PDFs
  that way). Anthropic's call is the one it made before, through the beta endpoint.
- **Gemini** goes through its own `generateContent` API with the file inline, because its
  OpenAI-compatible endpoint isn't documented to take a PDF. Its thinking tokens are billed as
  output, so they're counted in the usage, and they get 4,000 tokens of room above the 16,000 cap.
- Each try is given three minutes (`timeoutMs` on the shared call), as before, so a stuck one can't
  leave a file "reading" for half an hour.
- A refusal is now its own reason ("The AI declined to read it"), not "No text was found".
- The budget's hard stop and the usage record are unchanged; the record names the provider used.
- The "needs a key" reason, the Library page's note and the demo say any of the three keys will do.
- ⚠️ Not yet tried against the real OpenAI or Gemini services: no key was to hand. Read one scanned
  PDF on each before telling a business it works.

## §491 — The Foundry apps can record: uploads on the ordinary sign-in, and questions about a recording

The note taker is moving into the main iPhone and Android apps (Dan, 24 Dec 2026). Reading,
renaming, filing, playing and deleting a recording already worked there, because `/api/recordings`
takes the apps' own sign-in. Sending one didn't: `/api/os/v1` only accepts a Foundry OS token.

- **`/api/recordings/uploads`** (create or resume, segments, `complete`, `transcript`, delete) runs the
  same functions in `src/server/os/` as the phone's routes, behind `requireAuthedUser` and
  `asRecorder`: no guest, no "view as", and only ever the caller's own. `complete` answers with the
  recording's id. `/api/os/v1` and Foundry OS are unchanged.
- **`POST /api/recordings/{id}/ask`** (`src/server/recordings-ask.ts`) answers a question about one of
  your own recordings: one light-tier call over that transcript and its summary, with no tools, and
  nothing kept. It needs Dispatch, and stops at the AI budget.

## §492 — Recordings: a silent one says so, and bookmarks reach Foundry

- **Nothing heard.** The phone's empty transcript was refused (422), so the recording said "No
  transcript yet" for ever. `submitPhoneTranscript` now marks it `NO_TRANSCRIPT` and answers 200. ⚠️ The
  upload stays `QUEUED` on purpose: the phone's model may only have failed to follow the language, and
  the transcription worker's transcript still replaces it.
- **Bookmarks.** `OsUpload.bookmarks` (milliseconds from the start), set through
  `PATCH /api/recordings/{id}` and shown on the Recordings page as a card: the time, what was being
  said, and play from there. They're the recorder's, so a client's page doesn't show them.
- A silent recording filed under a client stays on that client's page. Google Meet calls with no notes
  are still hidden there.

## §493 — Pulse's browser tests pass every time on a Mac, and a very busy page no longer stops the typing check

- **The typing check** (`typed-data-agent.ts`) writes down 600 requests and refuses the rest. It refused
  them with the default reason, so a page that then tried to leave was replaced by Chromium's error page,
  the form went with it, and Pulse said it could not type. Every refusal now uses `STAY` ("aborted"),
  which leaves the page where it is. Nothing got out either way: the connection is cut before typing.
- **Chrome sometimes didn't start on a Mac.** Chrome there runs from a temporary copy of itself, and with
  several starting and stopping at once one could lose its copy half way (1 start in 163, measured).
  `launchHeadlessBrowser` turns the copy off on a Mac only (`platformArgs`). Production is unchanged.
- **Browser tests** use `describeInChrome` (`pulse-agents/__tests__/chrome.ts`) and
  `launchHeadlessBrowser`, never their own path or launch; a test checks. Before, two files found the
  Mac's Chrome but didn't say so, and three were skipped unless a variable was set.
- The page that tries to send itself now takes each way of leaving in turn. Its count restarted whenever
  it tried to leave, so some ways were only reached by luck.

## §494 — AI models that still answer, and a saved one that has gone is swapped

Checking what Foundry runs on turned up models that had already been switched off: `gpt-5` and
`gpt-5-mini` (11 Dec 2026, Dispatch and the phone on an OpenAI key), `gemini-2.0-flash` (1 June, the
default for a Gemini business), `llama-3.1-8b-instant` (16 Aug, short work on Groq) and
`gemini-2.5-flash` (1 Dec, AI search). `gpt-4o`, the OpenAI default, goes on 14 January 2027.
A dead model fails every call, and most callers read that as "the AI returned nothing" (§53).

| | Before | Now |
|---|---|---|
| Claude | `claude-sonnet-4-6`, light `claude-haiku-4-5` | `claude-sonnet-5-6` ($2/$10, was $3/$15), light `claude-haiku-5-5` ($0.10/$0.50, was $1/$5) |
| OpenAI | `gpt-4o`, light `gpt-4o-mini` | `gpt-6.1-terra` ($1/$5), light `gpt-6-luna` ($0.10/$0.50) |
| Gemini | `gemini-2.0-flash`, no light | `gemini-3.8-flash`, light `gemini-3.5-flash-lite` |
| Groq light | `llama-3.1-8b-instant` | `openai/gpt-oss-20b` |
| Dispatch on OpenAI | `gpt-5-mini` / `gpt-5` | `gpt-6-luna` / `gpt-6-sol` |

- **`modelFor(provider, saved)`** (`ai-provider.ts`) is how a business's model is read everywhere now.
  A saved model that has been shut down is swapped for Foundry's choice, from its published date
  (`SHUT_DOWN`), because moving a default never helped a business that had saved one. `chatModel` does
  the same for a stored Dispatch chat. A test fails a month before any model of ours is due to go,
  provided its date is in that list.
- **`src/server/ai-call.ts`** turns "this much answer, this tool" into a request the model takes. The
  new models refuse things the old ones took: Sonnet 5.6 always thinks, spends `max_tokens` on it,
  won't be made to call a tool, and replies with a `thinking` block first. Four callers read
  `content[0]` and would have come back empty. A test fails if a file calls Claude round it.
- ⚠️ **The phone's instructions carry the time**, and Sonnet 5.6 refuses a chat whose instructions
  changed since it last thought. Approving an action a minute later would have failed, so the
  assistants ask for the outdated thinking to be dropped (`drop_block`).
- ⚠️ **OpenAI's current models take tools on Chat Completions only with reasoning off**, and
  `gpt-6.1-terra` and `gpt-6.2-sol` don't take them there at all. Don't put either in
  `ASSISTANT_OTHER_MODELS` without moving that file to the Responses API.
- Prices for all of these, including the dearer rate for very long prompts. AI timeouts in Pulse and
  Docs are longer, because the models think first.
- The deploy prints which Postgres, Debian and pgvector production runs, so the database image can be
  pinned to its exact match. `pg17` now means pgvector 1.0 on Debian 13; `0.8.7-pg17` is Debian 12.
- ⚠️ Not tried against the real services: no key was to hand. OpenAI's pages also don't say whether
  `gpt-6-luna` reads a PDF, which the library asks of it.

## §495 — Prisma 7

Prisma 6 stopped getting fixes on 19 November 2026. Now on **7.10.1**, supported to June 2028. Nothing
changes on screen. npm's newest is 8, which has no `db push`, the command every deploy runs.

- **Every client is made by `createPrismaClient`** (`src/lib/prisma-client.ts`). Prisma 7 connects through
  the `pg` driver instead of its own engine, and `pg`'s defaults (wait for ever, drop an idle connection
  after ten seconds) aren't what 6 did.
- **`prisma.config.ts`** says where the database is, for Prisma's own commands. ⚠️ It can't import from a
  package: the deploy runs `npx prisma db push` in the app image, which hasn't got one.
- ⚠️ **Prisma 7's client no longer knows which fields are ids and relations.** Export and delete a business
  work out what belongs to it from exactly that, so every table reached through another one (task
  comments, request replies) was missed, with no error. The isolation suite caught it. `prisma generate`
  now writes `src/generated/schema-models.ts` (`prisma/schema-models.mjs`), and they read that.
- `prisma db push` no longer regenerates the client: `npm run db:push` does both. `npm install` doesn't
  either, so a fresh clone runs `npm run db:generate` or `npm run db:push`.
- A duplicate-value error names its column in a new place, which the document-number retry reads.
- `--accept-data-loss` is gone from `isolation-db.sh` and `smoke-db.sh`: they push to a database they have
  just made, and Prisma now refuses the flag to an AI agent.
- The version is pinned in `package.json`, `deploy.yml` and `staging-deploy.sh`; a test fails if they differ.
- Checked on a real database: all 118 isolation tests, and what raw queries give back (counts, decimals,
  dates, JSON, lists, bytes, vectors), which is the same as before.

## §496 — The database image is pinned

`pgvector/pgvector:pg17` moved on 8 December from pgvector 0.8 on Debian 12 to **pgvector 1.0 on Debian
13**. Production never re-pulls it, so it was still on what it first got: Postgres 17.10, Debian 12,
pgvector 0.8.5. A new server, or anything that recreated the container after a pull, would have jumped.
A different Debian sorts text differently, which quietly corrupts text indexes.

- Now `0.8.7-pg17-bookworm` in production, staging, CI and the local setup: the same Debian, Postgres
  **17.12** (two rounds of security fixes) and the last pgvector 0.8. A test keeps the four the same.
- The deploy that ships this recreates the database container, so the site is out for a few seconds.
- Nothing to rebuild: 17.11 and 17.12 ask for a REINDEX of some GIN, GiST and `char` indexes, and every
  index here is a plain btree on other types.

## §497 — Every model that has been shut down is swapped, not only the ones Foundry used

A review of §494. Its list of shut-down models held the ones Foundry itself had asked for. A business can
have saved any model Settings offered, and until §494 that was every OpenAI model starting `gpt-4`,
`gpt-3.5`, `o1`, `o3` or `o4`. Most of those have gone.

- **`SHUT_DOWN` now follows the providers' own pages**: `gpt-4`, `gpt-4-turbo`, `gpt-3.5-turbo`, `o1`,
  `o3-mini` and `o4-mini` (23 Oct 2026), `o3` (11 Dec), `gemini-2.5-flash` and `gemini-2.5-pro` (1 Dec),
  `llama-3.3-70b-versatile` (16 Aug), and the next ones with a date. A model on a business's own server
  is never swapped, whatever it's called.
- **The phone on an older or smaller Claude.** It answers on the model the business chose. Haiku 4.5
  refuses adaptive thinking and an effort level, so every question failed: it now gets the plain request.
  Haiku 5.5 ties its thinking to the chat like Sonnet 5.6 does, so it asks for outdated thinking to be
  dropped too. `fallbacks` goes only to models that take it.
- The model list in Settings leaves out OpenAI's codex, pro and deep-research models, which don't answer
  on the API Foundry uses, and Gemini models that have gone.
- When a model answers in words and is asked again, both calls are counted against the AI budget.
- ⚠️ Still not tried against the real services.

## §498 — Next.js 16, built with Turbopack

Security fixes for Next 15 stop on 31 January 2027. Now on **16.5.3**, supported for two years from its
release (October 2025). Nothing changes on screen.

- **`next build` uses Turbopack**, about a minute and a half on four cores. ⚠️ It refuses to run if it
  finds a `webpack()` hook. `next build` no longer runs ESLint, so `--no-lint` is gone from CI.
- **`revalidateTag` takes a second argument.** Always `{ expire: 0 }` here, which is what the old call
  did. Next suggests `"max"`, but that serves the old copy once more: an un-shared Pulse report would
  have stayed readable.
- **ESLint** uses Next's own flat config. Seven new React Compiler rules are off, with the reason in
  `eslint.config.mjs`: we don't run the compiler, and they had 277 complaints about code that works.
- `src/middleware.ts` still works but Next now calls it `proxy.ts` and warns on each build. Moving means
  running it on Node instead of the edge, so it wants its own change before Next 17.
- Checked as production runs it (the standalone server): all 22 smoke pages, a Press document made and
  typed into, fourteen more pages with no console errors, and 47 public routes that answer exactly as
  the live site does.

## §499 — Pulse's typing check types a field again when a pop-up swallowed letters

One of the browser tests §493 said now passes every time failed again on a busy machine: 6 runs in 24 with
eight at once. The page opens a window while Pulse is typing, the browser moves the keyboard to it for a
moment, and one to three letters are lost. Pulse saw a half-typed field and reported it as one it couldn't
test, which a real site that opens a window would have got too.

- It now looks at the field before leaving it. If letters are missing it types once more, over what is
  there. A field that empties itself is still reported as one it couldn't type in.

## §500 — Pulse: a stricter score, leaked keys first, and fourteen fixes from a review of what it says

A review ran the shipped engine on real sites and repos and read every answer. Fourteen things were wrong.

### The score (v4)

- **An average can't say "not ready".** About 200 checks pass on almost any working site, so one with no
  HTTPS redirect, CSP, HSTS or DMARC scored 98 and was called Ready. The score is now the average or what
  the open issues allow, whichever is lower (`score-breakdown.ts`, `CEILING`): about 12% off for each thing
  to fix first, which also keeps it below 75; 5% for each to fix next; below 50 with a confirmed critical
  failure. Counted per **issue**, not per check, and never for a nice-to-have or something Pulse only suspects.
- **v3 and v4 don't compare.** `scoreVersion` is on every stored breakdown. A monitor doesn't call the
  difference a drop, and comparisons say the scoring changed. The six areas of an older scan keep the plain
  average its headline used.
- **The verdict sees warnings.** An open "fix first" or "fix next" warning makes a scan Conditional; before,
  only failures did. Policy versions went up.
- **Severity no longer depends on the answer** (`defaultSeverity`): a pass weighed more than the same
  control's warning, which is what hid the problem.
- **Leaked keys lead the list.** `repo_secret_keys` ranked below a missing terms page. Every way of leaking
  a key is now "fix first"; a key only in git history doesn't block a release, as it may be replaced already.
- **HTTP that serves the page** is a failure, not a warning.
- **Areas show no weights**: a share beside each read as if they added up to the score. They never did.
- **Markets** say "5 of 5 checks passed", not "100%", with a line saying it isn't legal advice (`pulse-market.ts`).

### Findings and advice

- **Builds that run their tests are believed** (`pulse-checks/ci-commands.ts`): the commands a pipeline
  really runs are read through package and Composer scripts, shell scripts, fastlane lanes, matrix values and
  the repo's own actions, so Gradle, Artisan, fastlane and the rest count. A part Pulse can't read is
  INCONCLUSIVE, never "no tests".
- **Injection rules read the code, not the shape of the line** (`web-injection.ts`): a placeholder built
  safely is no longer called SQL injection. Existing check keys, no new ones.
- **Ten checks are off by default** (`defaultOff` in `checks-registry.ts`), such as dark mode, HTTP/3 and Buy Now Pay Later.
  They leave **no row at all** and count towards nothing until a business switches one on in Settings →
  Checks. ⚠️ A business that had already renamed one has a saved row, so it stays on there.
- **Same problem, one finding**: more pairs are grouped in `pulse-issue-groups.ts`. Status page, changelog
  and similar are for SaaS only.
- **Advice speaks the project's language** (`ecosystem.ts`, `guidance/fix-*.ts`): JavaScript, Python, PHP,
  Swift, Android and Dart have their own fixes; anything else, or a mix, gets advice that names no tool.
  `guidanceFor(check, ecosystem)` requires the language, so a caller can't forget it. ⚠️ After editing
  guidance or the demo scans, run `npx tsx scripts/pulse-demo-guidance.ts`.
- **All 66 email and payment checks that had no advice now have it.**
- **Addresses lose their tracking tags** (`utm_…`, `gclid`, `srsltid`) before a scan (`pulse-clean-url.ts`).

### Handover for apps and other languages

- iOS, Android, Flutter, React Native, Laravel, WordPress, FastAPI, Flask, Rails, Spring and Go get a real
  map (`src/lib/pulse-map/platforms/`): what it is, how to run it, screens, services, files to ask for.
- What Pulse can't map says "Pulse can't map this kind of project yet" (`unmapped.ts`), not an empty page.

### Running it

- **A target Pulse can't open has no score** (`src/lib/pulse-unread.ts`), rather than 0, and spends no AI.
  It reads "Couldn't open it" everywhere, including on old scans stored as 0 (`pulse-score-facts.ts`).
  Averages, benchmarks and the badge leave it out.
- **Monitors** keep the last real score and problems through a blocked night and send one message for the
  whole spell (`PulseMonitor.blockedSince`). A change of scoring starts a new baseline
  (`lastScoreVersion`) and says "Scoring changed".
- **A guest can't reach the team's decisions by scanning the same address** (`pulse-project-access.ts`).
  Someone who can't see every client shares a project's decisions and answers only when they may see every
  client it was scanned for; otherwise they get a set of their own.
- **Setting a monitor up, or turning one up, needs AI access and is refused to guests**: it is a paid scan
  every night. Turning one off never needs it.
- **Regenerate keeps the old write-up when the new one fails**, and says why.
- **At most six browsers at once** in one process, with a 20-second wait (`headless-browser.ts`,
  `HEADLESS_BROWSER_LIMIT`).
- **The Pulse home reads only the columns it shows**, and the open-findings query has an index
  (`PulseScanCheck(checkKey, status)`).
- **A journey that can't run three times in a row says so once** (`PulseJourney.stuckAlertedAt`).

Schema is additive: three nullable columns and one index.
