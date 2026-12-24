# Jira two-way sync: design plan

> **Status (Dec 2026, §445).** Phase 1 is live, on the shared engine every tool now uses: see
> [`integrations.md`](integrations.md). Phase 2 (writing back) is built (§447),
> with three changes from the plan below. **No outbox** (§3.4): a card's `updatedAt` moves on every
> write, so comparing it with a stamp on the link finds every edit whichever path made it, and no
> path can forget to report one (risk 1 in §4 goes away). **Comments don't sync**: Foundry has no
> way to mark a card's note as fit for the client, so sending them would publish internal ones.
> **New Foundry cards aren't sent** unless an Admin adds one by hand, for the same reason. Assignees
> came later with a people map (§484). Timelines (phase 3) are not built.

> Status: **phase 1 built** (2 Dec 2026, CLAUDE.md §193): the Atlassian app, connect link and live
> Jira → Foundry mirror. Write-back (phase 2) and timelines (phase 3) are next. Workstream: `Integrations {{Feat}}` (CLAUDE.md §32).
> Jira is the first app; the connection layer is shaped so Linear, ClickUp and others can follow.

## 1. What we're building

A client's own Jira project kept in step with their Foundry Board, both ways:

- **Tasks:** issues and sub-tasks, with status, title, description, due date, assignee and comments.
- **Timelines:** fix versions as releases, epics as product cards, start and due dates.

### Decisions already made

| Decision | Answer | Why it matters |
|---|---|---|
| Whose Jira | The **client's**, on their own Atlassian site | We are a guest app on their site: their admin approves us, and their workflow rules apply |
| Direction | **Two-way** | Needs a conflict rule, loop prevention and an outbound queue, not just an importer |
| Conflict rule | **The client (Jira) wins** | When both sides changed the same field since the last sync, Jira's value is kept |
| Wiki / Confluence | **Out of scope** | No Confluence work. The client wiki keeps reading from the Board as it does today |

## 2. Field mapping

| Jira | Foundry | Direction | Notes |
|---|---|---|---|
| Issue | `Task` | both | Linked by issue id (stable) with the key (`ABC-123`) kept for display. A key changes when an issue moves project; the id does not |
| Sub-task | `Task.parentId` | both | |
| Epic (parent, hierarchy level 1) | Product card (§124) | both | Same shape the Forge importer uses (§125) |
| Status | `TaskStatus` + `boardColumnId` | both | Mapped **per client**. Every Jira project has its own workflow (§4.3) |
| Summary | `title` | both | Jira caps at 255 characters |
| Description | `description` | both, lossy | Jira stores rich text as ADF. We convert ADF ↔ markdown and accept that tables, panels and macros degrade (§4.6) |
| Due date | `dueDate` | both | Standard field |
| Start date | none today | both | A **custom field** whose id differs per site. Chosen per client in the mapping. Needs a new nullable column or `metadata` |
| Fix version | `ClientRelease` (`Task.releaseId`) | both | Version `startDate` / `releaseDate` → release `startDate` / `endDate` |
| Assignee | `assigneeId` | both, mapped | Jira account ids ≠ Foundry users. Per-client people map; an unmapped Jira assignee is shown by name, read-only |
| Priority | `TaskPriority` | both | Per-client map (Jira priorities are configurable) |
| Comments | `TaskComment` | both | Each synced comment is linked, so ours are not echoed back |
| Labels | `label` / `metadata` | Jira → Foundry first | Foundry's `TaskLabel` is an enum, Jira's labels are free text |
| Attachments | none | later | Not in the first phases |
| Sprints | none | later | Jira Software's agile API. Decide once a client asks |

## 3. Architecture

### 3.1 Data model (additive only)

Three new tables, generic so the next app reuses them. All additive, nullable where they touch
existing tables, and **no new `@unique` on an existing table** (CLAUDE.md §2, the §87 refusal).
One-per-parent is enforced in code with `@@index`, and the schema is pushed against a scratch
Postgres loaded with production's schema before merging.

- **`IntegrationConnection`**: workspace, client, provider (`JIRA`), site URL + `cloudId`, Jira
  project key, encrypted OAuth tokens (`src/lib/encryption.ts`), the per-client mapping
  (statuses, columns, priorities, people, start-date field id) as JSON, webhook ids + expiry,
  health, `lastFullSyncAt`, sync cursor.
- **`IntegrationLink`**: connection, entity type (`TASK` · `RELEASE` · `COMMENT` · `PRODUCT_CARD`),
  Foundry id, Jira id + key, the **base snapshot** (each synced field's value at the last
  agreed sync), Jira's `updated` timestamp.
- **`IntegrationOutbox`**: Foundry-side changes waiting to be pushed: entity, fields changed,
  attempt count, next attempt, last error. Also serves as the audit trail.

`Task.externalRef` stays for importers. The sync uses `IntegrationLink`, because it needs the
base snapshot and more than one link type per task.

### 3.2 Auth: Atlassian OAuth 2.0 (3LO)

- Gitwork registers **one** app in the Atlassian developer console, with distribution enabled so
  other organisations' sites can install it.
- A client's site admin clicks "Connect Jira" in Foundry, approves the scopes, and picks the
  site. Scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `manage:jira-webhook`,
  `offline_access`.
- Access tokens are short-lived and refresh tokens rotate, so every refresh must save the new
  refresh token atomically. A lost refresh token means the client re-connects.
- API calls go to `api.atlassian.com/ex/jira/{cloudId}/…`. The client secret and redirect URL
  go in the VPS `.env` and `docs/fasthosts-secrets-recovery.md`.
