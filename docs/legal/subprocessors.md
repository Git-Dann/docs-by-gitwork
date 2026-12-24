# Sub-processors

These are the companies that process personal data for Foundry. "Always" means every workspace uses them. "If used" means data goes to them only when a business turns on or connects the feature.

We give at least 30 days' notice before adding or replacing a sub-processor, as set out in our [Data Processing Agreement](/foundry/legal/data-processing-agreement).

## Hosting and infrastructure

| Company | What for | Personal data | Location | Transfer mechanism | When |
| --- | --- | --- | --- | --- | --- |
| Fasthosts Internet Ltd | Servers and database that run Foundry | All Foundry data | [[HOSTING LOCATION: confirm data centre country]] | [[Not a restricted transfer if in the UK]] | Always |
| [[BACKUP STORAGE PROVIDER]] | Encrypted off-site database backups | All Foundry data | [[LOCATION]] | [[MECHANISM]] | Always, once off-site backups are switched on |
| [[FILE STORAGE PROVIDER: S3-compatible storage, if configured]] | Stored files such as uploads | Files a business uploads | [[LOCATION]] | [[MECHANISM]] | If used |
| Cloudflare, Inc. | Turnstile check that a person, not a bot, is signing up or making a request | IP address, browser data | United States and global | [[UK IDTA / Addendum or UK-US data bridge: confirm]] | On public forms |

## Payments and email

| Company | What for | Personal data | Location | Transfer mechanism | When |
| --- | --- | --- | --- | --- | --- |
| Stripe Payments Europe, Ltd. [[CONFIRM: the Stripe entity we contract with]] | Subscriptions and card payments | Business owner's name and email, billing details; card details go straight to Stripe | Ireland, United States | [[MECHANISM]] | Paid plans |
| Google LLC (Gmail) | Sending Foundry email, where a business sends through Google | Recipients' names and email addresses, email content | United States and global | [[MECHANISM]] | If used |
| Resend, Inc. | Sending Foundry email, where a business chooses Resend | Recipients' names and email addresses, email content | United States | [[MECHANISM]] | If used |

## AI providers

A business chooses which provider its workspace uses. Only the text a feature needs is sent. See [AI transparency](/foundry/legal/ai-transparency).

| Company | What for | Personal data | Location | Transfer mechanism | When |
| --- | --- | --- | --- | --- | --- |
| Anthropic, PBC | Drafting, summarising and answering questions | Text from the workspace that the feature uses | United States | [[MECHANISM]] | If used (the default provider) |
| OpenAI, L.L.C. | The same, and building the search indexes for Dispatch and Care | Text from the workspace | United States | [[MECHANISM]] | If used |
| Google LLC (Gemini) | The same | Text from the workspace | United States and global | [[MECHANISM]] | If used |
| Groq, Inc. | The same | Text from the workspace | United States | [[MECHANISM]] | If used |
| Deepgram, Inc. | Transcribing candidates' recorded answers in hiring | The candidate's voice and the transcript | United States | [[MECHANISM]] | If used |

## Integrations a business connects

When a business connects one of these, Foundry exchanges data with the business's own account there. The business usually has its own contract with the provider.

| Company | What for | Personal data | Location | When |
| --- | --- | --- | --- | --- |
| Google LLC (Calendar, Drive, Meet notes, Gmail) | Calendar, files, meeting notes and email the business connects | Calendar events, file contents, meeting notes, email | United States and global | If connected |
| Slack Technologies, LLC | Notifications and Dispatch, the Slack assistant | Messages, names, Slack user IDs | United States | If connected |
| GitHub, Inc. | Reading code for Pulse scans and tasks | Repository content, commit authors | United States | If connected |
| Atlassian (Jira) | Keeping a client's Jira board and their Foundry board in step | Issue content, names | [[LOCATION: the client's own Jira site region]] | If connected |
| Figma, Inc. | Reading designs for Dispatch | Design files, names | United States | If connected |
| DocuSeal [[CONFIRM: legal entity]] | Electronic signatures | Signers' names, email addresses, signatures | [[LOCATION]] | If used |

## Notifications

| Company | What for | Personal data | Location | When |
| --- | --- | --- | --- | --- |
| Apple Inc. (Apple Push Notification service) | Notifications to the iOS app | Device token, notification text | United States | If the app is used |
| Browser push services (Google, Mozilla, Apple, Microsoft) | Notifications in the browser | Push subscription, notification text | United States and global | If turned on |
| [[UNIFIEDPUSH / NTFY SERVER: who runs it]] | Notifications to the Foundry OS phone | Notification text | [[LOCATION]] | If used |

## Other

| Company | What for | Personal data | Location | When |
| --- | --- | --- | --- | --- |
| ipwho.is [[CONFIRM: operator and terms]] | Rough location (country, city) of someone opening a shared document, for the sender's analytics | IP address | [[LOCATION]] | When a shared document is viewed |

Foundry OS recordings are transcribed on our own server, not by a third party.
