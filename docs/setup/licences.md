# Licence codes

A licence code lets someone use Foundry without paying through Stripe: a marketplace deal
(AppSumo and the like), a reseller, a prize, or a business you've invoiced yourself. Codes look
like `FNDY-7KQ2-MXPA-93VD`. Added in December 2026 (CLAUDE.md §422).

A business on a licence is **Licensed**: no card, the code's plan and modules, and the code's
seats (or the plan's limit if the code has none). When a licence with an end date runs out, the
owner sees a banner for the last 14 days, then has 14 days' grace with a red banner, then the
workspace is read-only until they enter a new code or choose a plan. A licence "for good" never
ends.

Licences work whether or not Stripe is set up. Gitwork can never redeem one.

## Make codes
1. **Platform → Payments → Licences → New codes**.
2. Choose:

| Field | What it does |
|---|---|
| Plan | The plan the business gets: its modules and its seat limit |
| Seats | Overrides the plan's seat limit. Blank: the plan's limit |
| Months | How long each redemption lasts. Tick **For good** for a lifetime deal |
| Uses per code | 1 for one business per code (usual). More for a code you share with a group |
| How many codes | 1 to 100 at a time |
| Redeem by | Optional. After this date the code can't be used. Businesses already on it keep their licence |
| Note | For you: who the codes were for ("AppSumo, March") |

3. Click **Make codes**. The codes are shown **once**. Click **Download CSV** (or **Copy codes**)
   before closing. Foundry keeps only a fingerprint of each code, so a lost code can't be shown
   again: archive it and make a new one.

The list shows each code by its first four characters, its plan, how many times it has been used
and by which businesses. **Archive** stops a code being used from then on.

## Sell them
- **A marketplace** asks for a CSV of codes: make the batch (up to 100 at a time, as many batches
  as you need) and upload the CSV. Tell the buyer to go to
  `https://foundry.gitwork.co.uk/signup?licence=1`.
- **One business**: make one code and email it to them with the same link.

Suggested text for the listing or email:

> Redeem your code at foundry.gitwork.co.uk/signup?licence=1. Enter your business name, your
> name, email and a password, then your code. Already use Foundry? Enter the code in Settings →
> Billing instead.

## How a business redeems
- **New business**: `/signup` → **Have a licence code?** → the code. The code is checked straight
  away; a use is taken only when they follow the confirmation email. No card. (The sign-up page
  is live only when `SIGNUP_ENABLED=1` and Stripe is set up: see [stripe.md](stripe.md) §5.)
- **Existing business**: an owner enters it in **Settings → Billing → Licence code**. If they pay
  by card, Foundry asks them to confirm, then sets their Stripe subscription to end at the end of
  the period they've paid for, so they are never charged again.
- A second code on a licence that's still running adds its months on top, so renewing early loses
  nothing.

Each redemption is on the business's billing timeline ("Licence code FNDY-7KQ2-… redeemed") and in
the audit log as `billing.licence.redeemed`. Making and archiving codes is audited as
`platform.licence.created` and `platform.licence.archived`.

## Guessing
Codes are 12 characters from a 30-character alphabet (no 0/O, 1/I/L or U), about 60 bits. Redeeming
is limited to 10 tries an hour per business and per person, and sign-up is rate limited and
behind Turnstile. Every wrong code gets the same answer.
