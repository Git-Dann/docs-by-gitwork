/**
 * A business's document theme (CLAUDE.md §423): the faces, colours, cover and letterhead its
 * documents are made in.
 *
 * Stored on `Workspace.branding` beside the rest of its branding (src/lib/workspace-branding.ts);
 * `resolveDocTheme` turns what is stored into what a renderer reads.
 *
 * ⚠️ THE RULE: Gitwork has no document theme. `resolveDocTheme` returns null for it whatever is
 * stored, and every renderer treats null as "the house look, exactly as before". So nothing here
 * can change a byte of a Gitwork document.
 *
 * Pure: no Prisma, no server imports, so Settings, the renderers and the tests share it.
 */

import { PRESS_COVERS, type PressCover } from "@/types/proposal";
import type { WorkspaceBranding } from "@/lib/workspace-branding";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";

/**
 * The faces a document can be set in. Only faces Press can EMBED (the .ttf files committed in
 * `public/fonts/press`, see press-fonts.ts), so a .docx looks the same on the client's machine as
 * on ours. The web pages load the same faces from `@fontsource` already. `press-fonts.test.ts`
 * fails if one of these families has no embedded face.
 */
export const DOC_FONTS = [
  { id: "inter", family: "Inter", label: "Inter", kind: "Sans serif", css: `"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif`, body: true },
  { id: "fraunces", family: "Fraunces", label: "Fraunces", kind: "Serif", css: `"Fraunces Variable", "Fraunces", Georgia, serif`, body: true },
  { id: "dm-serif-display", family: "DM Serif Display", label: "DM Serif Display", kind: "Display serif", css: `"DM Serif Display", Georgia, serif`, body: false },
] as const;

export type DocFontId = (typeof DOC_FONTS)[number]["id"];
export type DocFont = (typeof DOC_FONTS)[number];

/** The house faces: what a document is set in when nothing is chosen. */
export const HOUSE_HEADING_FONT: DocFontId = "fraunces";
export const HOUSE_BODY_FONT: DocFontId = "inter";

export const DOC_LOGO_POSITIONS = ["left", "centre", "right"] as const;
export type DocLogoPosition = (typeof DOC_LOGO_POSITIONS)[number];

/** As stored on `WorkspaceBranding.letterhead`. */
export interface DocLetterhead {
  logoPosition?: DocLogoPosition;
  /** The business's address, a line each, on the cover's letterhead strip. */
  addressLines?: string[];
  /** Small print at the foot of every page. */
  footerLines?: string[];
}

/** At most this many lines in each letterhead list, of at most this length. */
export const LETTERHEAD_MAX_LINES = 4;
export const LETTERHEAD_MAX_LINE = 120;

export function docFont(id: string | null | undefined): DocFont | null {
  return DOC_FONTS.find((f) => f.id === id) ?? null;
}

export function isDocFontId(value: unknown): value is DocFontId {
  return typeof value === "string" && DOC_FONTS.some((f) => f.id === value);
}

export function isBodyFontId(value: unknown): value is DocFontId {
  return typeof value === "string" && DOC_FONTS.some((f) => f.id === value && f.body);
}

export function isPressCover(value: unknown): value is PressCover {
  return typeof value === "string" && (PRESS_COVERS as readonly string[]).includes(value);
}

export function isLogoPosition(value: unknown): value is DocLogoPosition {
  return typeof value === "string" && (DOC_LOGO_POSITIONS as readonly string[]).includes(value);
}

function lines(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim().slice(0, LETTERHEAD_MAX_LINE))
    .filter(Boolean)
    .slice(0, LETTERHEAD_MAX_LINES);
}

/** Parse a stored letterhead. Unknown or wrong-typed fields are dropped. */
export function parseLetterhead(value: unknown): DocLetterhead | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  const out: DocLetterhead = {};
  if (isLogoPosition(v.logoPosition)) out.logoPosition = v.logoPosition;
  const address = lines(v.addressLines);
  const footer = lines(v.footerLines);
  if (address) out.addressLines = address;
  if (footer) out.footerLines = footer;
  return out;
}

