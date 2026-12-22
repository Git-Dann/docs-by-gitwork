/**
 * A workspace's branding, as stored on `Workspace.branding` (Json) — the one shape the server
 * parser, the settings form and the document renderer share (CLAUDE.md §271).
 *
 * The first six fields are the document defaults that have existed since June 2026, and the parser
 * still returns all six on every read, filled with their defaults, exactly as before: Gitwork's
 * stored branding parses to the same object it always did. Everything added since is optional and
 * only appears when it is actually stored, so an unbranded workspace reads byte-for-byte as it did.
 *
 * Pure: no Prisma, no server imports, so the client hook and the tests use it directly.
 */

import {
  isBodyFontId,
  isDocFontId,
  isPressCover,
  parseLetterhead,
  type DocFontId,
  type DocLetterhead,
} from "@/lib/doc-theme";
import type { PressCover } from "@/types/proposal";

export interface WorkspaceLegalBranding {
  /** Registered company name, e.g. "Acme Studio Ltd". */
  legalName?: string;
  companyNumber?: string;
  vatNumber?: string;
  /** Registered office, one line. */
  address?: string;
  email?: string;
  /** Bare domain or full URL; the identity resolver adds https:// when it is missing. */
  website?: string;
  phone?: string;
}

export interface WorkspaceBranding {
  // ── Document defaults (since June 2026) ──
  /** The document cover's logo. Also read as the light app logo when `logoLightUrl` is unset. */
  brandLogoUrl?: string;
  coverTopAccentUrl?: string;
  coverBottomAccentUrl?: string;
  defaultConfidentialityInternal?: string;
  defaultConfidentialityExternal?: string;
  defaultBrandLockup?: "GITWORK" | "CLIENT_X_GITWORK";

  // ── Letterhead overrides for the document render ──
  /**
   * The business's name. On a document it is the running-header label (upper-cased); an explicit
   * empty string de-brands the render (no wordmark, no letterhead strip).
   */
  companyName?: string;
  /** The cover's bottom letterhead strip, verbatim. Empty arrays render no strip. */
  companyFooter?: { left?: string[]; right?: string[] };

  // ── Branding across the platform (Phase 4) ──
  /** What the app calls itself in tabs and chrome. Unset: "Foundry". */
  productName?: string;
  logoLightUrl?: string;
  logoDarkUrl?: string;
  /** A square mark, for small places (OG cards, the collapsed sidebar). */
  markUrl?: string;
  faviconUrl?: string;
  /** `#RRGGBB`. Drives the `--brand-*` scale, clamped for contrast in both themes. */
  accentHex?: string;
  legal?: WorkspaceLegalBranding;
  /** A plain-text line or two under every email the workspace sends. */
  emailFooter?: string;
  /** Show "Powered by Foundry" on client-facing pages. Unset counts as yes. */
  poweredByFoundry?: boolean;

  // ── Document theme (§423, src/lib/doc-theme.ts). Never read for Gitwork. ──
  /** A face from `DOC_FONTS`, for headings and the cover title. */
  docHeadingFont?: DocFontId;
  /** A body face from `DOC_FONTS`. */
  docBodyFont?: DocFontId;
  /** `#RRGGBB`: eyebrows, the cover accent, links. Unset: the accent colour. */
  docPrimaryHex?: string;
  /** `#RRGGBB`: the dark cover's panel. */
  docSecondaryHex?: string;
  /** The Press cover a new document starts with. */
  coverStyle?: PressCover;
  /** A picture for the Blocks cover when a document has none of its own. */
  coverImageUrl?: string;
  letterhead?: DocLetterhead;
}

export const EMPTY_WORKSPACE_BRANDING: WorkspaceBranding = {
  brandLogoUrl: "",
  coverTopAccentUrl: "",
  coverBottomAccentUrl: "",
  defaultConfidentialityInternal: "Confidential — Internal use only.",
  defaultConfidentialityExternal: "Confidential. Subject to NDA.",
  defaultBrandLockup: "GITWORK",
};

