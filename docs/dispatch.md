# Dispatch — the Slack-resident coordinator

Mention `@Foundry` in a Slack channel, or DM the bot, and ask a delivery question:

> `@Foundry where are we with the ElectricFire onboarding?`
> `@Foundry what has Howard done on Big Wedge Golf?`
> `@Foundry is anything at risk?`

Dispatch answers from Foundry's own records — tasks, feature blocks, milestones, Scribe notes,
documents/signatures, onboarding state, and the findings Foreman already raised — and it always
states what it could **not** confirm.

This is Phase 1: **Foreman with a mouth.** It reads Foundry, not Slack. See
[Deliberate limits](#deliberate-limits).

---

## Why it exists

The answer to "where are we with X?" already lived in Foundry — on the Desk drawer, in the
Monday Brief, in the Foreman digest. But you had to go and look, and you couldn't ask a
follow-up. Dispatch puts the answer where the conversation already is and makes it
interrogable, which is the whole difference.

## The design rule that matters

**Dispatch may only state what it gathered, and it says out loud what it couldn't confirm.**

A coordinator that smooths over a gap ("looks like that's done") is worse than no coordinator,
because a human then stops checking. So the pipeline is deliberately split:

```
question
  → deterministic subject resolution   (resolve.ts — pure, no DB)
  → deterministic evidence pack        (evidence.ts — Prisma only, no AI)
  → ONE light-tier LLM call            (answer.ts — may only rephrase the pack)
```

The LLM never queries, never infers, and never decides what is true. It is a writer, not a
researcher. Three structural consequences:

1. **The `unverified` list is not the model's to write.** It is derived from the evidence pack's
   blind spots and merged in afterwards. The model may only *add* caveats, never remove one.
2. **There is a no-AI floor.** `composeDeterministicAnswer()` is a pure function over the
   evidence pack. If no API key is set, or the AI call fails, or it returns junk, Dispatch still
   answers — just plainly. It never goes silent and never guesses.
3. **"Nothing overdue" is never allowed to mean "on track"** unless tasks actually have due
   dates. That distinction is computed in `deriveBlindSpots()`, not left to the model's mood.

### Blind spots

Each one names a question the evidence *cannot* answer, and is surfaced rather than papered over:

| Kind | Means |
|---|---|
| `NO_TASKS` | Nothing tracked for this subject — progress can't be judged from the board |
| `NO_DUE_DATES` | ≥ half of open tasks are undated → "on time?" is unanswerable for those |
| `NO_TIMELINE` | No dated feature block → slippage can't be measured against a plan |
| `NO_COMPLETION_STAMPS` | Tasks marked done with no `completedAt` → *when* is unknown |
| `NO_RECENT_ACTIVITY` | Open work exists but none of it moved in the window |
| `NOT_IN_FOUNDRY` | Named in Slack, no Foundry record to report from |
| `SLACK_NOT_READ` | Added only when the board has gone quiet — see below |

`SLACK_NOT_READ` is deliberately conditional. Stating "I don't read Slack" on every answer is
noise; stating it when the board is silent is the one moment a reader would otherwise conclude
nothing happened.

---

## Setup

### 1. Reinstall the Slack app (required — new scopes)

Slack does **not** grant new scopes to an existing token. Dispatch adds `app_mentions:read`,
`im:history`, `im:read`, `im:write`.

1. Open the app at <https://api.slack.com/apps> → **App Manifest**.
2. Paste `docs/slack-app-manifest.json` (minus the `_comment` key — Slack rejects unknown
   top-level keys) and save. This sets the Events request URL to
   `https://foundry.gitwork.co.uk/api/webhooks/slack/events` and subscribes `app_mention`,
   `message.im`, and (§172, for thread replies without an @mention) `message.channels` and
   `message.groups`. The history scopes those need are already granted.
3. Slack immediately sends a `url_verification` challenge to that URL. It must go green — the
   endpoint answers it (signature-checked) before anything else.
4. **Reinstall to workspace**, then re-save the bot token in **Settings → Integrations**.
5. Invite the bot to the channels you want it in: `/invite @Foundry`.

### 2. Set `slackBotUserId`

The loop guard uses `Workspace.slackBotUserId` to ignore the bot's own messages. `auth.test`
returns it (`user_id`) and the Integrations panel stores it. **If it's unset Dispatch still
won't loop** — `bot_id` is present on every bot-authored message and is checked independently —
but set it anyway; it's the primary guard and the cheaper one.

### 3. Config — `Workspace.dispatchConfig`

No Settings UI for these (they only apply when the assistant is off; see [Deliberate limits](#deliberate-limits)); flip the JSON directly.

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Master switch. Off → the endpoint acks and does nothing. |
| `recentDays` | `7` | Window: reaches **back** for completed work, **forward** for due dates. |
| `maxEvidenceItems` | `12` | Cap per evidence list. Exceeded → the answer says "capped". |
| `perChannelPerHour` | `20` | Question budget per channel per rolling hour. |

A stored `allowExternalChannels` is ignored. It used to open Slack Connect channels; there is no
longer any switch for that (below).

### Who Dispatch answers, and where (November 2026)

Dispatch answers **as the person asking**, never as the workspace. The rules are pure, in
`src/server/dispatch/access.ts`, and tested in `__tests__/access.test.ts`.

- **The asker must be a Foundry member.** Their Slack profile email is matched to an active
  membership in this workspace and resolved with their live role and permissions
  (`resolveEffectiveUserById`). No match, an archived member, or a failed lookup → Dispatch
  declines and says why.
- **They need Portal** (`clients`). Dispatch's evidence is Portal data.
- **Only their clients.** Someone without "Every client" can ask only about clients they can open
  (`assignedClientIds`, the same rule as the task board). Clients they can't open aren't even
  candidates for matching, so a question about one reads like an unknown name: Dispatch never
  confirms a client it won't discuss exists. Questions about a person, or across every client,
  are refused to them, because both span every client.
- **Documents follow Docs' rule.** A developer isn't told that a proposal or contract exists.
- **Where the answer goes.** In a DM, or in the client's own internal channel
  (`slackInternalChannelId` / legacy `slackChannelId`), the answer is posted in the thread.
  Anywhere else the people reading may not share the asker's access, so the answer goes to the
  asker by DM and the thread gets a one-line note.
- **Slack Connect channels are never answered.** They contain the client. Dispatch fails closed:
  if `conversations.info` errors or the channel can't be classified, it is treated as external.

Before November 2026 Dispatch matched the asker only for the audit row, so anyone in Gitwork's
Slack could ask about any client.

---

## The assistant (November 2026, §154)

Behind `dispatchConfig.assistantEnabled` (default **off**; Super Admins can use it before that).
With it on, a person with `dispatch.use` gets the assistant both in the app (the right-hand panel)
and in Slack; everyone else, and anything that isn't about one client, keeps the answer above.

All of this is set in **Dispatch → Settings** (Super Admins), stored in `dispatchConfig`:

| Key | Default | Meaning |
|---|---|---|
| `assistantEnabled` | `false` | Only a literal `true` switches it on. |
| `budgetUsd` | `200` | The AI budget alerts are measured against (every AI feature, whichever provider, §376). |
| `budgetSince` | none | `YYYY-MM-DD` to count a one-off pot from; empty means each calendar month. |
| `budgetHardStop` | `false` | Stop all of the business's AI once spend reaches the budget (§357, §376). |

The Figma token is on the same page (stored encrypted in `Workspace.figmaToken`).

**Switching it on:**

1. Reinstall the Slack app from `docs/slack-app-manifest.json` (it now asks for
   `channels:history` and `groups:history`) and re-save the bot token in Settings → Integrations.
2. Check the workspace has an AI key in Settings → Integrations. With an Anthropic key, Dispatch
   uses it whatever the workspace's own model setting says: Claude Haiku 5.5 for most chats,
   Claude Sonnet 5.5 for code and design-against-build chats (see Cost below). With no Anthropic
   key it uses OpenAI (GPT-5 mini / GPT-5) or Gemini (Flash / Pro, Google's "-latest" aliases):
   the provider chosen in Settings → Integrations if it has a key, then OpenAI, then Gemini
   (§397, `src/server/assistant-model/`). A chat stays on the provider it started on. The
   library's scans and pictures are read the same way, on that provider's cheap model (§489).
3. For code questions, the server's `GITHUB_TOKEN` must be able to read the clients' repos.
   For design questions, add a Figma token in Dispatch → Knowledge base (the Figma row) from an account that can see
   the clients' files.
4. Switch it on in Dispatch → Settings.

To try it as a particular developer first, use view-as (Super Admins): Dispatch works in the
preview while the switch is off, with exactly that person's access. Chats made while previewing
are saved as theirs, so delete test chats afterwards.

**What it can read** (§156), always only for the client the chat is about:

- Foundry's own records: tasks, releases, meetings, wiki, documents, the linked Drive folder
  (with the asker's own Google account) and the internal Slack channel.
- **Code:** the repositories on the client's platforms. Secret files are never opened.
- **Designs:** the Figma files linked as the client's designs, and pictures of their frames.
- **What was built:** screenshots of the client's own sites (production or staging), and
  screenshots people attach or paste in the panel (at most four per question).

**Where the spend comes from (§159).** With an Anthropic Admin key (Dispatch → Settings → AI spend,
"Use Anthropic's own billing"), Anthropic's own billed spend for the whole organisation, plus Foundry's
estimate for today, since Anthropic reports a day behind. Without one, Foundry's estimate from
list prices. Every other provider a business uses (OpenAI, Gemini, Groq) is added from Foundry's
estimate for the whole period; a self-hosted LOCAL model costs nothing and is left out (§376).
The sidebar's AI spend card and the alerts use the same figure. The budget amount is always the
one set here: Anthropic has no API for the credit balance.

**Budget alerts.** Hourly from the `jobs` worker. Super Admins are told once at 50%, 80% and 95%
of the budget per period, in Foundry and on the ops Slack webhook. Nothing is switched off at
100% unless "Stop all AI at the budget" is on: then every AI call for the business is refused
until the budget is raised or the next period starts (the gate is `src/server/ai-budget-gate.ts`,
§376). Spend is estimated from list prices (Analytics → AI usage shows it beside the provider's
billed figure when an admin key is set).

**Chats are deleted after 90 days unused**, nightly, with any proposal never carried out.
Carried-out proposals stay as the record of what Dispatch changed.

**A DM to Foundry is a conversation.** Follow-ups carry on from the last question for 3 hours,
until you name another client. If Foundry doesn't know which client you mean, it names yours and
asks. Replies come at the top level of the DM, not in a thread under each message.

**Where you can ask in Slack.** @Foundry in a channel Foundry is a member of (invite it with
`/invite @Foundry`), or a direct message to Foundry itself (App Home → Messages tab, switched on
in the manifest). Slack never shows an app a DM between people, so @Foundry there goes nowhere.

**Where a Slack answer goes.** A DM, or the client's own internal channel: in the thread. Anywhere
else: to the asker by DM, with a note in the thread. An answer posted in a channel never shows
figures or admin-only document types, whoever asked (`forChannel` in `assistant/scope.ts`).

**Confirm and Cancel.** Proposed changes arrive with buttons. A press is honoured only for the
Foundry member the pressing Slack account resolves to, and only if the proposal was theirs; anyone
else gets a private "only the person who asked" note. The work runs after Slack's 3-second ack.

**What is stored.** The chat (`DispatchConversation`, `DispatchMessage`) is private to its owner.
Proposals and what happened to them are `DispatchAction` rows: the audit trail of every change
Dispatch made. The Slack row (`DispatchExchange`) records who, which client and the outcome, not
the text.

**Cost.** Every model call is in Analytics → AI usage under module `DISPATCH`, with cache reads.
Expect a few cents a question; the second question within five minutes is cheaper because the
system prompt and tools are read from the cache.

---

### One chat, any of your clients (§164)

A chat isn't pinned to one client. It starts on one (the one the panel was opened on, or in a
Slack DM the one named, else the client the person last asked about) and moves with
`switch_client` to any other client **the asker can open**; `my_clients` lists them with their
open and overdue work. Access is checked on the switch (`openScope`) and on every tool call. In a
Slack channel the chat never leaves the channel's client.

`person_work` (a teammate's work) and `all_clients_overview` (every client at a glance) read only
the asker's active clients, like the board; the per-person workload line is admin-only. Neither,
nor `my_clients`, runs in a client's own Slack channel (§166). Questions about a teammate or
everything now come here from Slack instead of respond.ts's fixed answer.

### With no client to go on (§167)

A Slack channel that isn't a client's own, or someone on no clients: Dispatch still replies
conversationally (`small-talk.ts`), with no tools (`tool_choice: none`) and told not to name any
clients. Only a Slack Connect channel gets a fixed refusal.

### Knowing the room (§168)

The first message of a chat tells Dispatch where it is (`roomFor`: the app, a DM, or a client's
internal channel everyone reads) and the client's team (`clientTeam`). A new internal channel
created by Foundry invites that team (`inviteClientTeam`), matched to Slack by email.

### Reading the Slack conversation (§172)

Before answering in Slack, Dispatch reads what was said around the question
(`src/server/slack/thread-context.ts`): the thread, or for a top-level mention in a channel the
channel's last 15 messages, named and given to the model as data. A chat that carries on gets only
what was said since Foundry last replied. A reply in a thread where Foundry has answered, straight
after Foundry's message, is answered without an @mention (`isUnmentionedReply` in `events.ts`).

### Calendar, links and memory (§173)

`my_calendar` reads the asker's own Google Calendar (never in a channel). `check_links`, and the Check
links action on the Figma and GitHub rows of Dispatch → Knowledge base, say which of a client's Figma designs and GitHub repositories open and
how to fix the rest. `remember` / `forget` keep the person's own notes across chats
(`DispatchMemory`), listed under the bookmark in the panel. They are the same notes the Foundry OS
phone assistant remembers and forgets (§375): one memory per person per business, wherever they
ask.

### Admins: all of Foundry (§243)

For Admins and Super Admins (in the app or a DM, never a channel), `foundry_find` finds any of the
MCP server's actions and `foundry` runs it as them. Reads come straight back; every change is a
Confirm card (kind `foundry`), re-checked and audited when confirmed. Deletes say they can't be
undone, and anything the client will see says so.

### The knowledge base (§244)

Admins also get `drive_search`/`drive_read` (all of Drive they can open) and `slack_search`/
`slack_channel` (every channel Foundry is in). Sources are listed in `KNOWLEDGE_SOURCES`;
Dispatch → Knowledge base (Super Admins) shows each one's state, last use or sync, and a switch.
A switched-off source's tools refuse.

### The library and Gmail (§245)

Super Admins upload files in Dispatch → Library; Dispatch finds them with
`library_search` / `library_read`. Each file is read for Admins only (the default, never in a
channel) or for everyone. Admins also get `gmail_search` / `gmail_read` on their own mailbox.
Never select `LibraryFile.file` or `.text` in a list.

### Links as sources of truth, client ties and weights (§303)

"Add a link" beside the upload saves a web page (or a PDF, text or Office file behind a link) as a
library entry with `sourceUrl`. It's fetched through Pulse's SSRF guard (`fetchScannableUrl`: http(s)
only, no private addresses, every redirect re-checked, the connection pinned), with no cookies,
capped at 5 MB and 20 seconds; a 401/403 is refused as "needs a sign-in". HTML is read by
`htmlToText` (`src/lib/dispatch/web-page.ts`), a page with almost no text is "needs a look" (it
needs JavaScript). `/api/cron/library-refresh` fetches links older than a week again, 25 a run:
unchanged text only moves `fetchedAt`; a failed fetch keeps the last good copy, marked with why.

Any entry can be tied to one client (`clientId`): `library_search` / `library_read` then read it
only for someone who can open that client (`readerFor` in `tools-library.ts`), in a channel only on
that client's own, and rank it first in that client's chats. Drafting (§302) can search the library,
and a client with sources of truth counts as something to draft from.

Each entry has a weight (`priority`), after Afterdesk's "Source priority" design: Pin (searched
first), Normal, Lower (only when nothing better matches), Exclude (kept, never read).
`weighScore` in `src/lib/dispatch/library.ts` applies it.

### Rating answers and the Answer audit (§304)

Each answer in the panel has a thumbs up and down. `POST /api/dispatch/ratings
{conversationId, turn, rating, comment?, answerStart?}` works only on the caller's own chat: it
rebuilds the turns with `chatTurns` (`src/lib/dispatch/tuning.ts`), finds the one meant
(`matchTurn`) and stores a `DispatchAnswerRating` holding a copy of that question and answer, the
tools it ran and the library ids it read. One per person per answer; a thumbs up is resolved from
the start. Dispatch → Tuning (`GET /api/dispatch/tuning?filter=`,
`GET`/`PATCH /api/dispatch/tuning/[id]`, Super Admins) reviews them: a root cause, a note, the
weight of each source used, Resolve / Reopen. The audit never reads a chat. Ratings are deleted
after 365 days by the nightly purge.

### Rating from Slack, the gap queues, and published tuning (§305)

Slack replies carry 👍 / 👎 buttons (`dispatch.rate_up` / `dispatch.rate_down`, value
`<conversationId>:<turn>`), handled in `src/server/slack/interactions.ts` through `rateAnswer`,
so only the asker can rate. `answerSignal` marks an answer *no_answer* or *low_confidence*; the
panel offers to send it, and the rating stores the signal (audit filters `no_answer`,
`low_confidence`). Nothing is sent without the person.

Vocabulary, Answer rules and Approved answers live in `DispatchTuningVersion` (one `draft` row,
numbered `published` rows; `src/server/dispatch/tuning-config.ts`, pure rules in
`src/lib/dispatch/tuning-config.ts`). `runTurn` reads the latest published config (or a
`tuning` override, for tests): vocabulary and rules become a second cached system block, and a
matching approved answer is added beside the question as `<approved_answers>`. Each time one is
handed over (never on a test run) a `DispatchApprovedUse` row is written; the Approved answers
tab shows "Used N times in 90 days · last …", or "Not live yet" for one only in the draft
(§307). The rows are purged at 90 days. The publish bar's Preview shows the block the draft becomes and which
approved answers a question would match (`previewMatches`, §310); Discard puts the draft back to what's live, with Undo (§311). The publish dialog lists each change (`changeList`, §312). Vocabulary takes a pasted list (`parseVocabPaste`, §313) and copies out as one (`vocabToText`, §318). The publish dialog can run the test questions before publishing (§314). An approved answer can become a test question, its facts prefilled (`suggestMustInclude`, §315). Long Vocabulary and Approved answers lists get a Find box (`matchesFind`, §316). History shows what each published version changed from the one before (§317). Test questions have Find (§319) and Run N that failed (§320); Approved answers can show those not used in 90 days (§321); a Vocabulary name two terms share is flagged (`vocabClashes`, §322). A test with a phrase in both lists is refused (§323); two approved answers to one question are flagged (`approvedClashes`, §324); own rules can be edited and aren't doubled (§325). Routes (Super
Admins): `GET`/`PUT /api/dispatch/tuning/config`, `POST …/publish {note?}`, `POST …/discard`,
`POST …/restore {version}`, `GET`/`POST …/tests`, `PATCH`/`DELETE …/tests/[id]`,
`POST …/tests/[id]/run {on: "draft"|"live"}`. A test run asks Dispatch for real and deletes the
chat it made.

### Draft with Dispatch on a task (§302)

"✦ Draft with Dispatch" beside a task's Description and Acceptance criteria (drawer and form)
writes that one field. `POST /api/dispatch/draft` → `src/server/dispatch/assistant/draft.ts`:
the same gate and scope as the panel, Claude Haiku 5.5 with thinking off, at most three calls,
and only the read-only tools in `DRAFT_TOOL_NAMES` (project, wiki, meetings, documents, the
client's guide and Drive, code). Nothing is saved until the person presses Save / Put it in.
With nothing real to go on it returns `not_enough` with a one-line reason instead of a guess.
Usage is under module `DISPATCH`, operation `draft`. The button only renders when
`GET /api/dispatch/draft` (no AI) finds something besides the title to work from. Dispatch's icon
everywhere comes from `src/components/dispatch/dispatch-icon.tsx`.

### The brief (§161)

The panel opens on a brief, not an empty chat: the person's own tasks that need them and why,
four numbers, and at most three suggestions, each with the reason it's suggested now. It comes
from `GET /api/dispatch/brief?clientSlug=&taskId=` (`src/server/dispatch/assistant/brief.ts`
gathers through `openScope`; `src/lib/dispatch/brief.ts` decides, pure and tested) and makes
**no AI call**, so opening the panel is free. Its visibility follows the rules above: "needs
you" is only the asker's tasks; with nothing of their own, an admin sees open work per person
and anyone else only how much has nobody assigned.

## The knowledge layer (§364, §373)

`search_knowledge` searches one index of everything Foundry holds on a client: meeting notes and
transcripts, wiki pages, Pages, tasks and documents (Blocks sections and Press text), and since
§373 the client's internal Slack channel and the Drive folder its wiki shows. It finds passages by
their words (Postgres full-text) and, when the workspace has an OpenAI or Gemini key, by their
meaning (pgvector), and merges the two rankings.

- **Index**: `KnowledgeChunk`, written by `src/server/knowledge/` (`store.ts` writes; `index.ts`
  runs a workspace), every ten minutes by the `knowledge-index` cron. A source is re-split only
  when its hash changes; archived or client-less sources lose their passages; a daily sweep
  removes passages whose source was deleted. My work is never read (§291), nor client-less
  Foundry OS recordings.
- **Slack** (`slack.ts`, rules in `slack-rules.ts`): only a client's internal channel
  (`slackInternalChannelId ?? slackChannelId`), the same one `read_slack` reads, with the
  workspace's own bot token. Never the shared (Slack Connect) channel, a DM, a channel Slack says
  is shared with another organisation, or a channel no client is linked to. Private internal
  channels are indexed: `read_slack` already shows them to anyone who can open the client. One
  source per channel-day (`<channelId>:<YYYY-MM-DD>`, UTC) with thread replies under their
  message; bot posts (Foundry's own included), joins and leaves are left out. 90 days on the first
  run, then the last two days re-read each run; at most 40 Slack calls per workspace a run; a
  cursor per channel; "ratelimited" stops for the run. Unlinking a channel removes its passages.
- **Drive** (`drive.ts`, rules in `drive-rules.ts`): a client's folder only while its wiki's Drive
  section is on, read with that section's reader (the teammate who switched it on), because the
  section already serves that folder's files to the client and to anyone holding the wiki link.
  Docs, Sheets (CSV), Slides, plain text and Markdown under 1 MB; a file is read again only when
  its `modifiedTime` changes; at most 30 files a workspace a run, a folder listed at most hourly.
  Section off, reader gone, folder changed or unreachable: its passages go.
- **Switching off**: with Slack or Drive switched off in Dispatch → Knowledge base, search leaves
  those passages out at once and the next run removes them and stops reading.
- **Access**: every query is bounded by workspace and by the clients the asker can see (one
  client, or in a whole-company chat every client they're assigned to or all of them). Documents
  are re-checked against the asker's document access, and passages that carry prices are left
  out for anyone who can't see money.
- **Cost**: embeddings use the workspace's OWN key (`src/server/knowledge/embed.ts`): its chosen AI
  provider first if it embeds, then OpenAI (`text-embedding-3-small`, about $0.02 per million
  tokens), then Gemini (`gemini-embedding-001` at 1536 numbers, about $0.15). Anthropic, Groq and a
  local model have no embeddings: words only, unless the workspace also holds an OpenAI or Gemini
  key. Each passage records the model that embedded it (`embeddingModel`; empty means OpenAI's,
  from before §373) and a question is compared only with passages of its own model; when the
  embedder changes, passages are embedded again, newest first. Logged to `AiUsageLog` as
  `EMBEDDING` under the provider billed. Embedding pauses while the AI budget's hard stop
  is in force (§357), which since §376 pauses all of the business's AI, not only Dispatch.
- **One search everywhere (§375)**: the MCP's `search_knowledge` and the Foundry OS phone's
  `search_knowledge` call the same function as Dispatch's (`findInKnowledge` in
  `src/server/knowledge/ask.ts`), with the caller's client access and price rule.
  `search_project` is retired: it is no longer offered to the model. While a business's index is
  still empty, Dispatch's `search_knowledge` on one client falls back to the old word search
  (`searchProjectByWords`), and an old chat that called `search_project` still replays and runs
  (`RETIRED_TOOLS` in `tools.ts` maps it to `search_knowledge`).
- **Not in it yet**: the library keeps its own tools; Drive folders whose wiki section is off are
  read live only, with the asker's own Google account.

The test questions in Tune Dispatch also run nightly on what's live (`dispatch-tests` cron, 02:40),
and a failure shows in Super Admins' Needs you.

## Pulse scans (§475)

`pulse_findings` (`assistant/tools-pulse.ts`) reads a Pulse scan as the scan page shows it: the
verdict, what to fix first with why and how, and what couldn't be checked. It is offered only to
someone who can open Pulse, and reads scans of the client in scope. **Ask Dispatch** on a scan page
opens a chat about that scan. It never starts a scan.

## Facts and decisions (§374)

`client_facts` reads a client's fact sheet: short, dated lines of what was agreed (decisions) and
what we know (facts), each with the meeting or request thread it came from. The system prompt
tells Dispatch to try it first for "what did we agree" and "what do we know about", then open the
meeting with `get_meeting` when the detail matters, and fall back to `search_knowledge`.

- **Where the lines come from**: the `client-facts` cron (every 30 minutes,
  `src/server/client-facts/extract.ts`) reads each changed meeting with a client and each wiki
  request thread with replies, and makes one light-tier call per source with the workspace's own
  AI key, logged as `FACTS`. A source is read again only when it changes. Nothing runs while the
  budget's hard stop is in force (§357) or the workspace has no AI key.
- **Access**: the tool takes no client. It reads the client in scope, after the same
  `assertStillAllowed` re-check as the other client tools; another client is reached through
  `switch_client`. It isn't offered in the whole-company chat. Lines that name a price are left
  out for anyone who can't see money, and the answer says how many were.
- **Replaced and wrong lines**: a line a later source replaced is listed under "Earlier"; a line
  someone marked wrong on the Portal card is never shown to Dispatch.
- **Over MCP**: `get_client_facts`, with the same price rule.

## Over MCP (§345)

Dispatch can be reached over Foundry's MCP as well as the panel and Slack.
- Anyone Dispatch is on for, Admins included, can:
  - ask it (`ask_dispatch`) and confirm or cancel what it proposes;
  - read, delete and rate their own chats;
  - read and change its memories of them.
- Settings, the knowledge base, the library, reviews and Tune Dispatch are Super Admins only, as in
  the app.
- No key is ever passed through MCP.

The tools are in `src/server/mcp/dispatch-tools.ts`.

## The whole company (§346)

Admins and Super Admins can pick **Whole company** at the top of the panel's client picker, so an
answer about the business as a whole isn't filed under a client. Over MCP, pass `client: "company"`.
- The chat is stored with `clientId` set to the empty string (`COMPANY_CLIENT_ID` in
  `src/lib/dispatch/company.ts`); the picker and the API call it `_company`. No column changed.
- `openScope` refuses it below Admin, and `assertStillAllowed` checks the role again before every
  tool.
- Only the tools that don't work on one client run (`COMPANY_TOOLS`): finding things across Foundry,
  the all-clients overview, someone's work, the calendar, memory, the library, Drive, Slack and
  Gmail. The others answer with a refusal that points at those. The tool list sent to the model is
  unchanged, so the cached prefix still holds.
- The brief covers every client's tasks, and each task links to its own client's board.
- Slack is unchanged: a Slack question still starts from its channel's client.

## What gets recorded

One `DispatchExchange` row per question, written **before** the answer is composed:

- `slackEventId` is **unique** — that's the Slack retry-dedupe guard. Slack re-delivers an event
  up to 3× when an ack is slow; the second delivery loses the insert race and stops. If an
  earlier attempt died before inserting, a retry legitimately proceeds.
- `status` distinguishes a real answer from the honest refusals: `answered` · `no_subject` ·
  `rate_limited` · `no_ai` · `error`. Those are outcomes worth seeing, not silent failures.
- `unverified`, `evidence` (counts + blind-spot kinds only — not a second copy of client data),
  `aiModel`, `cached`, `latencyMs`.

## Cost

**The assistant (§157).** Each chat is answered by one model, chosen from its first question
(`src/lib/dispatch/model.ts`) and kept for the chat:

| Chats about | Model | Price per million tokens (in / out) |
|---|---|---|
| Everything else: tasks, calls, plans, stand-ups, replies, release notes, subtasks | Claude Haiku 5.5, thinking off | $0.10 / $0.50 |
| Code (repo, PRs, commits, impact analysis), design against build, or with screenshots attached | Claude Sonnet 5.5, brief thinking | $2 / $10 |

**Measured (25 Nov 2026, §158):** ten real Wedge questions cost $0.035 in all. A Haiku question
costs well under a tenth of a cent; a Sonnet code question about 3 cents. 84% of the prompt came
from the cache.

Other limits (`src/lib/dispatch/limits.ts`): 5 rounds of lookups, 2,500 output tokens, results cut
at ~1,100 tokens (code ~1,500), 3 pictures a question, and a chat closes for new questions at 24
messages or ~30k tokens. The last one matters most after the model: every follow-up resends the
whole chat, so Dispatch asks for a new chat rather than letting one grow.

**The older Slack status answer** keeps the Foreman narrative's discipline:

- **One** `tier: "light"` (Haiku) call per question, 900 max tokens.
- The stable system prompt is `cache_control: ephemeral`, so it's prompt-cached.
- The whole call is wrapped in `AiResponseCache`. The **cache key** carries the subject + the
  question; the **inputs hash** carries the evidence. Re-asking the same question against an
  unchanged board is **£0**.
- Attributed to `AiModule.SLACK`, so it shows up in Super-Admin → Analytics → AI usage.
- Per-channel rate limit counts **every** exchange, including unanswerable ones — a flood of junk
  questions still costs DB work and Slack calls.

---

## Deliberate limits

> Rewritten Dec 2026 (§306). The list below first described the November pipeline; the assistant
> (§154) and what came after changed most of it, so each line now says what is true today.

- **It reads Slack as the asker.** The thread it was asked in is read for context (§172), and
  with the Slack knowledge source on (§244, Dispatch → Knowledge base) it can search
  and read channels too (`slack_search`, `read_slack`, `slack_channel`).
- **There is no mission object yet.** Nothing in Foundry represents "the ElectricFire
  onboarding" as a durable thing with an owner, a completion target and an evidence log —
  `ClientOnboarding` is a form-fill session with a `currentStep`. Dispatch answers from
  *derived* state. That's Phase 2, and it's the real product work.
- **It proposes, a person confirms.** The assistant can draft tasks, updates, comments, flags
  and a Slack post (`propose_*` tools), but nothing is written or posted until the person
  presses Confirm (`actions.ts`).
- **Replies are always in-thread.** The point is to reduce Slack noise, so a bot answering into
  the channel body would be self-defeating.
- **Chats are private.** A Super Admin sees an answer only when its asker rated it (Settings →
  Dispatch → Tuning, §304–§305), and Slack only as counts and timing (Dispatch → Settings →
  Assistant, "In Slack this week", §306). Open reviews show in HQ's Needs you for Super Admins.
- **The older Slack responder's options have no Settings UI.** `enabled`, `recentDays`,
  `maxEvidenceItems` and `perChannelPerHour` (above) only apply to the November pipeline, which
  runs when the assistant is off. They stay JSON on the workspace rather than controls that
  would do nothing for most businesses.

## Also in this slice: the `slack` notification channel

`dispatchNotification` previously no-op'd on `slack`. It now posts **once** per dispatch to
`Workspace.channelRoutes[event]`, gated on the event's **default** routing containing `slack`.

Deliberately *not* per-recipient: the other channels deliver to a person, so a person's
preference governs them. A channel post is a workspace broadcast — routing it per-recipient
would post N copies of one digest to one channel and would let an individual's mute change what
a shared channel sees. It also runs independently of the recipient set, so a digest routed to a
channel still lands there even if every individual has muted it.

`foreman.digest` now routes `["inApp", "push", "slack"]`. Set
`channelRoutes["foreman.digest"] = "C…"` in **Settings → Integrations** and the morning delivery
picture lands in that channel. No route configured → silent no-op, so declaring `slack` on an
event before a channel is picked is safe.

---

## Verifying after deploy

The app is auth-gated with no local DB, so this is post-deploy work:

1. `POST /api/webhooks/slack/events` with a bad signature → **401**. (The HMAC is this
   endpoint's only auth; `/api/webhooks/slack` is a public path in middleware.)
2. Slack's **Event Subscriptions** page shows the request URL **Verified**.
3. In an internal channel: `@Foundry where are we with <a real client>?` → a threaded answer
   card with a **Not confirmed** block.
4. Ask the *same* question again → footer reads `cached` (proves the £0 path).
5. Ask something unresolvable (`@Foundry sort that out`) → the "name a client" notice, and a
   `DispatchExchange` row with `status: "no_subject"`.
6. In a **Slack Connect** channel → the declines-to-post notice, not an answer.
7. Check `DispatchExchange` rows carry `latencyMs`, `aiModel` and the blind-spot kinds.
8. `GET /api/cron/foreman` with `CRON_SECRET`, then confirm the digest lands in
   `channelRoutes["foreman.digest"]` (once, not per admin).
