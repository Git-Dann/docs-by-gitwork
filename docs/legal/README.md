# Foundry's legal documents

Drafted December 2026 (CLAUDE.md §425) for Dan to proof, complete and have reviewed. **They are drafts.** Every published page shows a "Draft, not yet reviewed" banner until `LEGAL_REVIEWED` in `src/lib/legal.ts` is set to `true`.

These are **Foundry's** documents: the SaaS other businesses buy. Gitwork the agency keeps its own at gitwork.co.uk, and `/privacy`, `/terms`, `/cookies`, `/security` and `/legal` on this host still redirect there.

## How they work

- Each public document is a Markdown file here, rendered at build time at `/foundry/legal/<slug>`. The list (titles, order) is `LEGAL_DOCUMENTS` in `src/lib/legal.ts`. Adding a file means adding a row there; a test fails if the two disagree.
- `{{TOKENS}}` such as `{{COMPANY_NUMBER}}` are filled in from `src/lib/gitwork.ts` when the page is built, so the company details have one source.
- `[[PLACEHOLDERS]]` are things only Dan (or a lawyer, or the accountant) can fill in. They show highlighted on the page. Search for `[[` to find them all.
- Only `docs/legal/*.md` goes into the Docker build (`.dockerignore`). **`internal/` is never published.**
- To ask everyone to accept changed Terms, change `TERMS_VERSION` in `src/lib/legal.ts`. Members of other businesses then see a banner (not Gitwork's staff).

## Published documents

| Document | Path | Laws it serves |
| --- | --- | --- |
| Privacy notice | `/foundry/legal/privacy-notice` | UK GDPR and EU GDPR Articles 12 to 14; DPA 2018; CCPA/CPRA §1798.100, .110, .115, .120, .121, .130, .135 and regs §7011 (privacy policy); Colorado, Connecticut, Virginia, Utah, Texas, Oregon and similar state laws (appeals) |
| Terms of Service | `/foundry/legal/terms-of-service` | Contract law (England and Wales); California Automatic Renewal Law (Bus. & Prof. Code §17600 to 17606, including online cancellation); Consumer Rights Act 2015 does not apply (business customers only) |
| Data Processing Agreement | `/foundry/legal/data-processing-agreement` | UK and EU GDPR Article 28(3); EU SCCs 2021/914 Modules 2 and 3; UK IDTA and Addendum; CCPA service provider terms (§1798.140(ag), regs §7051) |
| Sub-processors | `/foundry/legal/subprocessors` | GDPR Article 28(2) and (4); DPA section 7 |
| Cookie policy | `/foundry/legal/cookie-policy` | PECR regulation 6; ePrivacy Directive Article 5(3) |
| Acceptable use policy | `/foundry/legal/acceptable-use-policy` | Contract; Online Safety Act 2023 (general) |
| Security overview | `/foundry/legal/security-overview` | GDPR Article 32 (transparency about measures) |
| Data retention schedule | `/foundry/legal/data-retention-schedule` | GDPR Article 5(1)(e); CCPA §1798.100(a)(3) |
| AI transparency | `/foundry/legal/ai-transparency` | EU AI Act Article 50; GDPR Articles 13(2)(f) and 22; ICO guidance on explaining AI |
| Accessibility statement | `/foundry/legal/accessibility-statement` | Equality Act 2010 (reasonable adjustments); WCAG 2.2 AA; European Accessibility Act (from June 2025, for services to EU consumers; check if it applies) |
| Notice at collection (California) | `/foundry/legal/ccpa-notice-at-collection` | CCPA §1798.100(a) and regs §7012 |

Plus two working pages (not Markdown): **Your privacy choices** (`/foundry/legal/privacy-choices`, CCPA regs §7013 and §7025, GPC) and **Make a privacy request** (`/foundry/legal/privacy-request`).

## Internal documents (not published)

| Document | File | Laws it serves |
| --- | --- | --- |
| Records of processing | `internal/records-of-processing.md` | GDPR Article 30 |
| DPIA: AI features | `internal/dpia-ai-features.md` | GDPR Article 35 |
| Breach response procedure | `internal/breach-response-procedure.md` | GDPR Articles 33 and 34 (72 hours to the ICO); Cal. Civ. Code §1798.82 |
| Handling privacy requests | `internal/dsar-procedure.md` | GDPR Articles 12, 15 to 22 (one month); CCPA regs §7020 to §7028 (10 days to confirm, 45 to answer) |
| Legitimate interests assessment | `internal/legitimate-interests-assessment.md` | GDPR Article 6(1)(f); ICO three-part test |
| Modern slavery note | `internal/modern-slavery-note.md` | Modern Slavery Act 2015 s54 (£36m turnover threshold) |
| International transfer risk assessment | `internal/international-transfer-risk-assessment.md` | UK GDPR Article 46; ICO TRA guidance; Schrems II |

## What Dan needs to fill in

Search for `[[` across this folder. The main ones:

**Company and regulator**
- ICO registration number (and pay the data protection fee if not already registered)
- DPO: name one, or state none is required
- EU representative (Article 27), if Foundry is offered to people in the EU
- Turnover, for the modern slavery threshold

**Hosting and infrastructure**
- Fasthosts data centre country
- **Off-site backups look switched off** (Dec 2026): GitHub holds none of the `BACKUP_S3_*` or `BACKUP_ENCRYPTION_KEY` secrets. Unless they were set on the server by hand, pick a provider and set them, then fill in the location and how long they are kept (the bucket lifecycle rule)
- File storage provider, if S3-compatible storage is configured
- Whether the server's disks are encrypted at rest
- How long nginx keeps its logs (the app and database logs are filled in)
- Who runs the UnifiedPush / ntfy server for Foundry OS

**Sub-processors**
- The transfer mechanism for each (check each provider's Data Privacy Framework and UK Extension certification, or sign their IDTA/Addendum DPA)
- The Stripe entity contracted with; DocuSeal's entity and location; ipwho.is's operator, terms and location (consider replacing it with a provider with a DPA, or dropping geolocation)
- Each AI provider's current API retention and no-training terms

**Commercial terms**
- Refund policy; liability cap; whether data protection claims have a separate cap; any reciprocal indemnity; service level
- Notice periods: price changes (30 days suggested), yearly renewal reminder (California requires 15 to 45 days before renewal for yearly plans), our termination for convenience (90 suggested), deletion after closing (30)
- Breach notice to customers (48 hours suggested)

**Retention**
- Audit log period (it is kept forever today)
- Privacy request records (3 years suggested)
- Billing records (6 years from end of financial year, confirm with the accountant)
- Email retention

**Other**
- Accessibility: known issues and how they were tested, after an audit
- Staff security measures that are true today
- Google tokens: customers' are encrypted. The one a Gitwork person's own sign-in saves (`User.googleOAuthRefreshToken`) is not: encrypt it, or word the security overview to match
- How customers subscribe to sub-processor change notices

## Sign-off

| Step | Who | Date |
| --- | --- | --- |
| Placeholders filled in | Dan | |
| Legal review | [[SOLICITOR]] | |
| `LEGAL_REVIEWED = true`, `LEGAL_VERSION_LABEL` updated | Dan | |
| Records of processing, DPIA and LIA signed | Dan | |

## Review dates

Review every document at least once a year, and whenever a new sub-processor, a new kind of personal data or a new AI feature is added. Next full review: [[DATE]].

## What is not covered

- **HIPAA and other sector rules:** not applicable. Foundry is not for health records, and the acceptable use policy says not to put special category data in without safeguards.
- **Children:** Foundry is for businesses, not for anyone under 18 (the Terms require the person signing up to be 18 or over). The Age Appropriate Design Code and COPPA do not apply.
- **Consumers:** Foundry is sold only to businesses, so the Consumer Rights Act 2015 and the Consumer Contracts Regulations 2013 (14-day cancellation) do not apply. If that changes, the Terms need rewriting.
- **Marketing email:** Foundry does not send marketing email. If it starts, PECR regulation 22 and CAN-SPAM apply, and consent is needed.
- **Gitwork's own staff:** their data is handled under Gitwork's employee privacy notice, not here. [[CONFIRM one exists]]
- **App store and marketplace listings:** each store has its own privacy disclosure (Apple's privacy labels, Google Workspace Marketplace's OAuth verification, Slack's security review). These documents are what those disclosures should link to.
