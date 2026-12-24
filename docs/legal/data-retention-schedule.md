# Data retention schedule

How long Foundry keeps each kind of data. "Automatic" means the software deletes it on schedule. "On request" means a person or a business asks and we act. Where a period is a placeholder, nothing deletes that data automatically yet.

## Data we control

| Data | How long | How | Why |
| --- | --- | --- | --- |
| Your account (name, email, password hash, photo) | While your account is active. Deleted or anonymised within one month of a deletion request | On request | Needed to sign you in |
| Membership of a business that has archived you | 30 days, then removed | Automatic | So a mistaken archive can be undone |
| Sign-up links | 7 days after they are used or expire (they expire after 24 hours) | Automatic | Already unusable; kept briefly to investigate problems |
| Password reset links | 7 days after they are used or expire (they expire after 1 hour) | Automatic | As above |
| Codes the iOS app uses to open a wiki page signed in | 7 days after they are used or expire (they expire after 1 minute) | Automatic | As above |
| Sign-in codes for apps that connect to Foundry (MCP) | 7 days after they are used or expire | Automatic | As above |
| Connection round trips (OAuth state) | Deleted once expired (they last 15 minutes) | Automatic | Only needed while you connect |
| Rate-limit counters (they can contain an IP or email address) | 7 days | Automatic | Only needed for the limit window, at most 24 hours |
| Privacy requests and their outcome | [[PRIVACY REQUEST RECORD RETENTION: suggest 3 years after closing]] | Not yet automatic | To show we answered |
| Audit log | [[AUDIT LOG RETENTION: currently kept with no time limit; decide a period]] | Not yet automatic | Security and accountability |
| Billing records and invoices | [[6 YEARS from the end of the financial year: confirm with accountant]] | Held by Stripe and our accounts | HMRC and the Companies Act require it |
| Emails you send us | [[EMAIL RETENTION]] | Not yet automatic | To answer you |
| Server logs | By size, not age: the newest 250 MB each of app and database logs. [[WEB SERVER LOG RETENTION]] | Automatic | Debugging and security |
| Backups | The last three taken before a release. [[RETENTION: weekly backups, and off-site ones if switched on]] | Automatic | Recovery from incidents |

## Data in a business's workspace (we are the processor)

The business decides what it keeps. These are the periods Foundry applies on its own.

| Data | How long | How |
| --- | --- | --- |
| Clients, documents, tasks, Pulse scans, Care conversations, call notes | Until the business deletes them | The business |
| A whole workspace after the business asks to close its account | Deleted 30 days after the request. Until then it is closed, can be exported, and can be restored if the request was a mistake | Automatic |
| Document view events (who opened a shared document) | 60 days live, then archived. Deleted after a year, once someone at the business approves | Automatic, with approval |
| Dispatch (assistant) chats | 90 days after a chat was last used | Automatic |
| Foundry OS recordings | Audio deleted 30 days after upload; transcript and notes kept | Automatic |

## Reviewing this schedule

We review this schedule at least once a year, and whenever we add a new kind of data. Next review: [[REVIEW DATE]].
