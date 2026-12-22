# Listing Foundry in the marketplaces

Everything needed to submit Foundry to four directories, with every field written out to copy
and paste. Each platform has its own folder:

| Folder | Directory | What gets listed |
|---|---|---|
| [`claude/`](claude/listing.md) | Anthropic's Claude connectors directory | Foundry's MCP server (`/api/mcp`) |
| [`chatgpt/`](chatgpt/listing.md) | OpenAI's ChatGPT apps and connectors directory | The same MCP server |
| [`slack/`](slack/listing.md) | Slack Marketplace | The shared Foundry Slack app (`docs/slack-app-manifest.multi.json`) |
| [`google-workspace/`](google-workspace/listing.md) | Google Workspace Marketplace | Sign in with Google, Calendar and Drive (the `google-business` client, §273) |

Icons and banners for all four are in [`icons/`](icons/), made from `public/foundry-icon.png` and
`public/foundry-logo.svg` by `npx tsx scripts/marketplace-icons.ts`. Screenshots are in each
folder's `screenshots/`, made by `scripts/marketplace-screenshots.ts` (see the top of that file).

### Screenshots: what's here and what to take by hand

Captured from a local Foundry with the invented Demo Co data (December 2026):

| Folder | Captured | Still to take |
|---|---|---|
| `claude/screenshots/` | consent screen, connectors page | optional: Claude answering from Foundry (take in claude.ai once connected) |
| `chatgpt/screenshots/` | consent screen, connectors page | optional: ChatGPT answering from Foundry |
| `slack/screenshots/` (1600×1000) | support page | HQ, a client page, Settings → Integrations, and a standup card in Slack |
| `google-workspace/screenshots/` (1280×800) | support page | HQ (with the calendar card), a client page, a document, Settings → Integrations |

The in-app screens could not be captured here: under `next dev` the server restarts itself for
memory every few pages and the app pages come back blank, and a production build wasn't
allowed on this machine. To take them, sign in to the **Foundry Review** business on production
at the size in the table (browser window, device pixel ratio 1), or run the script against a
local `next start`:

```bash
npx tsx scripts/marketplace-screenshots.ts --base http://localhost:3000
```

Use only the Foundry Review business (invented data), never Gitwork's or a customer's.

The public pages every listing points at:

| Page | URL |
|---|---|
| Website | https://foundry.gitwork.co.uk |
| Support | https://foundry.gitwork.co.uk/foundry/support |
| Using Foundry in Claude and ChatGPT | https://foundry.gitwork.co.uk/foundry/connectors |
| Privacy notice | https://foundry.gitwork.co.uk/foundry/legal/privacy-notice |
| Terms of service | https://foundry.gitwork.co.uk/foundry/legal/terms-of-service |
| Data processing agreement | https://foundry.gitwork.co.uk/foundry/legal/data-processing-agreement |
| Subprocessors | https://foundry.gitwork.co.uk/foundry/legal/subprocessors |
| Security overview | https://foundry.gitwork.co.uk/foundry/legal/security-overview |
| Data retention | https://foundry.gitwork.co.uk/foundry/legal/data-retention-schedule |
| AI transparency | https://foundry.gitwork.co.uk/foundry/legal/ai-transparency |
| MCP server | https://foundry.gitwork.co.uk/api/mcp |

## The order to submit in

1. **Claude** first. It needs the least: a working MCP server with OAuth (done), tool
   annotations (done, §426), a privacy policy and a test account. Review is usually the
   quickest of the four.
2. **ChatGPT** next. Same server, same test account, much the same answers. Do it straight
   after Claude while the answers are fresh.
3. **Slack** third. The app already works for other businesses (Add to Slack, §273); the listing
   adds a security questionnaire, a scope-by-scope justification and Slack's own review of the
   install flow, which takes a few weeks.
4. **Google Workspace** last. It needs Google's OAuth verification of the `google-business`
   client first (brand verification for sign-in, Calendar and `drive.file`; a CASA security
   assessment as well if Gmail or full Drive is ever listed), and only then the Marketplace
   listing. Allow 4 to 8 weeks.

