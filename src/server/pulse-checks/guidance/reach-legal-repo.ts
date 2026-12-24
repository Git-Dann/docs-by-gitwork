import type { GuidanceTable } from "./types";

/** Reach: privacy and licensing evidence read from the source repository. */
export const REACH_LEGAL_REPO_GUIDANCE: GuidanceTable = {
  legal_depth_consent_receipt: {
    problem: "Consent is stored without a record of what was agreed to",
    why: "A bare yes or no cannot show what the person saw, when, or for which purposes. If someone complains, you cannot prove they agreed.",
    fix: "Replace the boolean with a `consent_records` table holding user or anonymous id, purposes, the consent text version, choice, source, `granted_at` and `withdrawn_at`. Append a row for every change instead of overwriting. Read the latest row when deciding whether to email or track someone. No new personal data is needed.",
    effort: "M",
  },
  legal_depth_policy_acceptance_version: {
    problem: "Accepting the terms does not record which version was accepted",
    why: "When terms change, you cannot show which wording a given customer agreed to. That weakens you in a dispute over price, liability or cancellation.",
    fix: "At sign-up save `terms_version` (or a hash of the document) and `accepted_at` with the user id, in a table that keeps history. Keep every published version of the terms. When you publish a material change, compare the stored version with the current one and ask again if they differ.",
    effort: "S",
  },
  legal_depth_dsar_identity: {
    problem: "Privacy requests are handled without checking who is asking",
    why: "Someone could ask for another person's data, or have their account deleted, simply by knowing their email address. The privacy feature becomes the leak.",
    fix: "Require a signed-in session with a recent password or passkey check, or send a single-use link to the email on file before acting. Record the result as a `verificationStatus` on the request and refuse to export, correct or delete until it is verified. Do not ask for a passport when an email check is enough.",
    effort: "M",
  },
  legal_depth_processor_deletion: {
    problem: "Deleting a person's data may leave copies in other systems",
    why: "Someone who asked to be erased can still appear in search, analytics, the email tool or the support inbox. That breaks what you told them and what the law expects.",
    fix: "Run erasure as a tracked job with one step per system: primary database, search index, caches, file storage, analytics, email and support tools through their delete APIs, and a note of when backups expire. Store each step's result and retry failures. Verify by erasing a test user and searching every system for their email.",
    effort: "L",
  },
  legal_depth_retention_enforcement: {
    problem: "Data retention periods are not visibly enforced by a job",
    why: "Data you promised to delete can pile up for years, and everything you keep is something that can leak. A period written in a policy does nothing on its own.",
    fix: "Write a scheduled job per retention rule, for example a daily cron running `DELETE FROM events WHERE expires_at < now()` in batches, or a bucket lifecycle rule for files. Log how many rows each run removed and alert if a run fails or is skipped. If a job already exists under another name, point the reviewer to it.",
    effort: "M",
  },
  legal_depth_export_authorization: {
    problem: "Personal data exports lack a visible access check or expiry",
    why: "An export is everything about a person in one file. If the link can be guessed, reused or requested for someone else, that is a serious breach.",
    fix: "Take the user id from the session, never from the request, and ask for a recent sign-in. Write the file to private storage and return a signed URL that expires within minutes or hours, then delete it. Test it: request another user's export and expect 403, and open an expired link and expect it to fail.",
    effort: "M",
  },
  legal_depth_child_consent: {
    problem: "Ages are collected with no visible path for a child's guardian",
    why: "If children can use the service, some countries require a parent's agreement before you process their data. If the date of birth belongs to staff or adult customers only, this does not apply.",
    fix: "Decide whether children can use the product. If not, state the minimum age and refuse sign-up below it without storing the date of birth. If so, hold the account as pending, email a guardian a single-use approval link, and save who approved, when and for what. Check the age for each country with your adviser.",
    effort: "M",
  },
  legal_depth_consent_withdrawal: {
    problem: "Consent can be given but no way to withdraw it was found",
    why: "UK and EU law says withdrawing must be as easy as agreeing. People who cannot switch marketing or tracking off will complain or block you.",
    fix: "Add a preferences page with the same toggles used to give consent, reachable from account settings and a permanent footer link such as \"Cookie settings\". Saving it should call a `withdrawConsent(purpose)` function that stops emails and tags at once, not at the next sign-in. Test each purpose by withdrawing it and watching what is sent.",
    effort: "M",
  },
  gdpr_breach_notification: {
    problem: "No written data-breach procedure was found in the repository",
    why: "A reportable breach must reach the regulator within 72 hours of you becoming aware of it, and nobody writes a good plan during one. It may already live in your handbook.",
    fix: "Write one page: who decides, how to contain it, what to record, how to judge the risk to people, how to report (the ICO in the UK, your lead authority in the EU) and when to tell those affected. Include contact numbers and a template message. Keep it in `docs/security/breach-procedure.md` or your handbook, and rehearse it once.",
    effort: "M",
  },
  gdpr_records_processing: {
    problem: "No record of processing activities was found in the repository",
    why: "Most organisations covered by GDPR must keep a list of what personal data they use and why, and a regulator can ask for it. It is often kept outside the code, which is fine.",
    fix: "Create a simple table with one row per activity: purpose, whose data, what types, who receives it, transfers abroad, how long it is kept and how it is protected. The ICO publishes a free template. Update it when you add a vendor or a feature that stores new personal data.",
    effort: "M",
  },
  dependency_copyleft_licences: {
    problem: "A library you use has a licence that may oblige you to share your code",
    why: "GPL and AGPL libraries can require you to publish your own source, depending on how the software reaches people. Investors and buyers check for this, so it is cheaper to settle now.",
    fix: "Look at each library named in the finding. AGPL or SSPL matters even for a hosted service; GPL mostly matters if you distribute the software, such as an app or desktop build. Replace it with an MIT, BSD or Apache-2.0 alternative, or buy a commercial licence. If you believe your use is fine, get that confirmed by a lawyer and note it.",
    effort: "M",
  },
};
