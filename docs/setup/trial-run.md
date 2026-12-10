# Trial run: Foundry as a new business

Dan's end-to-end test of Foundry as another business sees it: sign up, set up, invite, connect,
work, lapse, pay, and check Gitwork is unchanged. About 30 minutes. Use a **private window** for
the new business and a normal window for Gitwork, so the two sessions never mix.

Production is `https://foundry.gitwork.co.uk`. Use an email address you can read that has no
Foundry account yet, for example `dan+trial1@<your own domain>` (not `@gitwork.co.uk`: Gitwork
addresses are refused at sign-up).

## Before you start

- **For the public sign-up:** Stripe in **test mode** set up as in [`stripe.md`](stripe.md), and
  `SIGNUP_ENABLED=1`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in GitHub secrets, then a
  deploy. Without them `/signup` is a 404. Create at least one plan in **Platform → Plans** and
  tick **Default for sign-ups**.
- **No Stripe yet?** Make the business from **Platform → Add business** instead (step 1b). Every
  step still works except 6 (billing).
- Slack and Google (step 4) only connect once [`slack-app.md`](slack-app.md) and
  [`google-oauth.md`](google-oauth.md) are done. Until then they should say "not set up yet".

## 1. Make the business

**1a. Public sign-up**

1. Open `https://foundry.gitwork.co.uk/signup`. Fill in a business name (say "Trial Bakery"),
   your name, the test email and a password.
2. You should see "Check your email". Open the email "Confirm your email to start Trial Bakery on
   Foundry" and click **Confirm and start your trial**.
3. On `/signup/verify`, enter the same password and click **Start my trial**.
4. You land on **`/app/welcome`**, titled "Welcome", with six numbered cards (`01 // WELCOME` to
   `06 // YOUR FIRST CLIENT`) and "1 of 6 done · Free trial until …" above them.
5. A second email arrives: "Welcome to Foundry: getting Trial Bakery set up", listing what to do
   first, with an **Open the welcome page** button and the trial's end date.

**1b. Or: Platform → Add business**

1. As Gitwork, open **Platform** (the console) → **Add business**. Give a name and the test email.
2. The owner gets "Your Foundry workspace for … is ready", with what to do first and a **Create
   your account** button.
3. Open it in the private window, set a name and password. You land on **`/app/welcome`**.

Either way, open **HQ** (`/app`): a "Getting started" card says **Finish setting up (n of 6)**
and links back to the welcome page.

## 2. Brand it

1. On `/app/welcome`, card **02 // YOUR BRAND**: type a business name, upload a logo and pick a
   colour (try `#0F766E`). Each saves on its own ("Saved").
2. Check the brand has reached:
   - **The app:** the sidebar logo, the tab title and favicon, and the buttons in your colour.
   - **A shared document:** in **Docs**, make a proposal, click **Share**, and open the `/docs/…`
     link in a third window. It shows your logo and name, and "Powered by Foundry" at the foot
     (switch that off in **Settings → Documents → Defaults → Branding** if you like). No Gitwork.
   - **An e-sign email:** send that proposal for signature to an address you can read. The email
     carries your name and mark and your small print, not Gitwork's.
3. The full set (dark logo, mark, favicon, legal details, email footer) is in **Settings →
   Documents → Defaults → Branding**.

## 3. Invite a second person

1. Card **03 // INVITE YOUR TEAM**: enter a second address you can read, choose **Admin**, click
   **Invite**. It shows "invite emailed" and the link with **Copy link**.
2. In another private window (or browser), open the emailed link. It says "Join Trial Bakery"
   and asks for a name and a password. Create the account.
3. That person lands on **HQ** (not the welcome page) and sees a **What you can see** panel:
   "You joined as Admin" and a card per product the business has. Dismiss it with the cross; it
   stays gone on that browser.
4. Back as the owner, card 03 now says **Done**, and **Settings → Team** lists them.

## 4. Connect Slack and Google

Card **04 // CONNECT YOUR TOOLS** links each one to `/app/settings/integrations`.

- **If `slack-app.md` is done:** in **Settings → Integrations**, click **Add to Slack**, choose a
  test Slack workspace and allow. Integrations shows Slack connected. Otherwise it says Slack
  "isn't set up on this server yet".
- **If `google-oauth.md` is done:** click **Connect Google**, sign in with a Google account and
  allow. Integrations shows Google connected. Otherwise it says Google is not set up yet.
- **GitHub** is optional (see [`github.md`](github.md)).

Card 04 turns **Done** once Slack, or anyone's Google, is connected.

## 5. A client and a proposal

1. Card **05 // TURN ON AI**: AI features are off until a key is added. Optionally add a test
   Anthropic key via **Add an AI key**; the card turns **Done**.
2. Card **06 // YOUR FIRST CLIENT**: click **Add a sample client**. "Sample · Northwind Bakery"
   appears, with one task on its board (open it from the link). Click **Remove sample client**;
   the client and its task are gone.
3. Type a real client name, click **Add client**, then **Open …**. The client page loads in Portal.
4. In **Docs**, make a proposal for that client, fill in a section and **Share** it. Open the link
   while signed out: it loads, branded.
5. When every card says **Done**, click **Done, go to HQ**. HQ no longer offers the welcome page.
   (**Skip for now** does the same without finishing.)

## 6. Lapse the trial and pay (Stripe test mode only)

1. As Gitwork, open **Platform** → Trial Bakery → **Billing** section → set **Trial ends** to
   yesterday → **Save billing**.
2. As the owner, reload. A banner says the trial has ended. Reading works; any change (edit a
   task, add a client) is refused with a message about billing.
3. Open **Settings → Billing** → **Add card**. Pay with `4242 4242 4242 4242`, any future date,
   any CVC.
4. Back in Foundry the banner is gone and changes save again. **Platform** shows the business as
   Active.

## 7. Gitwork is unchanged

In the normal window, signed in as yourself at Gitwork:

1. **HQ** (`/app`): no "Getting started" card, no "What you can see" panel, no billing banner.
2. **`/app/welcome`**: a 404.
3. Open any document's cover in Docs: Gitwork's own letterhead and logo, as before.
4. **Settings → Documents → Defaults**: the old **Logo** card, not the Branding card.
5. **Settings**: no **Billing** row under People & access.
6. No welcome or trial email has gone to anyone at Gitwork.

## 8. Clean up

Platform has no **Delete business** button yet. To take the test business out of use:

1. In **Platform** → Trial Bakery → **Billing**, switch it to **Complimentary** (so Stripe never
   bills it), and cancel the test subscription in the Stripe dashboard (test mode).
2. In the business, **Settings → Team**: archive the second person.
3. Ask a developer to delete the workspace row (its clients, tasks and documents go with it) if
   you want it gone entirely.
