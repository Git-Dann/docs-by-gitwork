/**
 * Who a workspace is, everywhere it shows (CLAUDE.md §271, docs/multi-tenant-roadmap.md Phase 4).
 *
 * `workspaceIdentity({ slug, name, branding })` is the one resolver the app chrome, the document
 * render, the emails and the public token pages read. It is pure, so it is the same on the server
 * and in the browser, and it is tested directly.
 *
 * ⚠️ THE RULE: for Gitwork it returns exactly what was hard-coded before this existed. Its legal
 * identity is `GITWORK` from src/lib/gitwork.ts, its logos are Foundry's, there is no accent, and
 * every formatter below hands back the very string `gitwork.ts` would. A Gitwork-unchanged test
 * asserts that formatter by formatter. Gitwork's stored branding still steers the documents it
 * always steered (cover logo, letterhead overrides), and nothing else.
 *
 * For any other business: its own branding, with neutral fallbacks. Never Gitwork's details: a
 * legal field it has not filled in is left out, not borrowed.
 */

import {
  GITWORK,
  companyDisclosureLine,
  letterheadLines,
  letterheadShort,
  registeredPartyDetailLines,
} from "@/lib/gitwork";
import { HOME_WORKSPACE_SLUG } from "@/lib/platform-rules";
import { HEX_COLOUR, type WorkspaceBranding } from "@/lib/workspace-branding";

export const FOUNDRY_PRODUCT_NAME = "Foundry";

export interface WorkspaceLegalIdentity {
  /** Trading name, as a reader sees it in prose. */
  name: string;
  /** Registered company name. Falls back to the trading name. */
  legalName: string;
  companyNumber: string;
  vatNumber: string;
  /** Gitwork's is "England and Wales"; empty for others (they write it into the address if they want it). */
  jurisdiction: string;
  address: string;
  /** The letterhead form of the address (Gitwork drops "Manchester"). */
  addressShort: string;
  email: string;
  /** Bare domain, e.g. "gitwork.co.uk". */
  website: string;
  /** Full URL, e.g. "https://gitwork.co.uk". */
  url: string;
  phone: string;
}

export interface WorkspaceIdentity {
  isGitwork: boolean;
  slug: string;
  /** What the app calls itself: "Foundry" unless the business renamed it. */
  productName: string;
  /** The business's name. */
  companyName: string;
  legal: WorkspaceLegalIdentity;
  /** Gitwork's positioning line; empty for others. */
  strapline: string;
  /** App-chrome logos. Null means Foundry's own. */
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  markUrl: string | null;
  faviconUrl: string | null;
  /** `#RRGGBB`, or null for Foundry's own blue. Always null for Gitwork. */
  accentHex: string | null;
  /** The display name emails are sent from. */
  emailFromName: string;
  /** Plain-text footer line(s) for emails. Null means the default footer. */
  emailFooter: string | null;
  /**
   * The footer line on client-facing pages. "gitwork" keeps Gitwork's own "Powered by Gitwork";
   * "foundry" is the neutral "Powered by Foundry"; null shows nothing.
   */
  poweredBy: "gitwork" | "foundry" | null;
}