export const LEGAL_BRANDING_KEYS = [
  "legalName",
  "companyNumber",
  "vatNumber",
  "address",
  "email",
  "website",
  "phone",
] as const satisfies readonly (keyof WorkspaceLegalBranding)[];

const OPTIONAL_STRING_KEYS = [
  "companyName",
  "productName",
  "logoLightUrl",
  "logoDarkUrl",
  "markUrl",
  "faviconUrl",
  "emailFooter",
  "coverImageUrl",
] as const satisfies readonly (keyof WorkspaceBranding)[];

export const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * Parse the stored Json. The six document defaults always come back (with defaults); every other
 * field comes back only when it is stored and the right type. Unknown keys are dropped.
 */
export function parseWorkspaceBranding(value: unknown): WorkspaceBranding {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...EMPTY_WORKSPACE_BRANDING };
  }
  const v = value as Record<string, unknown>;
  const lockup = v.defaultBrandLockup === "CLIENT_X_GITWORK" ? "CLIENT_X_GITWORK" : "GITWORK";
  const out: WorkspaceBranding = {
    brandLogoUrl: typeof v.brandLogoUrl === "string" ? v.brandLogoUrl : "",
    coverTopAccentUrl: typeof v.coverTopAccentUrl === "string" ? v.coverTopAccentUrl : "",
    coverBottomAccentUrl: typeof v.coverBottomAccentUrl === "string" ? v.coverBottomAccentUrl : "",
    defaultConfidentialityInternal:
      typeof v.defaultConfidentialityInternal === "string"
        ? v.defaultConfidentialityInternal
        : EMPTY_WORKSPACE_BRANDING.defaultConfidentialityInternal,
    defaultConfidentialityExternal:
      typeof v.defaultConfidentialityExternal === "string"
        ? v.defaultConfidentialityExternal
        : EMPTY_WORKSPACE_BRANDING.defaultConfidentialityExternal,
    defaultBrandLockup: lockup,
  };

  for (const key of OPTIONAL_STRING_KEYS) {
    if (typeof v[key] === "string") out[key] = v[key] as string;
  }
  if (typeof v.accentHex === "string" && HEX_COLOUR.test(v.accentHex)) out.accentHex = v.accentHex;
  if (typeof v.poweredByFoundry === "boolean") out.poweredByFoundry = v.poweredByFoundry;

  // §423: the document theme. Anything not on the vetted lists is dropped, so a bad value can
  // never reach a renderer.
  if (isDocFontId(v.docHeadingFont)) out.docHeadingFont = v.docHeadingFont;
  if (isBodyFontId(v.docBodyFont)) out.docBodyFont = v.docBodyFont;
  if (typeof v.docPrimaryHex === "string" && HEX_COLOUR.test(v.docPrimaryHex)) out.docPrimaryHex = v.docPrimaryHex;
  if (typeof v.docSecondaryHex === "string" && HEX_COLOUR.test(v.docSecondaryHex)) out.docSecondaryHex = v.docSecondaryHex;
  if (isPressCover(v.coverStyle)) out.coverStyle = v.coverStyle;
  const letterhead = parseLetterhead(v.letterhead);
  if (letterhead) out.letterhead = letterhead;

  if (v.companyFooter && typeof v.companyFooter === "object" && !Array.isArray(v.companyFooter)) {
    const footer = v.companyFooter as Record<string, unknown>;
    const left = stringList(footer.left);
    const right = stringList(footer.right);
    out.companyFooter = {
      ...(left ? { left } : {}),
      ...(right ? { right } : {}),
    };
  }

  if (v.legal && typeof v.legal === "object" && !Array.isArray(v.legal)) {
    const raw = v.legal as Record<string, unknown>;
    const legal: WorkspaceLegalBranding = {};
    for (const key of LEGAL_BRANDING_KEYS) {
      if (typeof raw[key] === "string") legal[key] = raw[key] as string;
    }
    out.legal = legal;
  }

  return out;
}
