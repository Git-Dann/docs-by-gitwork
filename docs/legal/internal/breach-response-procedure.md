# Personal data breach response procedure

INTERNAL. Not published.

A personal data breach is any breach of security that leads to personal data being accidentally or unlawfully destroyed, lost, altered, disclosed or accessed. It includes sending data to the wrong person, a lost laptop, a bug that shows one business's data to another, and a hacked account.

## The clock

- **Customers (we are their processor):** tell each affected customer without undue delay, and within [[48 HOURS]] of becoming aware (DPA section 8). They then have their own 72 hours to tell the ICO, so speed matters.
- **ICO (we are the controller):** report within **72 hours** of becoming aware, unless the breach is unlikely to result in a risk to people's rights and freedoms (Article 33). If not all details are known, report what is known and add the rest later.
- **People affected (we are the controller):** tell them without undue delay if the breach is likely to result in a **high** risk to them (Article 34).
- **California:** if unencrypted personal information of California residents as defined in Cal. Civ. Code §1798.82 is involved, notify them in the most expedient time possible, and the California Attorney General if more than 500 residents are affected. Other US states have their own rules. [[Take legal advice for any US breach]]

"Aware" means when we have a reasonable degree of certainty that a breach happened, not when the investigation ends.

## Steps

1. **Contain.** Stop the leak: revoke the token, take the route down, suspend the account, roll back the deploy (`deploy/rollback.sh`). Do not delete evidence.
2. **Tell Dan** ([[BREACH LEAD: name and phone]]) straight away, whatever the hour.
3. **Assess.** What data, whose, how many people, which businesses, could it be misused, is it encrypted? Use the audit log and server logs.
4. **Decide** who must be told, using the clock above. Record the reasoning even when the answer is "no one".
5. **Notify.**
   - Customers: email each affected workspace owner from {{CONTACT_EMAIL}} with what happened, what data, what we have done, what they should do, and a contact.
   - ICO: ico.org.uk/for-organisations/report-a-breach, or 0303 123 1113.
   - People: plain-language email, with what they can do to protect themselves.
6. **Fix** the cause, and add a test so it cannot come back.
7. **Review** within two weeks: what went wrong, what changes.

## Breach log

Every breach goes in the log, including ones not reported (Article 33(5)). Keep the log at [[LOCATION OF BREACH LOG]].

| Field | Entry |
| --- | --- |
| Reference | |
| Date and time we became aware | |
| Date and time it happened (if known) | |
| Who found it | |
| What happened | |
| Personal data involved | |
| Approximate number of people and records | |
| Businesses (workspaces) affected | |
| Likely consequences | |
| Containment and fixes | |
| Risk to people: none / risk / high risk, and why | |
| Customers told (when, by whom) | |
| ICO told (when, reference) or why not | |
| People told (when, how) or why not | |
| Review date and outcome | |
