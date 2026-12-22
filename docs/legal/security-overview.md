# Security overview

This page describes how Foundry protects the data it holds. Everything here is true of the service as it runs today. Where something is planned rather than done, we say so.

## Hosting

Foundry runs on a dedicated server hosted by Fasthosts in [[HOSTING LOCATION: confirm data centre country]], in containers, with its own PostgreSQL database on the same private network. The database is not reachable from the internet.

## Encryption

- **In transit.** All traffic to Foundry uses HTTPS (TLS), with certificates from Let's Encrypt. Browsers are told to use only HTTPS for two years (HTTP Strict Transport Security).
- **Passwords.** Stored only as bcrypt hashes. We cannot see your password.
- **Credentials and secrets.** AI and email API keys, the Slack connection token and email passwords a business saves in Foundry are encrypted with AES-256-GCM when they are saved. A key saved before this was introduced is encrypted the next time it is saved. [[CONFIRM: whether Google sign-in tokens stored on user accounts are encrypted; if not, consider encrypting them before publishing]]
- **Backups.** Database backups are encrypted with AES-256-GCM before they leave the server, and the storage only ever holds the encrypted copy.
- **At rest.** [[DISK ENCRYPTION: confirm whether the server's disks are encrypted at rest; do not claim it until confirmed]]

## Keeping businesses apart

Every business has its own workspace. Every request is checked against the workspace of the person making it, and an automated test suite, run on every change to the code, tries to read and change each business's data as another business.

## Access control

- People sign in with a password or with Google. Sessions last 8 hours, or 30 days if you choose to stay signed in.
- Within a workspace, roles and permissions decide who can see and change what.
- Sign-in, sign-up and public forms are rate limited, and public forms are protected by Cloudflare Turnstile.
- Only a small number of named Gitwork staff are platform administrators. Their actions on a business are recorded in that business's audit log.

## Records

Foundry keeps an audit log of significant actions: who did what, and when. A business can see its own.

## Backups and recovery

The database is backed up daily, encrypted, to off-site storage, and a monthly test restores the latest backup to check it is complete. [[BACKUP RETENTION PERIOD AND LOCATION]]

## Browser protections

Foundry sends headers that stop other sites framing its pages, stop browsers guessing file types, and limit what is sent in the Referer header.

## Our people

[[STAFF SECURITY: confirm what is true, for example confidentiality clauses in employment contracts, security training, laptop disk encryption, two-factor authentication on admin accounts]]

## Incidents

We have a written procedure for security incidents and personal data breaches. If a breach affects your data, we will tell you without undue delay, as set out in our [Data Processing Agreement](/foundry/legal/data-processing-agreement).

## Certifications

Foundry does not currently hold a security certification such as ISO 27001, SOC 2 or Cyber Essentials. [[UPDATE if one is obtained]]

## Reporting a problem

If you think you have found a security problem in Foundry, email {{CONTACT_EMAIL}}. Please do not test Foundry in ways that could affect other customers.
