# Claude connectors directory: Foundry

What to paste into Anthropic's connector directory submission. Foundry is a **remote MCP
server** (Streamable HTTP, JSON responses, no SSE) with OAuth 2.1 sign-in, so it works in Claude
on the web, Claude Desktop, the mobile apps and Claude Code from one URL.

Where: the "Submit a remote MCP server" form linked from Claude's help centre (search "connectors
directory"). The form's exact fields change; the blocks below cover everything it has asked for.
Limits marked **check the form** are not published; the form shows a counter.

## 1. Basics

**Server name**

```
Foundry
```
*7 characters · limit: check the form*

**Server URL**

```
https://foundry.gitwork.co.uk/api/mcp
```
*37 characters · limit: check the form*

**Transport and authentication**

```
Streamable HTTP (stateless JSON, POST only). OAuth 2.1 authorisation code with PKCE (S256), dynamic client registration (RFC 7591), protected resource metadata (RFC 9728) at /.well-known/oauth-protected-resource, authorisation server metadata (RFC 8414) at /.well-known/oauth-authorization-server. Public clients only; scope "mcp".
```
*331 characters · limit: check the form*

**Company / developer**

```
Gitwork Group Ltd (Company No. 15756347, registered in England and Wales)
```
*73 characters · limit: check the form*

**Website**

```
https://foundry.gitwork.co.uk
```
*29 characters · limit: check the form*

**Category** (pick the closest the form offers)

```
Productivity / Project management
```
*33 characters · limit: check the form*

## 2. Descriptions

**Tagline**

```
Your agency's clients, tasks and documents, in Claude.
```
*54 / 80 characters*

**Short description**

```
Work in your Foundry workspace from Claude: find clients, plan and update tasks, write and send documents, and search meeting notes, all with your own permissions.
```
*163 / 200 characters*

**Long description**

```
Foundry is a workspace for agencies and service businesses: clients, projects, tasks, documents, client wikis, meeting notes and team admin in one place. This connector lets Claude work in your Foundry workspace as you.

Ask Claude what is late for a client, draft and send a proposal, move tasks on the board, add a release note to a client's changelog, or search everything Foundry knows about a client, including meeting notes. Claude sees only what you can see when you sign in to Foundry yourself, and only in the business you approved.

Every tool is annotated: reads are marked read-only, deletions and overwrites are marked destructive, and the few tools that reach outside Foundry (emailing someone a document to sign, posting a release note to your Slack, scanning a website) are marked as such, so Claude asks before it changes anything.

Sign-in uses OAuth. Your Foundry password is never shared with Claude, and you can revoke the connection at any time in Foundry under Settings, Claude (MCP).
```
*1007 characters · limit: check the form*

## 3. What it does

**Example prompts** (the form asks for at least three)

```
What's overdue or blocked for Northwind Labs this week?
```
*55 characters · limit: check the form*

```
Draft a proposal for Cadenza's app rebuild from our last two calls, then share it with me as a link.
```
*100 characters · limit: check the form*

```
Move every task in Fairway Nine's "Ready for QA" column to Done and add a changelog entry for version 2.4.
```
*106 characters · limit: check the form*

```
Search our meeting notes for what we agreed with Brightwell about the launch date.
```
*82 characters · limit: check the form*

**Tools summary**

```
284 tools across clients, tasks and plans, documents, client wikis, meeting notes and knowledge search, leave and staff records, and Pulse production-readiness scans. A business sees only the tools for the parts of Foundry it uses. 103 tools are read-only, 65 only add (create, comment, run), and 116 change or delete existing records and are marked destructive. 25 reach outside Foundry and are marked open-world. Every tool has a title, readOnlyHint, destructiveHint, idempotentHint and openWorldHint.
```
*503 characters · limit: check the form*

**Prompts and resources**

```
Prompts: a business's saved Starters (reusable prompts) are offered as MCP prompts to the people allowed to use them. No resources.
```
*131 characters · limit: check the form*

## 4. Links

| Field | Value |
|---|---|
| Documentation | https://foundry.gitwork.co.uk/foundry/connectors |
| Privacy policy | https://foundry.gitwork.co.uk/foundry/legal/privacy-notice |
| Terms of service | https://foundry.gitwork.co.uk/foundry/legal/terms-of-service |
| Data processing agreement | https://foundry.gitwork.co.uk/foundry/legal/data-processing-agreement |
| AI transparency | https://foundry.gitwork.co.uk/foundry/legal/ai-transparency |
| Support | https://foundry.gitwork.co.uk/foundry/support |
| Support email | the address set as `FOUNDRY_SUPPORT_EMAIL` (default `hello@gitwork.co.uk`) |
| Logo | `docs/marketplaces/icons/foundry-icon-512.png` |

