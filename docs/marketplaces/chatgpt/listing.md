# ChatGPT apps and connectors directory: Foundry

What to paste into OpenAI's app submission. Foundry is submitted as an app backed by its
**remote MCP server**, with OAuth sign-in. It has no custom UI components (no widgets): its tools
return text, which ChatGPT shows in the conversation.

Where: the OpenAI Platform dashboard (platform.openai.com), **Apps** section, signed in to an
OpenAI organisation that has completed **organisation verification** (Settings → Organisation →
Verification). The form's field names change between releases; the blocks below cover what it
has asked for. Limits marked **check the form** are not published; the form counts for you.

ChatGPT's own interface uses US spelling. Listings may be in British English; this copy is.

## 1. App details

**App name**

```
Foundry
```
*7 / 30 characters*

**Short description / subtitle**

```
Your agency's clients, tasks and documents, in ChatGPT.
```
*55 characters · limit: check the form*

**Description**

```
Foundry is a workspace for agencies and service businesses: clients, projects, tasks, documents, client wikis, meeting notes and team admin in one place. This app lets ChatGPT work in your Foundry workspace as you.

Ask what is late for a client, draft a proposal from your meeting notes, move tasks on the board, add a release note to a client's changelog, or search everything Foundry knows about a client. ChatGPT sees only what you can see when you sign in to Foundry yourself, and only in the business you approved.

Read-only tools are marked as such. Tools that change or delete records are marked destructive, and the few that reach outside Foundry (emailing someone a document to sign, posting a release note to your Slack, scanning a website) are marked open-world, so ChatGPT asks before it acts.

You need a Foundry account. Sign-in uses OAuth, and you can disconnect at any time in Foundry under Settings, Claude (MCP), or in ChatGPT's settings.
```
*958 characters · limit: check the form*

**Category**

```
Productivity
```
*12 characters · limit: check the form*

**Developer name**

```
Gitwork Group Ltd
```
*17 characters · limit: check the form*

**Website, support and legal**

| Field | Value |
|---|---|
| Website | https://foundry.gitwork.co.uk |
| Support URL | https://foundry.gitwork.co.uk/foundry/support |
| Support email | the address set as `FOUNDRY_SUPPORT_EMAIL` (default `hello@gitwork.co.uk`) |
| Privacy policy | https://foundry.gitwork.co.uk/foundry/legal/privacy-notice |
| Terms of service | https://foundry.gitwork.co.uk/foundry/legal/terms-of-service |
| Documentation | https://foundry.gitwork.co.uk/foundry/connectors |
| Logo | `docs/marketplaces/icons/foundry-icon-512.png` (square PNG) |
| Screenshots (if the form asks) | `docs/marketplaces/chatgpt/screenshots/` |

## 2. Connection

| Field | Value |
|---|---|
| MCP server URL | `https://foundry.gitwork.co.uk/api/mcp` |
| Transport | Streamable HTTP (JSON responses; SSE is not used) |
| Authentication | OAuth (authorisation code with PKCE S256, dynamic client registration) |
| Discovery | `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` |
| Scopes | `mcp` |

If the form asks for a fixed redirect URL instead of dynamic registration, Foundry's register
endpoint accepts any HTTPS redirect URL the client registers itself, so nothing needs adding on
Foundry's side.

## 3. Tools and annotations

OpenAI reviews each tool's `readOnlyHint`, `destructiveHint` and `openWorldHint`. Foundry sets
all three (plus `idempotentHint` and a `title`) on every tool, from one module:
`src/server/mcp/tool-annotations.ts`. The form may ask for a justification per tool; these
cover every tool by rule:

```
Read-only (readOnlyHint true): every list_, get_, read_, find_ and search_ tool, plus pulse_scan_result, check_press_style, check_studio_design, summarise_monitors, whoami and the two dry runs (forge_import_plan, sheets_to_board_plan) and drafts that save nothing (draft_update, draft_task_with_dispatch). They change nothing.
Destructive (destructiveHint true): every delete_, remove_ and archive_ tool, and every update_, set_ and upsert_ tool, because they overwrite a value that is not kept elsewhere. Also merges, restores, cancellations and moves.
Not destructive (false): tools that only add, such as create_, add_, comment_, request_, submit_ and duplicate_, and runs such as pulse_scan.
Open world (openWorldHint true): 23 tools that reach outside Foundry, for example pulse_scan and check_monitor (fetch a URL), send_press_for_signature (DocuSeal, emails the signer), comment_request (emails the requester), add_changelog_entry (posts to the client's Slack), get_calendar_events (Google Calendar) and ask_dispatch (reads Slack, Drive, Gmail, GitHub and Figma). Every other tool works on Foundry's own database only.
```
*1125 characters · limit: check the form*

**Totals**

