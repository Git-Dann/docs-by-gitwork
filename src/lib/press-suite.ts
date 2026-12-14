/**
 * The business suite (§337): Press templates for the documents a small business runs on.
 *
 * Every one of these is a Press document — a real .docx in the business's own branding, edited in
 * Press and sent as Word or PDF. They replace the Blocks templates over time: Blocks stays for the
 * documents whose numbers feed Money and e-sign, and the suite is where everything else starts.
 *
 * This file is the CATALOGUE only: names, groups, what each is for, and how it is numbered. It is
 * shared with the browser (the gallery reads it), so it holds no document text. The text is built
 * on the server, from the business's identity and the client's record, in
 * `src/server/documents/press-suite/`.
 *
 * Who can use it: Admins and Super Admins (`canUseBusinessSuite`), checked on the server when a
 * document is created and in the library before the door is shown.
 */

import type { DocumentType, PressCover } from "@/types/proposal";

export type SuiteGroup = "Sales" | "Finance" | "Legal" | "People" | "Delivery";

export const SUITE_GROUPS: { id: SuiteGroup; blurb: string }[] = [
  { id: "Sales", blurb: "Winning the work" },
  { id: "Finance", blurb: "Getting paid" },
  { id: "Legal", blurb: "Agreeing the terms" },
  { id: "People", blurb: "Bringing people on" },
  { id: "Delivery", blurb: "Running the work" },
];

export interface SuiteTemplate {
  id: string;
  name: string;
  group: SuiteGroup;
  /** One line: what it is and when to use it. Shown on the gallery card. */
  description: string;
  /**
   * The front cover, or `none` for a letterhead document (invoices, quotes, letters) where a
   * full-page cover would be absurd.
   */
  cover: PressCover | "none";
  /**
   * How it is numbered. A Blocks document type shares that type's counter, so a Press SOW and a
   * Blocks SOW can never be given the same number. A prefix is its own series, numbered after the
   * highest already used (invoices must run in one unbroken sequence).
   */
  series: { documentType: DocumentType } | { prefix: string };
  /** Whether it is about a client. The gallery asks for one; it fills the client's details in. */
  forClient: boolean;
}

