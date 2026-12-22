# Set up the Foundry Slack app (for every business)

Other businesses connect Slack by clicking **Add to Slack** in Foundry. That button needs one
Slack app, owned by Gitwork, that any Slack workspace can install. This guide creates it. It takes
about 15 minutes, and you only do it once.

**Gitwork is not affected.** Gitwork keeps its own existing app ("Foundry by Gitwork") and its
pasted token. This is a second, separate app.

## What you need
- A Slack account that can create apps (any workspace works; Gitwork's is fine).
- Access to the GitHub repo's **Settings → Secrets and variables → Actions**.

## 1. Create the app from the manifest
1. Go to https://api.slack.com/apps and click **Create New App**.
2. Choose **From a manifest**.
3. Pick the **Gitwork** workspace as the development workspace. This only decides where you
   manage the app; other businesses can still install it.
4. Choose the **JSON** tab, delete what is there, and paste the whole of
   [`docs/slack-app-manifest.multi.json`](../slack-app-manifest.multi.json).
5. Click **Next**, check the summary, then **Create**.

Every field (name, description, scopes, event URL, interactivity URL, `/desk` command and the
OAuth redirect URL) is already filled in by the manifest.

## 2. Add the icon and colours
On **Basic Information → Display Information**:

| Field | Value |
|---|---|
| App name | Foundry |
| Short description | Already filled in |
| App icon | Upload `public/foundry-icon.png` from the repo (512×512 or larger) |
| Background colour | `#1D4ED8` |

Click **Save Changes**.

## 3. Turn on public distribution
This is what lets any Slack workspace install the app.
1. Go to **Manage Distribution** in the left menu.
2. Under **Share Your App with Other Workspaces**, tick every item in the checklist. The manifest
   has already done each one. If "Remove Hard Coded Information" asks, confirm there is none.
3. Click **Activate Public Distribution**.

You do **not** need to list the app in the Slack Marketplace for this. An unlisted, distributed
app can be installed by anyone who clicks Add to Slack in Foundry. (Marketplace listing is
optional; see step 6.)

## 4. Copy the three keys into GitHub
On **Basic Information → App Credentials**, copy these into GitHub (repo **Settings → Secrets and
variables → Actions → New repository secret**):

| Slack field | GitHub secret name |
|---|---|
| Client ID | `SLACK_CLIENT_ID` |
| Client Secret | `SLACK_CLIENT_SECRET` |
| Signing Secret | `SLACK_SIGNING_SECRET` |

Then run the deploy: GitHub → **Actions → Build, Push & Deploy → Run workflow** on `main`. The
deploy copies the three keys onto the server.

## 5. Check it works
1. In a test business (not Gitwork), open **Settings → Integrations**. On the **Slack** card,
   click **Connect**.
2. Pick a Slack workspace you own and click **Allow**.
3. You land back in Foundry with the card saying "Connected to <your Slack>'s Slack". Once
   Foundry posts to channels it adds "· 3 channels".
4. In that Slack workspace, invite the bot to a channel (`/invite @Foundry`) and mention it. It
   should answer.

If the Slack card says **Not available yet**, step 4 hasn't reached the server: check the three
secrets and re-run the deploy.

To disconnect, click **Disconnect** on the card and confirm. If someone removes the app from inside
Slack instead, the card says "Needs reconnecting" and the business's Super Admins get one alert;
**Reconnect** on the card puts it back.

## 6. Optional: list it in the Slack Marketplace
Only worth it once you want businesses to find Foundry from inside Slack. Slack reviews every
listing (usually 2 to 6 weeks). Go to **Manage Distribution → Submit to Slack Marketplace** and
use these answers:

| Field | Answer |
|---|---|
| App name | Foundry |
| Tagline | Projects, clients and delivery, answered in Slack |
| Category | Project Management (secondary: Productivity) |
| Description | Use the long description from the manifest |
| Privacy policy URL | https://gitwork.co.uk/privacy |
| Terms of service URL | https://gitwork.co.uk/terms |
| Support URL | https://gitwork.co.uk |
| Support email | hello@gitwork.co.uk |
| Landing page | https://foundry.gitwork.co.uk |
| Pricing | Paid, with a 14-day free trial |
| Installation URL | https://foundry.gitwork.co.uk/app/settings/integrations |
| Screenshots | 3 to 5 at 1600×1000: a standup card, a client channel, a Dispatch answer, `/desk` |

**Scope justifications** (Slack asks for one per scope):

| Scope | Why Foundry needs it |
|---|---|
| `app_mentions:read` | To answer when someone mentions @Foundry |
| `chat:write`, `chat:write.public`, `chat:write.customize` | To post standups, roll-ups, alerts and answers, including in channels the bot has not joined |
| `channels:read`, `groups:read` | To list channels so the customer can choose where Foundry posts |
| `channels:history`, `groups:history` | To read the thread a question was asked in, so answers follow the conversation |
| `channels:manage`, `groups:write` | To create a channel for each new client when the customer asks |
| `im:history`, `im:read`, `im:write` | To answer direct messages to the app |
| `users:read`, `users:read.email` | To match Slack users to the people in the customer's Foundry workspace |
| `team:read` | To show which Slack workspace is connected |
| `conversations.connect:write`, `conversations.connect:manage` | To invite the customer's own clients to a shared client channel when asked |
| `commands` | For the `/desk` command |

**Data handling answers:** Foundry stores the bot token encrypted, per customer. It reads only
channels the bot is in, plus direct messages to it. For a client's internal channel linked to
that client in Foundry, it indexes the last 90 days of message text so the assistant can search
it (§373), and removes it when the channel is unlinked or Slack is disconnected. It never shares
data between customers. Data is hosted in the UK. The full answers for the Marketplace review are
in [`docs/marketplaces/slack/listing.md`](../marketplaces/slack/listing.md).

## Later changes
Change scopes or URLs in `src/lib/slack-manifest.ts` (each scope with its reason), run
`npx tsx scripts/slack-manifest.ts --write` to regenerate `docs/slack-app-manifest*.json` (a test
fails if they differ), merge, then paste the new manifest
into **App Manifest** in the Slack app settings. ⚠️ New scopes only reach a business after it
reinstalls (clicks Add to Slack again); Slack never adds scopes to an existing token.
