/**
 * Foundry's own legal documents and the switches around them (CLAUDE.md §425).
 *
 * The documents themselves are Markdown in `docs/legal/*.md`, rendered at build time at
 * `/foundry/legal/<slug>`. This module holds what code needs to know about them: the list, the
 * one switch that says whether a lawyer has reviewed them, and the Terms version people accept.
 *
 * These are FOUNDRY's documents (the SaaS other businesses buy). `/privacy`, `/terms`, `/cookies`,
 * `/security` and `/legal` still 308 to gitwork.co.uk: those are the agency's own, and stay so.
 *
 * Pure: no database, no file system. `src/server/legal/documents.ts` reads the files.
 */

import { GITWORK } from "@/lib/gitwork";

/**
 * Flip to `true` once Dan (and whoever reviews them) has signed the documents off. While it is
 * false every legal page shows a "Draft, not yet reviewed" banner. The one place to change.
 */
export const LEGAL_REVIEWED = false;

/**
 * The Terms of Service version people accept. Change it when the Terms (or the privacy notice)
 * change in a way people must be asked to accept again: every member of a business other than
 * Gitwork is then shown a banner asking them to review and accept. Gitwork's own staff are never
 * asked; they are employees, not customers.
 */
export const TERMS_VERSION = "2026-12-22";

/** The date shown as "Last updated" on every document, and its version label. */
export const LEGAL_LAST_UPDATED = "2026-12-22";
export const LEGAL_VERSION_LABEL = "Draft 1";

export const LEGAL_BASE_PATH = "/foundry/legal";

export interface LegalDocument {
  slug: string;
  title: string;
  /** One line for the index and the page's meta description. */
  summary: string;
}

/** Every published document, in the order the nav lists them. Each has `docs/legal/<slug>.md`. */
export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  { slug: "privacy-notice", title: "Privacy notice", summary: "What personal data Foundry holds, why, for how long, and your rights." },
  { slug: "terms-of-service", title: "Terms of Service", summary: "The agreement between Gitwork and a business that uses Foundry." },
  { slug: "data-processing-agreement", title: "Data Processing Agreement", summary: "How Gitwork processes personal data on a customer's behalf (UK and EU GDPR Article 28)." },
  { slug: "subprocessors", title: "Sub-processors", summary: "The companies that process personal data for Foundry, and where." },
  { slug: "cookie-policy", title: "Cookie policy", summary: "The cookies Foundry sets, and why each one is needed." },
  { slug: "acceptable-use-policy", title: "Acceptable use policy", summary: "What you may not use Foundry for." },
  { slug: "security-overview", title: "Security overview", summary: "How Foundry protects the data it holds." },
  { slug: "data-retention-schedule", title: "Data retention schedule", summary: "How long each kind of data is kept." },
  { slug: "ai-transparency", title: "AI transparency", summary: "Which features use AI, which providers, and how to turn them off." },
  { slug: "accessibility-statement", title: "Accessibility statement", summary: "How accessible Foundry is, and how to tell us when it isn't." },
  { slug: "ccpa-notice-at-collection", title: "Notice at collection (California)", summary: "The short notice California law asks for when personal information is collected." },
] as const;

/** The two working pages beside the documents. Not Markdown. */
export const PRIVACY_CHOICES_PATH = `${LEGAL_BASE_PATH}/privacy-choices`;
export const PRIVACY_REQUEST_PATH = `${LEGAL_BASE_PATH}/privacy-request`;

export function legalPath(slug: string): string {
  return `${LEGAL_BASE_PATH}/${slug}`;
}

export function findLegalDocument(slug: string): LegalDocument | null {
  return LEGAL_DOCUMENTS.find((d) => d.slug === slug) ?? null;
}

/** The footer links every public Foundry page carries. */
export const LEGAL_FOOTER_LINKS: readonly { label: string; href: string }[] = [
  { label: "Privacy", href: legalPath("privacy-notice") },
  { label: "Terms", href: legalPath("terms-of-service") },
  { label: "Cookies", href: legalPath("cookie-policy") },
  { label: "Your privacy choices", href: PRIVACY_CHOICES_PATH },
];

/**
 * Facts the documents quote, filled in at render from the one source of truth for each, so a
 * document never carries a second copy of the company number. Written in the Markdown as
 * `{{NAME}}`. An unknown token is left as it is, so a typo shows on the page rather than vanishing.
 */
export const LEGAL_TOKENS: Readonly<Record<string, string>> = {
  COMPANY_LEGAL_NAME: GITWORK.legalName,
  COMPANY_NAME: GITWORK.name,
  COMPANY_NUMBER: GITWORK.companyNumber,
  COMPANY_JURISDICTION: GITWORK.jurisdiction,
  REGISTERED_OFFICE: GITWORK.registeredOffice,
  CONTACT_EMAIL: GITWORK.email,
  SERVICE_URL: "https://foundry.gitwork.co.uk",
  LAST_UPDATED: LEGAL_LAST_UPDATED,
  TERMS_VERSION,
  PRIVACY_REQUEST_URL: `https://foundry.gitwork.co.uk${PRIVACY_REQUEST_PATH}`,
  PRIVACY_CHOICES_URL: `https://foundry.gitwork.co.uk${PRIVACY_CHOICES_PATH}`,
};

export function fillLegalTokens(markdown: string): string {
  return markdown.replace(/\{\{([A-Z_]+)\}\}/g, (whole, name: string) => LEGAL_TOKENS[name] ?? whole);
}

/** `[[LIKE THIS]]`: a value Dan must fill in before the documents are reviewed. */
export const PLACEHOLDER_RE = /\[\[([^\]<>]+)\]\]/g;

export function listPlaceholders(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(PLACEHOLDER_RE)].map((m) => m[1].trim()))];
}

/**
 * Global Privacy Control: a browser that sends `Sec-GPC: 1` is asking not to have the person's
 * data sold or shared. California treats it as a valid opt-out (CCPA regulations, section 7025), as do Colorado
 * and others. Only the exact value "1" counts, per the GPC specification.
 */
export function gpcRequested(headers: Pick<Headers, "get">): boolean {
  return headers.get("sec-gpc")?.trim() === "1";
}

/**
 * Should this person be asked to review the current Terms? Never in Gitwork's own workspace, never
 * when they have accepted this version. Non-blocking: the app shows a banner, nothing more.
 */
export function needsTermsReview(input: { isGitwork: boolean; acceptedVersion: string | null | undefined }): boolean {
  if (input.isGitwork) return false;
  return input.acceptedVersion !== TERMS_VERSION;
}
