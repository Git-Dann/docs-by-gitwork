# Set up Stripe billing

Foundry charges other businesses through Stripe. There are three ways a business starts:

- **Buy online, card first** (the main route, §422): `/pricing` → choose a plan and seats →
  Stripe Checkout → the business is made when Stripe says it was paid for → the owner gets an
  email to set their password. A plan with a Stripe trial charges the card when the trial ends.
- **A free trial with no card** (§272): for a plan set to not ask for a card, or when no plan is
  chosen. To carry on after the trial, the owner adds a card in Settings → Billing.
- **A licence code**, for marketplace and deal sales, with no card at all. See
  [licences.md](licences.md).

Owners choose or change a plan, update their card, see invoices and cancel in **Settings →
Billing**. Cancelling is a button there, at the end of the paid period, with no need to contact
anyone (California's auto-renewal law asks for this).

**Gitwork is never billed.** Gitwork and every workspace that existed before billing are marked
"Complimentary" and never see a billing screen.

Until the steps below are done, billing is off and the public sign-up page is hidden. Nothing
breaks.

Adding a card during the trial starts the paid subscription straight away; the rest of the trial
is not carried over.

## 1. Create the Stripe account
1. Sign up at https://dashboard.stripe.com/register with hello@gitwork.co.uk.
2. **Settings → Business**: fill in Gitwork Group Ltd, company number 15756347, VAT 468314867,
   registered office 3rd Floor, Anchorage One, Anchorage Quay, Salford Quays, Manchester M50 3YJ,
   and the bank account for payouts.
3. **Settings → Business → Public details**:

| Field | Value |
|---|---|
| Public business name | Foundry by Gitwork |
| Statement descriptor | FOUNDRY GITWORK |
| Shortened descriptor | FOUNDRY |
| Support email | hello@gitwork.co.uk |
| Support URL | https://gitwork.co.uk |
| Privacy policy | https://gitwork.co.uk/privacy |
| Terms of service | https://gitwork.co.uk/terms |

4. **Settings → Branding**: icon `public/foundry-icon.png`, brand colour `#1D4ED8`, accent
   `#0B1220`.
5. **Settings → Tax**: turn on Stripe Tax if you want VAT worked out automatically; register your
   UK VAT number there.

Stay in **Test mode** (toggle top right) for steps 2 to 5, then repeat them in live mode.

## 2. Create the product and prices
**Product catalogue → Add product**:

| Field | Value |
|---|---|
| Name | Foundry |
| Description | Projects, clients, documents and team for agencies and service businesses. |
| Image | `public/foundry-icon.png` |

Then add a price for each plan you want to sell. Pricing is your call; Foundry supports both
shapes:

| Plan shape | Stripe price settings |
|---|---|
| **Per seat** (charged per person in the business) | Recurring, monthly, **Per unit**, price per seat, e.g. £15.00 |
| **Flat** (one price for the business) | Recurring, monthly, **Flat rate**, e.g. £99.00 |

Copy each price's ID (starts `price_`).

## 3. Turn on the customer portal
**Settings → Billing → Customer portal**:
- Allow customers to update payment methods: **on**
- Allow customers to view invoices: **on**
- Allow customers to cancel subscriptions: **on**, at end of billing period
- Allow customers to switch plans: **on**. Under **Products**, add the Foundry product and tick
  every price that is on a public plan. A business already paying by card changes plan here
  (Settings → Billing → Manage card and invoices); Foundry moves the business onto the plan
  whose price Stripe now bills, with that plan's modules.
- Allow customers to update quantities: **on** (per-seat plans)
- Business information: headline "Manage your Foundry subscription"
- Default redirect link: `https://foundry.gitwork.co.uk/app/settings/billing`

Click **Save**.

## 4. Add the webhook
**Developers → Webhooks → Add endpoint**:

| Field | Value |
|---|---|
| Endpoint URL | `https://foundry.gitwork.co.uk/api/webhooks/stripe` |
| Description | Foundry billing |
| Events | The 21 events below |

Tick each of these under **Select events**. The first seven keep each business's status right. The
rest fill **Platform → Payments**: every invoice, payment, refund and dispute, and a line on the
business's timeline when its subscription changes.

| Group | Events |
|---|---|
| Status | `checkout.session.completed`, `checkout.session.async_payment_succeeded` (a Bacs or SEPA payment that clears after Checkout, §430), `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` |
| Invoices | `invoice.created`, `invoice.finalized`, `invoice.updated`, `invoice.voided`, `invoice.marked_uncollectible` |
| Payments | `charge.succeeded`, `charge.failed`, `charge.refunded`, `charge.updated` |
| Refunds | `refund.created`, `refund.updated` |
| Disputes | `charge.dispute.created`, `charge.dispute.closed` |
| Trials | `customer.subscription.trial_will_end` (Stripe sends it 3 days before a trial ends; Foundry emails the platform owners and adds a line to the timeline) |

If you added the webhook before December 2026 it only has six of the status events: add
`checkout.session.async_payment_succeeded` too. Open it, click
**Update details → Select events**, add the rest, and save. Nothing else changes, and **Sync all
from Stripe** on Payments copies anything that happened before.

After saving, click **Reveal** under **Signing secret** and copy it (starts `whsec_`).

## 5. Put the keys in GitHub
**Developers → API keys**: copy the **Secret key** (starts `sk_test_` in test mode).

In the GitHub repo, **Settings → Secrets and variables → Actions → New repository secret**:

| GitHub secret name | Value |
|---|---|
| `STRIPE_SECRET_KEY` | The secret key |
| `STRIPE_WEBHOOK_SECRET` | The webhook signing secret |
| `SIGNUP_ENABLED` | `1` (only when you want the public `/signup` page live). Without it, `/pricing` still lists the plans but each button says "Talk to us" |

Optional: set `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (from Cloudflare
Turnstile) to protect `/signup` from bots. Without them it is rate limited and has a hidden
honeypot field only. Sign-up sends its confirmation email through the server's own SMTP settings,
which are already set up on the server.

Run **Actions → Build, Push & Deploy → Run workflow** on `main`.

## 6. Create the plans in Foundry
1. Open **Platform → Plans → New plan**.
2. For each Stripe price: give it a name ("Team", "Studio"), choose Per seat or Flat, paste the
   `price_` ID, set the seat limit (blank for none), tick the modules it includes, and set the
   trial to 14 days.
3. Fill in **Monthly price (per seat)** and **Currency** with the same figures as the Stripe price.
   Payments works out MRR and ARR from these, so a plan without one is counted as "no price set".
4. Mark one plan as **Default for sign-ups** (a no-card trial with no plan chosen starts on it).
5. Under **On the pricing page** (§422):
   - **Show on /pricing and in Settings → Billing**: tick for every plan you sell online.
   - **Ask for a card at sign-up**: on for the card-first route (Stripe Checkout); off for a
     no-card trial. A card plan needs its `price_` ID, or it falls back to the no-card trial.
   - **Description**, **Features** (one a line, up to 12) and **Mark as recommended** are what the
     plan's card on `/pricing` shows. **Price as shown** overrides the price text ("From £99");
     leave it blank to use the monthly price. **Order** sorts the plans, lowest first.
   - The trial length is used for Stripe's trial on the card-first route too (0 for none).

With no public plan, `/pricing` says "Talk to us" with hello@gitwork.co.uk.

## 7. Test it (test mode)
**Card first (§422).**
1. Open `https://foundry.gitwork.co.uk/pricing` in a private window. Each public plan shows its
   price, features and trial, with "Renews monthly until cancelled" under the button.
2. Click **Start** on a card plan, fill in the business, your name, a new email and the seats, and
   pay with `4242 4242 4242 4242`, any future date, any CVC.
3. Stripe sends you to `/signup/welcome`, which says the business is ready within a few seconds
   and to check your email. The email's **Set your password** link works for 72 hours.
4. Sign in. **Settings → Billing** shows the plan, Active, the renewal date and **Cancel
   subscription**. **Platform** shows the business as Active with its seats.
5. Try the same email again on `/pricing`: it is refused before Checkout.
6. In Settings → Billing, **Cancel subscription** and confirm: Stripe shows "Cancels on …".
   **Keep my subscription** takes it back.

**No-card trial (§272).**
1. Open `https://foundry.gitwork.co.uk/signup` in a private window and fill in the form. Open
   the confirmation email, follow the link, enter the same password again, and you are signed in
   to the new business.
2. In **Platform**, open that business, go to its **Billing** section, open **End trial now** and
   confirm. It becomes read-only with a banner.
3. As the owner, open **Settings → Billing** (listed under People & access) → **Add card** and pay with Stripe's test card
   `4242 4242 4242 4242`, any future date, any CVC.
4. Back in Foundry the banner is gone and **Platform** shows the business as Active.
5. Try `4000 0000 0000 0341` (a card that fails on renewal) to check the past-due banner.

### The Payments controls (test mode)
Open **Platform → Payments**. The tiles show MRR, trials and so on; the tables fill in as Stripe
sends events. Then, for the test business, from a row on Payments or its **Billing** section:

- [ ] **Refund.** On its first payment, click **Refund**, take £1.00 off the amount, confirm. The
      payment shows "Part refunded", the refund is on the **Refunds** tab, and Stripe shows the
      refund with your note in its metadata. Refund the rest: it shows "Refunded", and the Refund
      button goes.
- [ ] **Coupon.** On **Payments → Coupons**, make `TEST20`: 20% off, for 3 months. It appears in
      Stripe under **Product catalogue → Coupons** with a promotion code. Apply it to the business
      from **Apply coupon**; Stripe's subscription shows the discount. Archive it: the promotion
      code is switched off in Stripe and the business keeps its discount.
- [ ] **One-off discount.** £5.00 off. Stripe's upcoming invoice for the business is £5.00 less.
- [ ] **Change seats / plan.** Change the seats: Stripe's subscription shows the new quantity and a
      proration on the upcoming invoice, and the timeline has one line, not two.
- [ ] **Cancel.** **Cancel at period end**: Stripe shows "Cancels on …", the business carries on.
      **Resume**: the cancellation goes. **Cancel now**: the subscription ends in Stripe and the
      business becomes read-only.
- [ ] **Retry.** Pay with `4000 0000 0000 0341`, wait for a failed renewal (or use Stripe's
      **Test clocks** to move time on). The open invoice shows **Retry** and **Resend**. Change
      the card to `4242 4242 4242 4242` in the customer portal, then **Retry**: the invoice is
      paid and the business is Active again.
- [ ] **Dispute.** Pay with `4000 0000 0000 0259`. The payment shows "Disputed" with a timeline
      line.
- [ ] **Export.** On each tab, **Export CSV** downloads what the filters show.

Every change is written to the platform activity as `platform.billing.<what>`, with the amount.

## 8. Go live
Switch Stripe to **live mode**, redo steps 2 to 5 there (including the portal's plan switching) (with all 20 webhook events) (live prices, live webhook, `sk_live_`
key, live webhook secret), update the plans' price IDs in **Platform → Plans**, and redeploy.
