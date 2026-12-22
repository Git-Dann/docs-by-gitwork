# International transfer risk assessment

INTERNAL. Not published. Needed for each restricted transfer out of the UK made under the IDTA or the Addendum (the ICO's "TRA tool"), and for EU transfers under the SCCs (a transfer impact assessment).

## Transfers to assess

| Recipient | Country | Data | Mechanism | Assessed |
| --- | --- | --- | --- | --- |
| Anthropic | US | Workspace text for AI | [[UK-US data bridge if certified, else Addendum]] | [[ ]] |
| OpenAI | US | Workspace text for AI and search indexes | [[ ]] | [[ ]] |
| Google (Gemini, Workspace APIs, Gmail) | US and global | AI text; calendar, files, email | [[ ]] | [[ ]] |
| Groq | US | Workspace text for AI | [[ ]] | [[ ]] |
| Slack | US | Messages | [[ ]] | [[ ]] |
| GitHub | US | Repository content | [[ ]] | [[ ]] |
| Figma | US | Design files | [[ ]] | [[ ]] |
| Stripe | US / Ireland | Billing contact | [[ ]] | [[ ]] |
| Cloudflare | US / global | IP address (Turnstile) | [[ ]] | [[ ]] |
| Deepgram | US | Candidate audio | [[ ]] | [[ ]] |
| Apple | US | Device tokens | [[ ]] | [[ ]] |
| Resend | US | Email recipients and content | [[ ]] | [[ ]] |
| [[BACKUP STORAGE PROVIDER]] | [[ ]] | Encrypted backups (key held by us) | [[ ]] | [[ ]] |

## For each one

1. **Is it a restricted transfer?** Not if the recipient is in the UK or a country with UK adequacy regulations. A US recipient certified to the EU-US Data Privacy Framework with the UK Extension is covered by the UK-US data bridge, so no TRA is needed.
2. **What is the risk?** Consider the sensitivity of the data, the laws in the destination country (for the US: FISA section 702 and EO 12333, and the redress mechanism in EO 14086), and the recipient's commitments.
3. **What extra protection is there?** Encryption with keys we hold (backups), data minimisation, the provider's contractual commitments, transparency reports.
4. **Conclusion.** Whether the transfer offers protection not materially lower than in the UK. Record it and the date.

Review whenever a provider changes or the law changes. Next review: [[DATE]].
