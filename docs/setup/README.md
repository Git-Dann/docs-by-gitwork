# Setting up outside services for other businesses

One-off steps Dan does so that businesses other than Gitwork can connect their own services and
pay. Each guide has every field already filled in. **None of them changes anything for Gitwork.**

| Guide | What it unlocks | Who does it | Time |
|---|---|---|---|
| [`slack-app.md`](slack-app.md) | "Add to Slack" for every business | Dan, once | 15 min |
| [`google-oauth.md`](google-oauth.md) | Google sign-in, Calendar and Drive backups; later Gmail and Scribe | Dan, once (+ Google review) | 30 min + 2 to 5 days |
| [`stripe.md`](stripe.md) | Billing, and the public sign-up page | Dan, once | 30 min |
| [`github.md`](github.md) | GitHub reading for a business | Each business owner | 5 min |
| [`app-store.md`](app-store.md) | The iOS app for other businesses | Dan, on a Mac | 1 hour + Apple review |
| [`trial-run.md`](trial-run.md) | End-to-end test as a new business | Dan | 30 min |

Order that makes sense: Stripe (test mode) → trial run → Slack → Google → App Store → Stripe
live mode.

Until a guide is done, its card on **Settings → Integrations** says **Not available yet** and has
no button. Nothing errors.

## What a business sees (§424)
A business other than Gitwork gets one page, **Settings → Integrations**, with a card per service:
Slack, Google, Email sending, GitHub, Jira and AI. Each card says in plain words whether it is
connected, what Foundry uses it for, and has one button (Connect, Disconnect, Reconnect, or Not
available yet). The older detailed settings (webhooks, Slack channels, a business's own mail
server, an AI model per task) sit under **Advanced** below the cards. Gitwork keeps its old page.

The welcome page (`/app/welcome`) shows the same cards for its "Connect your tools" and "Turn on
AI" steps, and comes back to the welcome page after Slack or Google. HQ shows a **Getting set up**
checklist until every step is done or someone clicks **Hide this**.

If a business's Slack or GitHub stops working (the app was removed, or the token was revoked),
a daily check at 07:20 marks it **Needs reconnecting** and tells the business's Super Admins
once, in Foundry and by email, with a link to the card. They are told again only if it is
reconnected and then breaks again. Gitwork is never checked.