export interface WorkspaceIdentityInput {
  slug: string | null | undefined;
  name: string | null | undefined;
  branding?: WorkspaceBranding | null;
}

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function bareDomain(website: string): string {
  return website.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

const GITWORK_LEGAL: WorkspaceLegalIdentity = {
  name: GITWORK.name,
  legalName: GITWORK.legalName,
  companyNumber: GITWORK.companyNumber,
  vatNumber: GITWORK.vatNumber,
  jurisdiction: GITWORK.jurisdiction,
  address: GITWORK.registeredOffice,
  addressShort: GITWORK.registeredOfficeShort,
  email: GITWORK.email,
  website: GITWORK.website,
  url: GITWORK.url,
  phone: "",
};

/** Gitwork's identity, for a caller that has no workspace (the API key, an unknown token). */
export const GITWORK_IDENTITY: WorkspaceIdentity = Object.freeze({
  isGitwork: true,
  slug: HOME_WORKSPACE_SLUG,
  productName: FOUNDRY_PRODUCT_NAME,
  companyName: GITWORK.name,
  legal: GITWORK_LEGAL,
  strapline: GITWORK.strapline,
  logoLightUrl: null,
  logoDarkUrl: null,
  markUrl: null,
  faviconUrl: null,
  accentHex: null,
  emailFromName: GITWORK.name,
  emailFooter: null,
  poweredBy: "gitwork",
}) as WorkspaceIdentity;

export function isGitworkSlug(slug: string | null | undefined): boolean {
  return slug === HOME_WORKSPACE_SLUG;
}

export function workspaceIdentity({ slug, name, branding }: WorkspaceIdentityInput): WorkspaceIdentity {
  if (isGitworkSlug(slug)) return GITWORK_IDENTITY;

  const b = branding ?? {};
  const companyName = clean(b.companyName) || clean(name) || "Your business";
  const legal = b.legal ?? {};
  const website = bareDomain(clean(legal.website));
  const address = clean(legal.address);
  return {
    isGitwork: false,
    slug: clean(slug),
    productName: clean(b.productName) || FOUNDRY_PRODUCT_NAME,
    companyName,
    legal: {
      name: companyName,
      legalName: clean(legal.legalName) || companyName,
      companyNumber: clean(legal.companyNumber),
      vatNumber: clean(legal.vatNumber),
      jurisdiction: "",
      address,
      addressShort: address,
      email: clean(legal.email),
      website,
      url: website ? `https://${website}` : "",
      phone: clean(legal.phone),
    },
    strapline: "",
    logoLightUrl: clean(b.logoLightUrl) || clean(b.brandLogoUrl) || null,
    logoDarkUrl: clean(b.logoDarkUrl) || null,
    markUrl: clean(b.markUrl) || null,
    faviconUrl: clean(b.faviconUrl) || null,
    accentHex: b.accentHex && HEX_COLOUR.test(b.accentHex) ? b.accentHex.toUpperCase() : null,
    emailFromName: companyName,
    emailFooter: clean(b.emailFooter) || null,
    poweredBy: b.poweredByFoundry === false ? null : "foundry",
  };
}

// ── Formatters: each returns gitwork.ts's own string for Gitwork ──────────────

/** "Gitwork Group Ltd · Company No. … · VAT … · Registered in England and Wales" */
export function disclosureLineFor(identity: WorkspaceIdentity): string {
  if (identity.isGitwork) return companyDisclosureLine();
  const { legal } = identity;
  return [
    legal.legalName,
    legal.companyNumber ? `Company No. ${legal.companyNumber}` : "",
    legal.vatNumber ? `VAT ${legal.vatNumber}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The cover's two-line letterhead block (upper-cased). */
export function letterheadLinesFor(identity: WorkspaceIdentity, separator: "/" | "·" = "/"): string[] {
  if (identity.isGitwork) return letterheadLines(separator);
  const { legal } = identity;
  const gap = `  ${separator}  `;
  return [
    [
      legal.legalName,
      legal.companyNumber ? `Company no. ${legal.companyNumber}` : "",
      legal.vatNumber ? `VAT reg. ${legal.vatNumber}` : "",
    ]
      .filter(Boolean)
      .join(gap)
      .toUpperCase(),
    legal.addressShort.toUpperCase(),
  ].filter(Boolean);
}

/** The running page header's short legal line. */
export function letterheadShortFor(identity: WorkspaceIdentity): string {
  if (identity.isGitwork) return letterheadShort();
  const { legal } = identity;
  return [legal.legalName, legal.companyNumber ? `Company no. ${legal.companyNumber}` : ""]
    .filter(Boolean)
    .join("  ·  ")
    .toUpperCase();
}

/** The contractual identification clause inside a party's preamble. */
export function registeredPartyDetailLinesFor(identity: WorkspaceIdentity): string[] {
  if (identity.isGitwork) return registeredPartyDetailLines();
  const { legal } = identity;
  return [
    legal.companyNumber ? `a company registered under number ${legal.companyNumber}` : "",
    legal.address ? `whose registered office is at ${legal.address}` : "",
  ].filter(Boolean);
}

/** The cover's bottom letterhead strip. */
export function coverFooterFor(identity: WorkspaceIdentity): { left: string[]; right: string[] } {
  if (identity.isGitwork) {
    return {
      left: letterheadLines("/"),
      right: [GITWORK.strapline.toUpperCase(), GITWORK.website.toUpperCase()],
    };
  }
  return {
    left: letterheadLinesFor(identity, "/"),
    right: [identity.strapline, identity.legal.website].filter(Boolean).map((s) => s.toUpperCase()),
  };
}

/**
 * The cover's letterhead strip for another business (§423): its own address and footer lines
 * from the document theme's letterhead, else `coverFooterFor`. Never used for Gitwork.
 */
export function letterheadFooterFor(identity: WorkspaceIdentity, branding: WorkspaceBranding): { left: string[]; right: string[] } {
  const base = coverFooterFor(identity);
  const address = branding.letterhead?.addressLines ?? [];
  const footer = branding.letterhead?.footerLines ?? [];
  return {
    left: address.length ? [...base.left.slice(0, 1), ...address.map((l) => l.toUpperCase())] : base.left,
    right: footer.length ? footer.map((l) => l.toUpperCase()) : base.right,
  };
}

/**
 * The branding a document renderer reads (cover, running header). Gitwork's comes back untouched,
 * so its documents render exactly as they did. Another business gets its own name, letterhead and
 * logo filled in wherever it has not set an explicit override.
 */
export function documentBrandingFor(identity: WorkspaceIdentity, branding: WorkspaceBranding): WorkspaceBranding {
  if (identity.isGitwork) return branding;
  return {
    ...branding,
    companyName:
      branding.companyName === "" ? "" : (branding.companyName?.trim() || identity.companyName).toUpperCase(),
    companyFooter: branding.companyFooter ?? letterheadFooterFor(identity, branding),
    brandLogoUrl: (branding.brandLogoUrl ?? "").trim() || identity.logoLightUrl || "",
  };
}

/** Example values for an editor's empty field: the workspace's own, else a neutral example. */
export function placeholderEmail(identity: WorkspaceIdentity): string {
  return identity.legal.email || "hello@example.com";
}
export function placeholderUrl(identity: WorkspaceIdentity): string {
  return identity.legal.url || "https://example.com";
}

/** The footer line on a client-facing page, or null for none. */
export function poweredByLabel(identity: WorkspaceIdentity): string | null {
  if (identity.poweredBy === "gitwork") return "Powered by Gitwork";
  if (identity.poweredBy === "foundry") return "Powered by Foundry";
  return null;
}

/** Who a Care reply is from (§423): "Gitwork Support" for Gitwork, the business's name otherwise. */
export function supportAuthorLabel(identity: WorkspaceIdentity): string {
  return `${identity.companyName} Support`;
}

/**
 * The address a client forwards their support inbox to (§423). Gitwork's is its own plus-address.
 * Another business's is a plus-address on the email it gave in Branding, or null when it gave
 * none: Care then shows no forwarding address rather than one at Gitwork.
 */
export function careIntakeAddress(identity: WorkspaceIdentity, clientSlug: string): string | null {
  if (identity.isGitwork) return `support+${clientSlug}@gitwork.co.uk`;
  const email = identity.legal.email.trim();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return null;
  const local = email.slice(0, at).split("+")[0];
  return `${local}+${clientSlug}${email.slice(at)}`;
}

/**
 * Who a Pulse report is from: its "Talk to" button and powered-by line. Undefined for Gitwork,
 * whose own closing words are the report's default.
 */
export function reportBrand(identity: WorkspaceIdentity): { companyName: string; href: string; poweredBy: string | null } | undefined {
  if (identity.isGitwork) return undefined;
  return {
    companyName: identity.companyName,
    href: identity.legal.url || (identity.legal.email ? `mailto:${identity.legal.email}` : ""),
    poweredBy: poweredByLabel(identity),
  };
}

/**
 * The DocuSeal field name a supplier's signature block uses. Gitwork's documents (and every
 * document already sent) keep "Gitwork Signature"; another business's new ones get a neutral
 * name. The name only has to match within one document, so the two never meet.
 */
export const SUPPLIER_SIGNATURE_VARIABLE = "Supplier Signature";
export function supplierSignatureVariable(identity: WorkspaceIdentity): string {
  return identity.isGitwork ? "Gitwork Signature" : SUPPLIER_SIGNATURE_VARIABLE;
}

/**
 * The text a contract blueprint names its supplier by, mapped to this business. Gitwork's map is
 * empty: its blueprints are written in its own name already.
 *
 * Longest first, so "Gitwork Group Ltd" is replaced before "Gitwork".
 */
export function supplierReplacements(identity: WorkspaceIdentity): Array<[string, string]> {
  if (identity.isGitwork) return [];
  const { legal } = identity;
  const pairs: Array<[string, string]> = [
    // §423: whole phrases first, so they read as the business rather than "Foundry by Acme".
    ["Gitwork Signature", SUPPLIER_SIGNATURE_VARIABLE],
    ["Foundry by Gitwork", identity.companyName],
    ["Docs by Gitwork", identity.companyName],
    [registeredPartyDetailLines().join(" "), registeredPartyDetailLinesFor(identity).join(" ")],
    [GITWORK.registeredOffice, legal.address],
    [GITWORK.registeredOfficeShort, legal.addressShort],
    [GITWORK.legalName, legal.legalName],
    [`Company no. ${GITWORK.companyNumber}`, legal.companyNumber ? `Company no. ${legal.companyNumber}` : ""],
    ["Salford Quays, Manchester", legal.address],
    [GITWORK.email, legal.email],
    [GITWORK.url, legal.url],
    [GITWORK.website, legal.website],
    [GITWORK.name.toUpperCase(), identity.companyName.toUpperCase()],
    [GITWORK.name, identity.companyName],
  ];
  return pairs.sort((a, b) => b[0].length - a[0].length);
}

/**
 * What the pairs cannot map (§423): a Gitwork address on another domain (`gitwork.io`,
 * `privacy@gitwork.co.uk`) becomes the business's own email or a visible `[link]` gap, never a
 * link to Gitwork. Only ever called for another business.
 */
function scrubGitworkEmails(text: string, identity: WorkspaceIdentity): string {
  if (!/gitwork/i.test(text)) return text;
  return text.replace(/[\w.+-]+@gitwork\.[a-z.]*[a-z]/gi, identity.legal.email || "[email]");
}

function scrubGitworkContacts(text: string, identity: WorkspaceIdentity): string {
  if (!/gitwork/i.test(text)) return text;
  return scrubGitworkEmails(text, identity)
    .replace(/https?:\/\/(?:www\.)?gitwork\.[a-z.]*[a-z](?:\/[^\s)"'<>]*[^\s)"'<>.,;:])?/gi, identity.legal.url || "[link]")
    .replace(/\b(?:www\.)?gitwork\.(?:co\.uk|io|com)\b/gi, identity.legal.website || "[website]");
}

/** Keys whose values are enums or theme ids that merely contain the word, never copy. */
const ENUM_KEYS = new Set(["brandLockup", "defaultBrandLockup", "docTheme", "theme", "key", "id"]);

/** Replace a blueprint's Gitwork wording with this business's, through any JSON value. */
export function rebrandValue<T>(value: T, identity: WorkspaceIdentity): T {
  const pairs = supplierReplacements(identity);
  if (pairs.length === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      // Gitwork addresses first, so the domain pair below can't turn one into a guess.
      let s = scrubGitworkEmails(v, identity);
      for (const [from, to] of pairs) s = s.split(from).join(to);
      return scrubGitworkContacts(s, identity);
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, ENUM_KEYS.has(k) ? x : walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}
