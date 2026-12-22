# Handling privacy requests (DSARs and California requests)

INTERNAL. Not published. For platform admins working the queue at `/app/platform/privacy`.

## Where requests come from

| Source | How it arrives |
| --- | --- |
| Account | The person used Settings → Profile → Your data. "Download my data" is answered on the spot and logged as a closed Access request. "Delete my account" opens a Deletion request |
| Form | The public form at /foundry/legal/privacy-request |
| GPC | A browser sent a Global Privacy Control signal while signed in. Logged as a closed Opt-out request: we neither sell nor share, so there is nothing else to do |
| Email | Someone wrote to us. Log it with "Log an emailed request" and set the date it arrived, because the deadline runs from then |

A request can be made any way at all: by email, by phone, on social media. If it reaches us any other way, log it.

## Deadlines

- **UK and EU GDPR:** one calendar month from receipt. Extendable by two more months if the request is complex or there are several, if we tell the person within the first month and say why.
- **California:** confirm receipt within 10 business days; answer within 45 calendar days; extendable once by 45 more if we tell them.
- The queue sets everyone's due date to 30 days, which meets both. Overdue rows turn red.

The clock can pause while we wait for proof of identity, but only if we asked promptly.

## Step 1: is it about our data or a customer's?

- **About their Foundry account, or something we control** (billing, audit log, their messages to us): we handle it.
- **About data a business keeps in its workspace** (they are a client, a candidate, or a contact of that business): the business is the controller. Write to the person to say we have passed it on, forward it to the workspace owner, and close the request as "Passed to [business]". Do not hand over a business's data ourselves.

## Step 2: verify identity

- Reply to the email address on the request, from {{CONTACT_EMAIL}}, and ask them to confirm. A reply from the account's own address is normally enough.
- If the request came from a different address than the account's, ask for more (for example details only the account holder would know). Never ask for more than you need, and never ask for a copy of a passport by default.
- **Authorised agents (California):** ask for the person's signed permission, and confirm with the person directly, unless the agent holds a power of attorney.
- If you cannot verify, refuse and explain why. Set the status to Refused with a note.

## Step 3: act

| Request | What to do |
| --- | --- |
| Access | If they have an account, tell them they can download their data in Settings → Profile. Otherwise build the export by hand from the account and email it, encrypted or through a link that expires. Include the information in Article 15(1): purposes, categories, recipients, retention, rights, source |
| Deletion | Use **Erase this person** on the request. It removes their memberships, sign-in, tokens, devices and private items, and anonymises the account. It refuses Gitwork staff (HR handles them), platform admins, and the only Super Admin of a business (ask them to hand over, or to delete the business). Then check Stripe and our mailbox for anything else held about them |
| Correction | Correct it in the database or ask them to correct it in Settings. Note what changed |
| Opt-out | Nothing is sold or shared. Reply to confirm, and close |
| Objection or restriction | Consider the balancing test in the legitimate interests assessment. Get advice if unsure |

## What "Erase this person" does

Exactly (`src/server/privacy/erasure.ts`):

- **Removes:** every workspace membership, device tokens, browser push subscriptions, MCP sign-in codes and tokens and connections, password reset tokens, notifications and notification settings, their private My work lists and items, their commitments, and sign-up links for their email.
- **Anonymises the account:** the name becomes "Former user", the email becomes an address at `erased.invalid` that cannot receive mail, the photo, password, Google sign-in tokens and emails are cleared, and platform admin is turned off.
- **Keeps:** everything they made inside a business's workspace (tasks, comments, documents, messages). That is the business's data, and the business decides about it. It now shows as "Former user".
- **Records:** an audit entry without their name or email, and the request is closed with a note of what was done.

It cannot be undone.

## Step 4: close

Set the status to Done (or Refused), write what was done in the notes, and reply to the person. If you refused any part, say why and tell them they can complain to the ICO (or, in California, to the California Privacy Protection Agency).

## Exemptions

Some data can be withheld (legal privilege, third parties' data, data we must keep for tax). Take advice before relying on one, and record it in the notes.