export const SUITE_TEMPLATES: SuiteTemplate[] = [
  // ── Sales ──
  { id: "proposal", name: "Proposal", group: "Sales", description: "The case for the work: the problem, the approach, the plan, the price and what happens next.", cover: "dark", series: { documentType: "PROPOSAL" }, forClient: true },
  { id: "quote", name: "Quote", group: "Sales", description: "A priced, itemised offer that is valid for 30 days and accepted by signing it.", cover: "none", series: { prefix: "QUO" }, forClient: true },
  { id: "sow", name: "Statement of work", group: "Sales", description: "One piece of work under the master agreement: scope, deliverables, milestones, fees and acceptance.", cover: "light", series: { documentType: "SOW" }, forClient: true },
  { id: "change-order", name: "Change order", group: "Sales", description: "A change to agreed scope, with its effect on cost and timeline, signed before the work starts.", cover: "simple", series: { documentType: "CO" }, forClient: true },

  // ── Finance ──
  { id: "invoice", name: "Invoice", group: "Finance", description: "A VAT invoice with line items, totals, payment terms and bank details.", cover: "none", series: { prefix: "INV" }, forClient: true },
  { id: "deposit-invoice", name: "Deposit invoice", group: "Finance", description: "The upfront payment that starts the work, against the signed proposal or SOW.", cover: "none", series: { prefix: "INV" }, forClient: true },
  { id: "credit-note", name: "Credit note", group: "Finance", description: "Cancels all or part of an invoice already issued, referencing it by number.", cover: "none", series: { prefix: "CN" }, forClient: true },
  { id: "receipt", name: "Payment receipt", group: "Finance", description: "Confirms a payment received, against which invoice, and what is still owed.", cover: "none", series: { prefix: "RCT" }, forClient: true },
  { id: "payment-reminder", name: "Payment reminder", group: "Finance", description: "A firm, polite letter for an overdue invoice, citing the statutory late-payment rights.", cover: "none", series: { prefix: "LTR" }, forClient: true },

  // ── Legal ──
  { id: "nda", name: "Mutual NDA", group: "Legal", description: "Two-way confidentiality for scoping and early conversations, before any work is agreed.", cover: "simple", series: { documentType: "NDA" }, forClient: true },
  { id: "msa", name: "Master services agreement", group: "Legal", description: "The framework every SOW sits under: IP, liability, payment, confidentiality and termination.", cover: "simple", series: { documentType: "MSA" }, forClient: true },
  { id: "sla", name: "Service level agreement", group: "Legal", description: "Support hours, priorities, response and resolution targets, and what happens when they are missed.", cover: "simple", series: { documentType: "SLA" }, forClient: true },
  { id: "dpa", name: "Data processing agreement", group: "Legal", description: "UK GDPR Article 28 terms for when you process personal data on a client's behalf.", cover: "simple", series: { documentType: "DSA" }, forClient: true },
  { id: "terms-of-business", name: "Terms of business", group: "Legal", description: "Your standard terms for smaller jobs that don't warrant a master agreement.", cover: "simple", series: { prefix: "TOB" }, forClient: false },

  // ── People ──
  { id: "contractor-agreement", name: "Contractor agreement", group: "People", description: "Engages an independent contractor: services, fees, IP assignment, confidentiality and IR35 status.", cover: "simple", series: { prefix: "ICA" }, forClient: false },
  { id: "offer-letter", name: "Offer letter", group: "People", description: "Offers a role: title, start date, salary, hours, holiday, probation and the conditions of the offer.", cover: "none", series: { prefix: "OFR" }, forClient: false },
  { id: "letter", name: "Letter", group: "People", description: "A plain letter on your letterhead, for anything formal that isn't one of the others.", cover: "none", series: { prefix: "LTR" }, forClient: false },

  // ── Delivery ──
  { id: "kickoff-brief", name: "Project kickoff brief", group: "Delivery", description: "Goals, scope, team, ways of working, risks and the first two weeks, agreed on day one.", cover: "light", series: { documentType: "BRIEF" }, forClient: true },
  { id: "status-report", name: "Status report", group: "Delivery", description: "Where the work stands: RAG status, done, next, risks, decisions needed and budget.", cover: "simple", series: { documentType: "REPORT" }, forClient: true },
  { id: "meeting-minutes", name: "Meeting minutes", group: "Delivery", description: "Who attended, what was decided, and who is doing what by when.", cover: "none", series: { prefix: "MIN" }, forClient: true },
  { id: "prd", name: "Product requirements", group: "Delivery", description: "What to build and why: users, problems, requirements, success measures and what is out of scope.", cover: "light", series: { prefix: "PRD" }, forClient: true },
  { id: "tech-spec", name: "Technical specification", group: "Delivery", description: "How it will be built: architecture, data, interfaces, security, testing and rollout.", cover: "light", series: { prefix: "SPEC" }, forClient: true },
  { id: "handover", name: "Handover", group: "Delivery", description: "What was delivered, where everything lives, how to run it, and who owns what from here.", cover: "light", series: { documentType: "HANDOVER" }, forClient: true },
  { id: "feedback", name: "Project feedback", group: "Delivery", description: "A short questionnaire for the client at the end of a project, scored and open-ended.", cover: "none", series: { prefix: "FDB" }, forClient: true },
];

export function suiteTemplate(id: string): SuiteTemplate | undefined {
  return SUITE_TEMPLATES.find((t) => t.id === id);
}

export const SUITE_TEMPLATE_IDS = SUITE_TEMPLATES.map((t) => t.id) as [string, ...string[]];