- **Jira Cloud only.** Data Center (self-hosted) uses different auth and webhooks and is not
  covered by this plan.

### 3.3 Jira → Foundry

- **Webhooks** registered by the app (issue created/updated/deleted, comment events) to a new
  public route under `src/app/api/webhooks/jira/`. The request is verified, recorded and
  acknowledged quickly, then processed off the request path.
- App-registered webhooks **expire** (believed to be 30 days; confirm in the spike) and are
  renewed by a cron in `deploy/crontab` (§132).
- **Catch-up sync** every few minutes, using a JQL search on `updated >= <cursor>`, because
  webhook deliveries do get dropped. A nightly full reconcile catches anything that slipped
  past both.
- A deleted Jira issue **archives** the Foundry task. Nothing is ever hard-deleted.

### 3.4 Foundry → Jira

- Every Foundry write to a synced task, release or comment adds an outbox row in the **same
  transaction**. A worker drains the outbox, honouring Jira's `429` / `Retry-After`.
- ⚠️ **Status is not a field in Jira; it's a transition.** We can only move an issue along a
  transition its workflow allows from where it is now. If no single transition reaches the
  mapped status, the push is marked "needs a hand" for the team to resolve. We do not chain
  transitions guessing at a path, because that can fire the client's own automations along
  the way.
- Archiving a Foundry task does **not** delete the Jira issue. The client owns their data.

### 3.5 The conflict rule: client wins

Per field, comparing three values: the base snapshot, Foundry's current value and Jira's
current value.

| Foundry changed | Jira changed | Result |
|---|---|---|
| no | no | nothing |
| no | yes | take Jira's value |
| yes | no | push Foundry's value |
| yes | yes, same value | nothing; update the base |
| yes | yes, different | **Jira wins**: Foundry's edit is overwritten, and a comment on the task records what was lost and by whom |

Each field is decided on its own, so a Foundry status change and a Jira title change on the same
issue both survive.

### 3.6 Loop prevention

After we push, the base snapshot is set to the value we wrote. When the webhook for our own edit
arrives, Jira's value equals the base, so it's a no-op. Comments are matched by their link, and
anything Jira returns as authored by our app's account is never treated as a client change.

### 3.7 Load

Sync runs on the same single Node process that serves the site. Per §125.1: work is queued,
every loop over a whole board or a whole Jira project yields between items and has a time
budget, and a full reconcile is paged, never one giant request.

### 3.8 Where it lives in the app

On the Portal client page as an admin-only **Integrations** panel: connect, mapping editor,
health, last sync, and a "needs a hand" list of conflicts and pushes that failed. It is a
feature of Portal (CLAUDE.md §4a), not a new top-level module.

## 4. Risks and known traps

1. **Write paths.** Foundry tasks are changed from many routes (Board, wiki Board, MCP, Sheets
   send-to-board, importers). Every one must reach the outbox. Plan: route synced-entity writes
   through one server helper and add a test that fails if a `task.update*` appears outside it.
2. **Status mapping is per client and imperfect.** Jira workflows can have many more states
   than `TaskStatus`; board columns cover the gap. Some Foundry moves won't be possible in
   their workflow (§3.4).
3. **The client's automations.** Our edits can set off Jira automation rules that make more
   edits. Those are client changes and win, which is correct, but it can look like the sync
   "undid" something.
4. **Rate limits.** A first full sync of a large project must be paged and resumable.
5. **Token loss.** Rotating refresh tokens fail closed. Health must show "re-connect needed"
   clearly, and nothing should silently stop syncing.
6. **ADF conversion is lossy.** A Foundry edit to a description pushes back markdown-derived
   ADF, which can flatten rich formatting the client wrote. Option: make description
   Jira → Foundry only if this bites.
7. **Public repo.** No client Jira data in fixtures; real-data tests read from an env-pointed
   directory, as `FORGE_FIXTURES_DIR` does (§125).

## 5. Phases

Each phase ships something usable by itself.

| Phase | What | Done when |
|---|---|---|
| **0. Spike** | Register the Atlassian app, connect to the first client's site (sandbox project), read issues, workflow, custom fields, versions. Confirm webhook expiry, webhook verification and which events are available | A written note of that client's workflow + fields, and this plan corrected where the API differs |
| **1. Live mirror (Jira → Foundry)** | Connection model, OAuth, mapping editor, initial import, webhooks + catch-up sync | The client's board in Foundry follows Jira within a minute, and survives a missed webhook |
| **2. Write-back** | Outbox, status via transitions, title, due date, assignee, comments, conflict rule | A Foundry edit appears in Jira; a clash resolves to Jira and is recorded on the task |
| **3. Timelines** | **Done in §448.** Fix versions → releases with their dates; a card's release ↔ its fix version; epics → product cards. Not done: a version's own name and dates back to Jira (needs the `manage:jira-project` scope, so the Atlassian app changes and every client reconnects), and start dates (a Foundry task has none) | The Plan matches Jira's versions and dates |
| **4. Second app** | **Done in §445 and §448**: ten more tools, a feed, and an address for anything else | Driven by which client needs it |

## 6. Open questions

1. **Which client goes first**, and can they give us a Jira admin on a sandbox project?
2. **Jira Cloud or Data Center** for that client? This plan assumes Cloud.
3. **Sprints:** does the client plan in sprints, and should they show up in Foundry?
4. **Who in Gitwork owns the Atlassian developer app** (and so its client secret)?
