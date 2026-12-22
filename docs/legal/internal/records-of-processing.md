# Records of processing activities (Article 30)

INTERNAL. Not published. Keep this current: the ICO can ask to see it.

Controller: {{COMPANY_LEGAL_NAME}}, company number {{COMPANY_NUMBER}}, {{REGISTERED_OFFICE}}. Contact: {{CONTACT_EMAIL}}. DPO: [[DPO OR "none appointed"]]. ICO registration: [[ICO REGISTRATION NUMBER]].

(Tokens in `{{BRACES}}` are filled in on the published pages only. Here, read them as the values in `src/lib/gitwork.ts`.)

## Part A: as controller (Article 30(1))

| Activity | Purpose | Lawful basis | Data subjects | Personal data | Recipients | Transfers | Retention | Security |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Accounts and sign-in | Run accounts | Contract; legitimate interests (invited users) | Customers' users | Name, email, password hash, photo, Google sign-in email | Hosting | See sub-processors | While active; 1 month after deletion request | See security overview |
| Billing | Take payment, keep accounts | Contract; legal obligation | Business owners and billing contacts | Name, email, billing details | Stripe, accountant | Stripe (US/IE) | [[6 YEARS]] | Card data held by Stripe only |
| Audit log | Security, accountability | Legitimate interests | Users | Actions, user IDs, timestamps | Hosting | None beyond hosting | [[AUDIT LOG RETENTION]] | Access by role |
| Security and rate limiting | Protect the service | Legitimate interests | Anyone using public forms | IP address, email (in rate-limit keys) | Hosting; Cloudflare (Turnstile) | Cloudflare (US) | 7 days | Automatic deletion |
| Privacy requests | Meet data subject rights | Legal obligation | Requesters | Email, name, request details | Platform admins | None | [[PRIVACY REQUEST RECORD RETENTION]] | Platform admins only |
| Support and correspondence | Answer people | Legitimate interests | Anyone who emails us | Email content | Google Workspace | Google (US) | [[EMAIL RETENTION]] | Google account controls |
| Marketing site scanner (Pulse free scan) | Run a scan someone asked for, follow up | [[Legitimate interests or consent: confirm what the form says]] | People who run a free scan | Email, URL scanned | Hosting | None | [[RETENTION]] | |

## Part B: as processor (Article 30(2))

| Controller | Categories of processing | Transfers | Security |
| --- | --- | --- | --- |
| Each customer business (the list of workspaces in the platform console) | Hosting, storing and displaying workspace data; AI features where enabled; integrations the customer connects | To the sub-processors listed publicly, under the DPA's transfer terms | As in the security overview and the DPA |

Representatives: [[EU REPRESENTATIVE, if needed]].