## 5. Data handling and security

**What data does the connector access?**

```
Only the Foundry workspace of the person who connects, and only what their Foundry role allows: client records, tasks, documents, client wiki content, meeting notes, and (where their business uses them and their role allows) leave, expenses and staff records. Every request is checked against the person's current membership and permissions; a removed or archived member's connection stops working at once.
```
*406 characters · limit: check the form*

**What is sent to Claude?**

```
The result of each tool call Claude makes, as text, so Claude can answer. Foundry strips images and embedded files from results, and never returns passwords, access tokens, bank details or platform credentials. Foundry does not receive or store the user's Claude conversations.
```
*277 characters · limit: check the form*

**Storage and retention**

```
Foundry stores OAuth tokens as SHA-256 hashes, never in plain text. Access tokens last one hour; refresh tokens rotate on each use and expire after 30 days. A connection record (who connected, which client, when) is kept until the user or an admin revokes it. Foundry's own data is kept as set out in its data retention schedule.
```
*329 characters · limit: check the form*

**Hosting and security**

```
Hosted in the UK on a virtual private server (Fasthosts), with the database on the same private network and never exposed to the internet. TLS for all traffic to and from Foundry. Sensitive fields (bank details, third-party tokens) are encrypted with AES-256-GCM. Each business's data is separated by workspace on every query, with an automated isolation test suite. Rate limit: 120 requests a minute per connection. Every change made through the connector is recorded in Foundry under the person who made it.
```
*509 characters · limit: check the form*

**Does the server use AI itself?**

```
Most tools do not. A few tools ask Foundry's assistant (Dispatch) for an answer or a draft, using the AI provider and key the business has set in Foundry's settings; these are named in their descriptions (ask_dispatch, draft_update, draft_task_with_dispatch, run_dispatch_test).
```
*278 characters · limit: check the form*

## 6. Reviewer notes and test account

**Test account instructions** (paste into the form; fill in the password from the password
manager, never commit it)

```
1. In Claude, add a custom connector with the URL https://foundry.gitwork.co.uk/api/mcp and press Connect.
2. Foundry's sign-in page opens. Press "Not at Gitwork? Sign in with your email and password" and sign in as:
   Email: reviewer@<your-domain>
   Password: <from the password manager>
3. The consent screen names the business "Foundry Review". Press Allow.
4. Try: "List my clients", "What's overdue for Northwind Labs?", "Create a task for Cadenza called Review the brief, due Friday", "Search the meeting notes for launch date".
The account is an Admin in a demo business with invented data only. Nothing you do there reaches a real customer. Emails to the invented contacts go to .example addresses, which never deliver.
```
*729 characters · limit: check the form*

**What Dan creates for this** (see the README's "Before you submit"):

- Business **Foundry Review**, every module on, with invented clients named Northwind Labs,
  Cadenza, Fairway Nine and Brightwell, a few tasks each (one overdue, one blocked), one
  proposal, two summarised meetings and one Pulse scan. Every contact email on `.example`.
- User `reviewer@<your-domain>`, role **Admin**, **Connect Claude** ticked, password sign-in.

## 7. Demo video (60 to 90 seconds)

Screen recording of Claude on the web, 1280×800 or larger. No narration needed; captions as
on-screen text are fine.

| Time | Shot | On screen |
|---|---|---|
| 0:00 to 0:08 | Claude settings, Connectors, Add custom connector | Type the name Foundry and paste the URL |
| 0:08 to 0:20 | Foundry's sign-in, then the consent screen | Pause two seconds on "What this allows" and the business name, press Allow |
| 0:20 to 0:35 | New chat, switch Foundry on in the tools menu | Ask "What's overdue for Northwind Labs?"; show the answer with task names |
| 0:35 to 0:50 | Same chat | Ask "Create a task for Cadenza: review the brief, due Friday"; show Claude asking to confirm (a write), approve, show the result |
| 0:50 to 1:05 | Foundry in another tab | Open Cadenza's board and show the new task |
| 1:05 to 1:20 | Foundry, Settings, Claude (MCP) | Show the connection listed, press Revoke; back in Claude, a request now asks to reconnect |

## 8. Submission checklist

- [ ] Everything in the README's "Before you submit" is done.
- [ ] `npx tsx scripts/oauth-smoke.ts --live https://foundry.gitwork.co.uk --open` passes, signed in as the reviewer.
- [ ] Connect from claude.ai yourself as the reviewer and run the four example prompts.
- [ ] Video uploaded as Unlisted on YouTube.
- [ ] Form filled from sections 1 to 7; logo uploaded.
- [ ] Reviewer password entered in the form only.
- [ ] After approval: add the directory link to https://foundry.gitwork.co.uk/foundry/connectors.
