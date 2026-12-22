# Slack Marketplace: Foundry

What to paste into the Slack Marketplace submission for the **shared** Foundry app, the one every
business other than Gitwork installs with Add to Slack (§273). Gitwork's own app ("Foundry by
Gitwork") is separate and is not listed.

Where: https://api.slack.com/apps → **Foundry** → **Manage Distribution** → **Submit to Slack
Marketplace**. Public distribution must already be on ([`docs/setup/slack-app.md`](../../setup/slack-app.md)
step 3). Limits marked **check the form** are not published; the form shows a counter.

## 0. The manifest

The app's settings come from the manifest. Print it for production and paste it into **App
Manifest** (JSON tab) if anything changed:

```bash
npx tsx scripts/slack-manifest.ts > /tmp/foundry-slack.json
```

`docs/slack-app-manifest.multi.json` is that output, and a test fails if they differ. Every URL
in it comes from the base URL, so there is nothing hard-coded for Slack's "Remove hard-coded
information" check.

## 1. Listing

**App name**

```
Foundry
```
*7 / 35 characters*

**Short description** (also the manifest's `description`)

```
Your Foundry workspace in Slack: daily updates, client channels and an assistant that answers from your own records.
```
*116 / 140 characters*

**Long description** (also the manifest's `long_description`)

```
Foundry is a project and delivery workspace for agencies and service businesses. This app connects your Foundry workspace to your Slack workspace.

• Daily standups and roll-ups posted as rich cards, with buttons to mark tasks done or add a comment.
• Client channels created for you when a new client is added in Foundry.
• Mention @Foundry in a channel, or send it a direct message, to ask about your clients, projects and tasks. It answers only from your own Foundry workspace, and says plainly when it could not confirm something.
• /desk adds a reminder to your list, or a teammate's.

Foundry only reads messages in channels it has been added to, and in direct messages to the app. Nothing from your Slack workspace is shared with any other Foundry customer.
```
*764 / 4000 characters*

**Tagline** (if asked)

```
Projects, clients and delivery, answered in Slack
```
*49 characters · limit: check the form*

**Categories**

```
Project Management; Productivity
```
*32 characters · limit: check the form*

**Background colour**

```
#1D4ED8
```
*7 / 7 characters*

**Search keywords** (if asked)

```
agency, client delivery, projects, tasks, standup, client portal, proposals, project management
```
*95 characters · limit: check the form*

**Icon:** `docs/marketplaces/icons/foundry-icon-512.png` (Slack wants 512×512 to 2000×2000).

**Screenshots:** `docs/marketplaces/slack/screenshots/` (1600×1000). Slack shows the first one
largest; keep the order. Add one of a standup card in Slack itself (taken from the Foundry Review
Slack workspace once installed), since only Foundry-side screens can be captured automatically.

## 2. Links

| Field | Value |
|---|---|
| Landing page | https://foundry.gitwork.co.uk/foundry/support |
| Installation URL | https://foundry.gitwork.co.uk/app/settings/integrations |
| Support page | https://foundry.gitwork.co.uk/foundry/support |
| Support email | the address set as `FOUNDRY_SUPPORT_EMAIL` (default `hello@gitwork.co.uk`) |
| Privacy policy | https://foundry.gitwork.co.uk/foundry/legal/privacy-notice |
| Terms of service | https://foundry.gitwork.co.uk/foundry/legal/terms-of-service |
| Pricing | Paid, with a free trial (check this matches the live plans before submitting) |

⚠️ **Installation URL, check the form.** Add to Slack starts in Foundry, because the app must know
which Foundry business to connect: an admin signs in, opens Settings → Integrations and presses
**Add to Slack**, which goes straight to Slack's OAuth screen. If Slack's reviewers insist the
installation URL itself must open Slack's OAuth page, the fix is a public route that sends a
signed-out visitor to sign in first and then on to `/api/integrations/slack/install`; it is not
built yet (today that API route answers 401 to a signed-out visitor).

## 3. Scopes and why each is needed

Slack asks for one reason per scope. The reasons live in code next to the scopes
(`SHARED_APP_SCOPES` in `src/lib/slack-manifest.ts`), so the install, the manifest and this list
can't drift.

| Scope | Why Foundry needs it |
|---|---|
| `app_mentions:read` | To answer when someone mentions @Foundry in a channel. |
| `chat:write` | To post daily standups, roll-ups, alerts and Foundry's answers. |
| `chat:write.public` | To post the daily update to the channel the customer picks in Foundry without first inviting the bot. |
| `chat:write.customize` | To post as "Foundry" with Foundry's icon, so updates are recognisable in busy channels. |
| `channels:read` | To list public channels so the customer can choose where Foundry posts. |
| `channels:history` | To read the thread a question was asked in, and a client's own internal channel when it is linked to that client in Foundry, so answers follow the conversation. |
| `channels:manage` | To create a channel for a new client, when the customer asks for one in Foundry. |
| `groups:read` | To list private channels the bot has been added to, for the same choice. |
| `groups:history` | As channels:history, for private client channels the bot has been added to. |
| `groups:write` | To create a private internal channel for a new client and invite its team. |
| `im:history` | To read direct messages sent to the Foundry app, so it can answer them. |
| `im:read` | To know which direct message conversations belong to the app. |
| `im:write` | To send a person their own reminders and answers by direct message. |
| `users:read` | To show names in updates and match Slack users to people in Foundry. |
| `users:read.email` | To match a Slack user to their Foundry account by email, so the assistant answers only with what that person may see. |
| `team:read` | To show which Slack workspace is connected in Foundry's settings. |
| `conversations.connect:write` | To invite the customer's own client to a shared Slack Connect channel, when the customer asks. |
| `conversations.connect:manage` | To accept and manage that Slack Connect invitation. |
| `commands` | For the /desk slash command. |

**Events:** `app_mention`, `message.channels`, `message.groups`, `message.im`,
`app_uninstalled`, `tokens_revoked`. **Interactivity:** buttons on standup cards (mark done, add
comment) and the assistant's confirm and cancel buttons.

## 4. Data handling and security answers

Every answer below is true of the code today. Where something is Dan's to confirm, it says so.

**Where is data stored?**

```
In the United Kingdom, on Foundry's own server (a Fasthosts virtual private server) with a PostgreSQL database on the same private network, not exposed to the internet.
```
*168 characters · limit: check the form*

**What Slack data does the app store, and for how long?**

```
The bot token (encrypted with AES-256-GCM), the Slack workspace's id and name, and the bot's user id, until the app is uninstalled or disconnected. A reference to each message Foundry posts (channel and timestamp) so it can update it. For a client's internal channel that the customer has linked to that client in Foundry, the text of its messages from the last 90 days is indexed so the assistant can search it; it is removed when the channel is unlinked or Slack is disconnected. Questions asked of the assistant and its answers are kept in the asker's chat history in Foundry and deleted 90 days after the chat was last used.
```
*628 characters · limit: check the form*

**What happens when the app is uninstalled?**

```
Slack sends app_uninstalled (or tokens_revoked). Foundry deletes the bot token, team id and bot id for that business at once, marks the connection disconnected, and records it in the business's audit log. Indexed Slack text is removed on the next index run, within ten minutes.
```
*277 characters · limit: check the form*

**Encryption**

```
In transit: TLS for all traffic to and from Foundry, and to Slack's API. At rest: Slack tokens and other third-party credentials are encrypted with AES-256-GCM; Foundry's own OAuth tokens are stored only as SHA-256 hashes. Request signatures from Slack are verified on every event, command and interaction.
```
*306 characters · limit: check the form*

**Is customer data shared between customers?**

```
No. Each business is a separate workspace in Foundry, every query is scoped to it, and an automated test suite checks that one business can't read another's data. A Slack workspace can be connected to only one Foundry business.
```
*227 characters · limit: check the form*

**Who can see the data at the vendor?**

```
Named Gitwork administrators, for support and operations only. Access to the server is by SSH key.
```
*98 characters · limit: check the form*

**AI and large language models**

```
When someone asks @Foundry a question, the question, the thread it was asked in and the relevant Foundry records are sent to the AI provider the customer's business has set up in Foundry (for example Anthropic or OpenAI) to write the answer. Slack data is never used to train any model, by Foundry or, under their API terms, by those providers.
```
*344 characters · limit: check the form*

**Single sign-on and admin controls**

```
People sign in to Foundry with Google or with email and password. An admin connects and disconnects Slack in Settings, Integrations, and chooses which channels Foundry posts in. Roles and per-person permissions decide what each person, and the assistant acting for them, can see.
```
*279 characters · limit: check the form*

**Penetration testing and certifications** (Dan to confirm)

```
No independent certification (SOC 2, ISO 27001) yet. Security is checked continuously in CI (type checks, tests, dependency audit that fails on high-severity production advisories) and by Foundry's own Pulse production-readiness scanner.
```
*237 characters · limit: check the form*

**Data subject requests and deletion**

```
Through https://foundry.gitwork.co.uk/foundry/legal/privacy-request, or by email to support. A business can be deleted with all its data by Gitwork on request.
```
*159 characters · limit: check the form*

⚠️ **Review risk, decide before submitting: Slack's API terms on storing messages.** Slack's API
terms (updated 2025) limit how long apps may store message data and forbid using it to train
models, and Slack has tightened `conversations.history` limits for apps not in the Marketplace.
Foundry's knowledge index stores up to 90 days of a linked client channel's text (§373,
`src/server/knowledge/slack.ts`). Read the current terms' sections on data storage and AI before
submitting; if they rule this out for Marketplace apps, switch the Slack source off for
businesses on the shared app (Dispatch can still read a thread live when asked) and change the
"What Slack data does the app store" answer above.

## 5. Reviewer notes and test plan

```
Foundry is a paid web app for agencies. To test, use the account below in our demo business, which has invented data only.

1. Go to https://foundry.gitwork.co.uk/app/settings/integrations and sign in with "Not at Gitwork? Sign in with your email and password":
   Email: reviewer@<your-domain>
   Password: <from the password manager>
2. Under Slack, press Add to Slack and allow it in your test Slack workspace. You return to Foundry with Slack shown as connected.
3. In Slack, invite the bot to a channel (/invite @Foundry) and ask: "@Foundry what's overdue for Northwind Labs?" It answers from the demo business and names its sources.
4. Send the app a direct message: "What's on my desk today?"
5. Type /desk Check the reviewer notes. It confirms the reminder; open Foundry's HQ to see it.
6. In Foundry, Settings, Integrations, choose a channel for the daily update. The next morning's standup posts there as a card with Mark done and Comment buttons.
7. Uninstall the app from Slack (Manage apps). Foundry shows Slack as disconnected within seconds.
```
*1056 characters · limit: check the form*

**What Dan creates for this:** the business **Foundry Review** and the user
`reviewer@<your-domain>` as **Admin** (README, "Before you submit"), plus a free Slack workspace
**Foundry Review** of your own, with the app installed, for your own screenshots. Slack's
reviewers use their own test Slack workspace.

## 6. Demo video (60 to 90 seconds, if asked)

| Time | Shot | On screen |
|---|---|---|
| 0:00 to 0:12 | Foundry, Settings, Integrations | Press Add to Slack; Slack's OAuth screen lists the permissions; Allow |
| 0:12 to 0:20 | Back in Foundry | Slack shown as connected, naming the Slack workspace |
| 0:20 to 0:40 | Slack channel | "@Foundry what's overdue for Northwind Labs?"; the answer with its sources |
| 0:40 to 0:55 | Slack | The morning standup card; press Mark done on a task |
| 0:55 to 1:05 | Slack | `/desk Call Cadenza about the brief`; the confirmation |
| 1:05 to 1:20 | Slack, Manage apps | Remove Foundry; Foundry's Settings now shows Slack disconnected |

## 7. Submission checklist

- [ ] README "Before you submit" done.
- [ ] Public distribution active; the manifest pasted from `scripts/slack-manifest.ts` output.
- [ ] Decide on the Slack API terms risk in section 4.
- [ ] Decide on the installation URL in section 2.
- [ ] Icon (512) uploaded; screenshots uploaded in order; one Slack-side screenshot added.
- [ ] Listing, links, scopes and security answers pasted from sections 1 to 4.
- [ ] Test plan and reviewer account pasted (password in the form only).
- [ ] Install the app yourself into a second Slack workspace from the listing preview, run the test plan, uninstall, and check Foundry shows it disconnected.
- [ ] Submit. Slack replies by email; review usually takes a few weeks.
