# Data protection impact assessment: AI features

INTERNAL. Not published. Draft for Dan to complete and sign. Template follows the ICO's DPIA guidance.

## 1. Need for a DPIA

Foundry's AI features send workspace content, which can include personal data about clients and their staff, to third-party AI providers, mostly in the United States. This is new technology processing data at scale on behalf of many businesses, so a DPIA is good practice and may be required (Article 35, ICO list of processing "likely to result in high risk": innovative technology). Hiring features (summaries of candidates' work) touch decisions about people and need particular care.

## 2. The processing

- **Nature.** Text from a workspace is sent to the provider the business chose, returned as a draft, summary or answer, and shown to a user. Embeddings (number vectors) of some text are stored in Foundry's database for search.
- **Scope.** Any personal data in documents, tasks, support conversations, call notes, Slack messages read by Dispatch, and candidates' submissions.
- **Context.** Users are business staff. The people in the data (clients' staff, candidates) may not know AI is used.
- **Purposes.** Saving staff time drafting, summarising and searching.

## 3. Consultation

[[WHO WAS CONSULTED: for example a sample of customers, Gitwork staff, legal advice]]

## 4. Necessity and proportionality

- Lawful basis: the customer's (controller's) basis for its own processing; Gitwork acts on instructions under the DPA.
- Data minimisation: features send only the text they need. [[CONFIRM per feature, especially Dispatch's evidence packs]]
- Provider terms: API data not used for training. [[CONFIRM each provider and record the retention period]]
- Choice: the business picks its provider, can run a local model, and can switch features off.
- Transparency: the public AI transparency page; customers must tell their own data subjects.

## 5. Risks

| Risk | Likelihood | Severity | Overall |
| --- | --- | --- | --- |
| Personal data retained or used by a provider beyond the request | Low | Significant | Medium |
| Transfer to the US without adequate safeguards | Medium | Significant | Medium |
| Inaccurate AI output about a person relied on (for example a candidate summary) | Medium | Significant | High |
| Prompt injection causing data from one place to be shown in another | Low | Significant | Medium |
| One business's data reaching another business's AI request | Low | Severe | Medium |
| People in the data unaware AI is used | High | Minimal | Medium |

## 6. Measures

| Risk | Measure | Effect on risk | Residual | Approved |
| --- | --- | --- | --- | --- |
| Provider retention | Zero or limited retention terms where offered; contract review | Reduced | Low | [[ ]] |
| Transfers | IDTA / Addendum or data bridge; transfer risk assessment | Reduced | Low | [[ ]] |
| Inaccurate output | Output is always a draft for a person; hiring summaries never make the decision; label AI output | Reduced | Medium | [[ ]] |
| Prompt injection | Tools limited by the user's own permissions (Dispatch scope wall); actions need confirmation | Reduced | Low | [[ ]] |
| Cross-business leakage | Workspace scoping on every query; isolation test suite | Reduced | Low | [[ ]] |
| Awareness | Public AI page; DPA tells customers to inform their data subjects | Reduced | Low | [[ ]] |

## 7. Sign-off

| Item | Name and date | Notes |
| --- | --- | --- |
| Measures approved by | [[ ]] | |
| Residual risks approved by | [[ ]] | If any residual risk is high, consult the ICO before going ahead |
| DPO advice | [[ ]] | |
| Review date | [[ ]] | |