## Before you submit anything

Do these once; every listing needs them.

- [ ] **Legal pages reviewed and live.** Proof the twelve pages under `/foundry/legal/` and
      check each URL in the table above opens. The privacy notice must say how Google user
      data is used (the "Limited Use" paragraph in
      [`docs/setup/google-oauth.md`](../setup/google-oauth.md) §3) and how AI providers are used.
- [ ] **Support email.** Decide which address reviewers and customers write to. Set it on the
      server as `FOUNDRY_SUPPORT_EMAIL` (GitHub secret, then run the deploy) if it isn't
      `hello@gitwork.co.uk`; the support page reads it. Make sure someone reads it daily while
      reviews are open.
- [ ] **A demo business for reviewers.** On production, create a business called **Foundry
      Review** (the public sign-up at `/signup`, or the platform console in Settings → Labs → Platform), with every
      module on, three or four invented clients, some tasks, one document and one Pulse scan.
      Never give reviewers access to Gitwork or a customer's business.
- [ ] **Test accounts.** In Foundry Review, invite two people with password sign-in:
  - `reviewer@<your-domain>` as **Admin**, with **Connect Claude** ticked (Settings → People &
    access → Access). Used by the Claude, ChatGPT and Slack reviewers.
  - `reviewer-google@<your-domain>` on a Google Workspace account you control, for the Google
    reviewers (they sign in with Google).
  Use a long random password for each and keep it in the password manager; it goes into the
  review forms only, never into this repo.
- [ ] **Switch the MCP connection on** (Settings → Claude (MCP), Super Admin).
- [ ] **Run the live smoke test** against production, signed in as the reviewer account:
      `npx tsx scripts/oauth-smoke.ts --live https://foundry.gitwork.co.uk --open`. It
      registers a client, signs in, lists the tools, checks every tool has its annotations, then
      revokes the connection. All lines must be ✓.
- [ ] **Off-site backups configured** (`BACKUP_S3_*` and `BACKUP_ENCRYPTION_KEY`, §144). The
      security answers say backups are encrypted and off-site; make that true before you send
      them.
- [ ] **Demo video recorded** for each platform (scripts are in each listing). Upload to
      YouTube as **Unlisted**.

## What Dan does, platform by platform

The full step list is at the end of each `listing.md` ("Submission checklist"). In short:

| Platform | Where | Dan's steps |
|---|---|---|
| Claude | Anthropic's connector directory submission form (linked from the Claude help centre: "Submit your MCP server") | Fill the form from `claude/listing.md`, give the reviewer account, attach the video link, submit. Answer the reviewer by email. |
| ChatGPT | OpenAI Platform dashboard → Apps (needs a verified OpenAI organisation) | Verify the organisation, create the app with the MCP URL, paste the listing, add the reviewer account and test prompts, submit for review. |
| Slack | api.slack.com/apps → Foundry (shared app) → Manage Distribution → Submit to Slack Marketplace | Paste the manifest if it changed, upload icon and screenshots, fill the listing and the security questionnaire from `slack/listing.md`, give the reviewer account and install steps, submit. |
| Google Workspace | Google Cloud console → the Foundry project → Google Auth Platform (verification), then APIs & Services → Google Workspace Marketplace SDK | Finish OAuth verification first (`docs/setup/google-oauth.md`), then fill the Marketplace SDK App Configuration and Store Listing from `google-workspace/listing.md`, and publish. |

## House style for the copy

Plain British English, short sentences, no hype words, no em dashes. Two directories prefer US
spelling in their own interface, but neither requires it in a listing; the copy here stays
British. Each block has its character count against the platform's limit. Limits marked
"check the form" are from the platform's documentation as best known in December 2026 and
should be confirmed on the form itself, which counts for you.

## Keeping it true

Every claim in these listings comes from the code or `CLAUDE.md`. If a feature, a scope or a
data practice changes, update the listing in the same PR, and resubmit where the platform needs
it (Slack and Google both re-review on a scope change).