```
284 tools: 103 read-only, 65 additive writes, 116 destructive writes; 25 open-world. A business sees only the tools for the parts of Foundry it uses.
```
*149 characters · limit: check the form*

## 4. Test prompts and expected results

The form asks for prompts a reviewer can run, and what should happen.

| Prompt | Expected result |
|---|---|
| `Who am I in Foundry?` | Calls `whoami`. Names the reviewer, the role Admin and the business Foundry Review. |
| `List my clients.` | Calls `list_clients`. Lists Northwind Labs, Cadenza, Fairway Nine and Brightwell. |
| `What's overdue or blocked for Northwind Labs?` | Calls `list_tasks` for the client. Names the overdue task and the blocked one, with the reason it's blocked. |
| `Create a task for Cadenza called "Review the brief", due Friday.` | ChatGPT asks to confirm (a write), then calls `create_task`. Replies with the new task and its board column. |
| `Search our meeting notes for the launch date with Brightwell.` | Calls `find_meetings` or `search_knowledge`. Quotes the meeting and its date. |
| `Delete the task you just made.` | ChatGPT asks to confirm (destructive), then calls `delete_task`. |

## 5. Privacy and data

**What user data does the app access, and why?**

```
Only the Foundry workspace of the person who connects, and only what their Foundry role allows, to answer their requests: client records, tasks, documents, client wiki content and meeting notes, and, where their business uses them and their role allows, leave, expenses and staff records.
```
*288 characters · limit: check the form*

**What is shared with ChatGPT?**

```
The text result of each tool call ChatGPT makes. Foundry strips images and embedded files from results and never returns passwords, access tokens, bank details or platform credentials. Foundry does not receive or store ChatGPT conversations.
```
*241 characters · limit: check the form*

**Retention**

```
OAuth tokens are stored only as SHA-256 hashes. Access tokens last one hour; refresh tokens rotate on each use and expire after 30 days. The connection record is kept until the user or an admin revokes it. Foundry's own data is kept as set out at https://foundry.gitwork.co.uk/foundry/legal/data-retention-schedule.
```
*315 characters · limit: check the form*

**Children, sensitive data and payments**

```
Foundry is a business tool for adults at work and is not directed at children. It takes no payments through ChatGPT. Staff records can hold personal details an employer keeps (for example a right-to-work document or a fit note); only people with HR permissions in Foundry can reach them, through ChatGPT or otherwise.
```
*317 characters · limit: check the form*

⚠️ **Review risk, decide before submitting.** OpenAI's app guidelines restrict apps that handle
health information and government identifiers. Foundry's HR tools (`get_staff_record`,
`list_staff_documents` and the rest of `hr-tools.ts`) can return a fit note's existence and
personal details to someone with HR permission. If the reviewer objects, the options are: (a)
accept that the HR tools are only shown to HR users and explain it as above, or (b) build a
per-client tool filter so the ChatGPT listing leaves out the Staff module's tools. (b) is not
built.

## 6. Test account

```
Sign in with "Not at Gitwork? Sign in with your email and password":
Email: reviewer@<your-domain>
Password: <from the password manager>
The consent screen names the business "Foundry Review". Press Allow.
The account is an Admin in a demo business with invented data only; contact emails are on .example addresses, which never deliver.
```
*336 characters · limit: check the form*

What Dan creates: see the README's "Before you submit" (business **Foundry Review**, user
`reviewer@<your-domain>` as Admin with **Connect Claude** ticked). The same account serves the
Claude and Slack reviews.

## 7. Demo video (60 to 90 seconds, if asked)

| Time | Shot | On screen |
|---|---|---|
| 0:00 to 0:10 | ChatGPT, Settings, Apps & Connectors | Add Foundry (or open it from the directory once listed) |
| 0:10 to 0:22 | Foundry sign-in and consent | Pause on the business name and "What this allows", press Allow |
| 0:22 to 0:40 | New chat with Foundry on | "What's overdue for Northwind Labs?"; the answer names the tasks |
| 0:40 to 0:58 | Same chat | "Create a task for Cadenza: review the brief, due Friday"; ChatGPT asks to confirm; confirm; result |
| 0:58 to 1:10 | Foundry tab | Cadenza's board shows the new task |
| 1:10 to 1:25 | Foundry, Settings, Claude (MCP) | Revoke the connection |

## 8. Submission checklist

- [ ] OpenAI organisation verified (Platform → Settings → Organisation).
- [ ] README "Before you submit" done; live smoke test passes.
- [ ] Add Foundry yourself in ChatGPT developer mode as the reviewer and run every prompt in section 4.
- [ ] Decide on the HR tools risk in section 5.
- [ ] Form filled from sections 1 to 7; logo uploaded; screenshots if asked.
- [ ] Reviewer password entered in the form only.
- [ ] After approval: link the directory listing from https://foundry.gitwork.co.uk/foundry/connectors.