/** What a renderer reads. Every field is filled; null means "the house default". */
export interface DocTheme {
  headingFont: DocFont;
  bodyFont: DocFont;
  /** `#RRGGBB`: eyebrows, the cover accent, links, the e-sign button. Null: the house violet. */
  primaryHex: string | null;
  /** `#RRGGBB`: the dark cover's panel. Null: the house ink. */
  secondaryHex: string | null;
  /** The Press cover a new document gets when none is chosen. Null: the caller's own default. */
  coverStyle: PressCover | null;
  /** A picture for the Blocks cover when the document has none. */
  coverImageUrl: string | null;
  letterhead: { logoPosition: DocLogoPosition; addressLines: string[]; footerLines: string[] };
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The theme for a workspace's documents, or null for Gitwork (always). Another business with
 * nothing chosen gets the house faces, its own accent colour (if it set one) as the primary, and
 * no other change.
 */
export function resolveDocTheme(identity: WorkspaceIdentity, branding: WorkspaceBranding | null | undefined): DocTheme | null {
  if (identity.isGitwork) return null;
  const b = branding ?? {};
  const heading = docFont(b.docHeadingFont) ?? docFont(HOUSE_HEADING_FONT)!;
  const bodyChoice = docFont(b.docBodyFont);
  const body = bodyChoice && bodyChoice.body ? bodyChoice : docFont(HOUSE_BODY_FONT)!;
  const primary = b.docPrimaryHex && HEX.test(b.docPrimaryHex) ? b.docPrimaryHex.toUpperCase() : identity.accentHex;
  const secondary = b.docSecondaryHex && HEX.test(b.docSecondaryHex) ? b.docSecondaryHex.toUpperCase() : null;
  const letterhead = parseLetterhead(b.letterhead) ?? {};
  return {
    headingFont: heading,
    bodyFont: body,
    primaryHex: primary ?? null,
    secondaryHex: secondary,
    coverStyle: isPressCover(b.coverStyle) ? b.coverStyle : null,
    coverImageUrl: (b.coverImageUrl ?? "").trim() || null,
    letterhead: {
      logoPosition: letterhead.logoPosition ?? "left",
      addressLines: letterhead.addressLines ?? [],
      footerLines: letterhead.footerLines ?? [],
    },
  };
}

/** The Press cover to use: the caller's explicit choice, else the theme's, else the caller's default. */
export function pressCoverFor(explicit: PressCover | null | undefined, theme: DocTheme | null, fallback?: PressCover): PressCover | undefined {
  return explicit ?? theme?.coverStyle ?? fallback;
}

/**
 * CSS for a page that shows a business's document (`/docs/[token]`, `/sign/[token]`, the PDF):
 * its faces on the document's text, scoped to `[data-business-theme]`. Null when there is nothing to
 * change, which is always the case for Gitwork (no theme) and for a business on the house faces.
 * The colour goes through the `--brand-*` scale (`brandStyleCss`), not here.
 */
export function docThemeFontCss(theme: DocTheme | null): string | null {
  if (!theme) return null;
  const rules: string[] = [];
  // `!important` because the document renderers set their faces inline; scoped to the wrapper,
  // so nothing outside a business's document is touched. Mono eyebrows and labels are spans and
  // keep their face.
  if (theme.bodyFont.id !== HOUSE_BODY_FONT) {
    rules.push(`[data-business-theme],[data-business-theme] :is(p,li,td,th,blockquote){font-family:${theme.bodyFont.css}!important}`);
  }
  if (theme.headingFont.id !== HOUSE_HEADING_FONT) {
    rules.push(`[data-business-theme] :is(h1,h2,h3,h4){font-family:${theme.headingFont.css}!important}`);
  }
  return rules.length ? rules.join("") : null;
}

/** The colour a page's `--brand-*` scale should follow: the document primary, else the accent. */
export function docAccentHex(identity: WorkspaceIdentity, theme: DocTheme | null): string | null {
  if (identity.isGitwork) return null;
  return theme?.primaryHex ?? identity.accentHex;
}

/** Hex without `#`, upper-case, as OOXML wants it. */
export function ooxmlHex(hex: string): string {
  return hex.replace(/^#/, "").toUpperCase();
}
