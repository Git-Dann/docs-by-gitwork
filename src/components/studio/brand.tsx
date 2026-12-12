"use client";

// Studio brand context. A client picker at the Studio root selects a WorkspaceClient; if that
// client has a design system (ClientDesignSystem.tokens), its palette + fonts become the active
// baseline across ALL Studio modes (Social / Screenshots / Icons) — fully replacing the built-in
// Gitwork/Foundry presets. With no client selected, `source` is "gitwork" and every mode keeps its
// original built-in behaviour untouched.
//
// Fonts are matched to the fonts already bundled via next/font (see src/app/layout.tsx); a client
// font that isn't bundled falls back to the nearest generic — proprietary fonts don't embed.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { readableInk, relativeLuminance } from "@/lib/contrast";
import { useQuery } from "@tanstack/react-query";
import { listDesignSystemClients, type DesignSystemClient } from "@/lib/api";
import { useClientDesignSystem } from "@/hooks/use-design-system";
import type { DesignTokens } from "@/types/design-tokens";
import { ensureBrandFonts, type FontLoadSpec } from "@/lib/studio-fonts";
import type { Fill } from "./screenshots/config";
import { fontStack, registerBrandFont } from "./screenshots/config";
import type { StylePreset, StylePresetId } from "./config";

export { ensureBrandFonts } from "@/lib/studio-fonts";

export interface StudioBrand {
  source: "gitwork" | "client";
  name: string;
  slug: string | null;
  colors: {
    primary: string;
    accent: string;
    ink: string; // readable text on a light surface
    onDark: string; // readable text on the primary/dark surface
    neutralLight: string;
    neutralDark: string;
    palette: string[]; // all distinct brand colours
  };
  fontIds: { display: string; body: string; mono: string }; // FONT_OPTIONS ids (bundled) or brand-* (loaded)
  fontWeights: { display: number; body: number }; // the brand's actual type weights (e.g. Archivo 800)
  fontLoadSpecs: FontLoadSpec[]; // non-bundled client families to load at runtime (awaited before export)
  // Client logos, resolved to EXPORT-SAFE sources: a data: URI as-is, or a same-origin
  // /api/studio/image-proxy URL for a remote logo (so html-to-image can inline it without tainting
  // the canvas). `dataUrl` is the primary brand mark; `assets` are extra lockups from logoRules.
  logo: { dataUrl: string | null; assets: { label: string; dataUrl: string }[] };
}

export const GITWORK_BRAND: StudioBrand = {
  source: "gitwork",
  name: "Gitwork",
  slug: null,
  colors: { primary: "#0A1533", accent: "#3B82F6", ink: "#1A1A1E", onDark: "#FFFFFF", neutralLight: "#F2EDE4", neutralDark: "#0A1533", palette: ["#0A1533", "#3B82F6", "#6B52FF", "#F2EDE4"] },
  fontIds: { display: "serif-dm", body: "sans", mono: "mono" },
  fontWeights: { display: 400, body: 400 },
  fontLoadSpecs: [],
  logo: { dataUrl: null, assets: [] },
};

// Resolve a logo URL to something html-to-image can rasterise without a cross-origin taint:
// a data: URI is used directly; a remote URL goes through the same-origin image proxy. Non-image /
// empty values resolve to null.
function exportSafeLogo(src: string | null | undefined): string | null {
  if (typeof src !== "string" || !src) return null;
  if (src.startsWith("data:")) return src;
  if (/^https?:\/\//i.test(src)) return `/api/studio/image-proxy?url=${encodeURIComponent(src)}`;
  return null;
}

// ── colour helpers ──
function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const int = parseInt(m[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}
/**
 * Readable ink for a brand surface.
 *
 * ⚠️ This used to be `luminance(hex) > 0.6`, on a luminance that was NOT
 * gamma-corrected — two compounding errors that both push toward white text on
 * mid-tone colours. It now defers to the shared contrast module, which compares
 * actual contrast ratios instead of guessing at a threshold. Same defect made a
 * client's brand-guidelines cover unreadable (see src/lib/contrast.ts).
 *
 * Note this can change existing renders: a mid-tone brand that used to get white
 * text now gets dark ink — which is the point.
 */
export function onColor(hex: string): string {
  return readableInk(hex);
}
export function rgba(hex: string, a: number): string {
  const rgb = hexToRgb(hex);
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})` : hex;
}

// ── font matching to bundled next/font families ──
const FONT_MATCHERS: { test: RegExp; id: string }[] = [
  { test: /poppins/i, id: "poppins" },
  { test: /montserrat/i, id: "montserrat" },
  { test: /manrope/i, id: "manrope" },
  { test: /sora/i, id: "sora" },
  { test: /space\s*grotesk/i, id: "space-grotesk" },
  { test: /archivo/i, id: "archivo" },
  { test: /fraunces/i, id: "serif-fraunces" },
  { test: /playfair/i, id: "playfair" },
  { test: /dm\s*serif/i, id: "serif-dm" },
  { test: /(jetbrains|mono|consolas|courier)/i, id: "mono" },
  { test: /(inter|helvetica|arial|system|sans)/i, id: "sans" },
];
function matchFontId(family: string | undefined): string | null {
  if (!family) return null;
  return FONT_MATCHERS.find((m) => m.test.test(family))?.id ?? null;
}

/**
 * Resolve a client brand font for a role. If the family is one we already bundle, use that (no
 * load needed). Otherwise register a `brand-<role>` id whose stack is the REAL family, and return a
 * load spec so the actual webfont is fetched + embedded at export time (src/lib/studio-fonts.ts).
 */
function resolveRoleFont(
  family: string | undefined,
  role: "display" | "body" | "mono",
  systemFallback: string,
  loadWeight?: number,
): { id: string; spec: FontLoadSpec | null } {
  const fallbackId = role === "display" ? "serif-dm" : role === "mono" ? "mono" : "sans";
  if (!family) return { id: fallbackId, spec: null };
  const bundled = matchFontId(family);
  if (bundled) return { id: bundled, spec: null }; // bundled families are variable fonts — all weights available
  const generic =
    role === "mono"
      ? "ui-monospace, 'SF Mono', monospace"
      : /serif|display|times|georgia|garamond|caslon|playfair/i.test(`${family} ${systemFallback}`)
        ? "Georgia, 'Times New Roman', serif"
        : "ui-sans-serif, system-ui, sans-serif";
  const fallback = systemFallback.trim() || generic;
  const id = `brand-${role}`;
  registerBrandFont(id, `'${family}', ${fallback}`);
  // Include the brand's own weight so a heavy display face (e.g. 800) actually loads, not just 400–700.
  const weights = [...new Set([400, 600, 700, ...(loadWeight ? [loadWeight] : [])])].sort((a, b) => a - b);
  return { id, spec: { family, weights } };
}

/** The weight the design system uses for a role (from its type scale), or a sensible default. */
function roleWeight(tokens: DesignTokens, match: RegExp, fallback: number): number {
  const t = (tokens.typography?.scale ?? []).find((s) => match.test(s.role));
  const w = t?.fontWeight;
  return typeof w === "number" && w >= 100 && w <= 900 ? w : fallback;
}

function buildBrand(tokens: DesignTokens, name: string, slug: string, logoUrl: string | null): StudioBrand {
  const primary = tokens.colours?.primary?.[0]?.hex ?? "#0A1533";
  const secondary = tokens.colours?.secondary ?? [];
  const accent = secondary.find((c) => /accent/i.test(c.role))?.hex ?? secondary[0]?.hex ?? primary;
  const neutrals = (tokens.colours?.neutrals ?? []).map((c) => c.hex).filter(Boolean);
  // Ordering only — gamma correction is monotonic, so the sort is unchanged.
  const sortedNeutrals = [...neutrals].sort((a, b) => relativeLuminance(a) - relativeLuminance(b));
  const neutralDark = sortedNeutrals[0] ?? primary;
  const neutralLight = sortedNeutrals[sortedNeutrals.length - 1] ?? "#FFFFFF";
  const palette = [...new Set([primary, accent, ...secondary.map((c) => c.hex), ...neutrals].filter(Boolean))].slice(0, 12);
  const sysFallback = tokens.typography?.systemFallback ?? "";
  const displayWeight = roleWeight(tokens, /display|hero|h1|heading-1|title/i, 700);
  const bodyWeight = roleWeight(tokens, /^body|body-/i, 400);
  const display = resolveRoleFont(tokens.typography?.displayFont, "display", sysFallback, displayWeight);
  const body = resolveRoleFont(tokens.typography?.bodyFont, "body", sysFallback, bodyWeight);
  const mono = resolveRoleFont(tokens.typography?.monoFont, "mono", sysFallback);
  return {
    source: "client",
    name,
    slug,
    colors: {
      primary,
      accent,
      // Threshold restated for the gamma-corrected scale: the old 0.4 was on a
      // non-gamma value, where 0.4 sits at roughly 0.13 of real luminance.
      ink: relativeLuminance(neutralDark) < 0.13 ? neutralDark : "#1A1A1E",
      onDark: onColor(primary),
      neutralLight,
      neutralDark,
      palette,
    },
    fontIds: { display: display.id, body: body.id, mono: mono.id },
    fontWeights: { display: displayWeight, body: bodyWeight },
    fontLoadSpecs: dedupeSpecs([display.spec, body.spec, mono.spec]),
    logo: {
      dataUrl: exportSafeLogo(logoUrl),
      assets: (tokens.logoRules?.assets ?? [])
        .map((a) => ({ label: a.label, dataUrl: exportSafeLogo(a.src) }))
        .filter((a): a is { label: string; dataUrl: string } => a.dataUrl !== null),
    },
  };
}

function dedupeSpecs(specs: (FontLoadSpec | null)[]): FontLoadSpec[] {
  const out: FontLoadSpec[] = [];
  const seen = new Set<string>();
  for (const s of specs) {
    if (!s) continue;
    const k = s.family.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** Background swatches derived from a client's palette (for Screenshots + Icons editors). */
export function brandBackgroundSwatches(brand: StudioBrand): { label: string; fill: Fill }[] {
  const { primary, accent, neutralDark, neutralLight, palette } = brand.colors;
  const out: { label: string; fill: Fill }[] = [
    { label: "Primary", fill: { kind: "solid", color: primary } },
    { label: "Primary → dark", fill: { kind: "linear", angle: 155, stops: [{ color: primary, at: 0 }, { color: neutralDark, at: 100 }] } },
    { label: "Accent glow", fill: { kind: "radial", shape: "circle", stops: [{ color: accent, at: 0 }, { color: primary, at: 72 }] } },
    { label: "Light", fill: { kind: "solid", color: neutralLight } },
  ];
  for (const hex of palette) out.push({ label: hex, fill: { kind: "solid", color: hex } });
  return out;
}

/** A Social-mode StylePreset built from the client brand (replaces navy/cream when a client is on). */
export function buildSocialPreset(brand: StudioBrand): StylePreset {
  const { primary, accent } = brand.colors;
  const onPrimary = onColor(primary);
  const light = onPrimary === "#FFFFFF";
  return {
    id: "client" as StylePresetId,
    label: brand.name,
    bg: primary,
    ink: onPrimary,
    bodyInk: light ? "rgba(255,255,255,0.74)" : "rgba(17,17,20,0.74)",
    muted: light ? "rgba(255,255,255,0.55)" : "rgba(17,17,20,0.55)",
    accent,
    onAccent: onColor(accent),
    divider: onPrimary === "#FFFFFF" ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)",
    serif: fontStack(brand.fontIds.display),
    mono: fontStack(brand.fontIds.mono),
    body: fontStack(brand.fontIds.body),
    numeral: fontStack(brand.fontIds.display),
    // The brand's real display weight — so a heavy brand face (e.g. Archivo 800) reads as itself,
    // not the generic light grotesque the old hardcoded 400 produced.
    displayWeight: brand.fontWeights.display,
    // Single-colour headline for client brands — a two-tone accent phrase doesn't reliably read
    // against an arbitrary brand palette.
    twoToneHeadline: false,
  };
}

// ── context ──
interface BrandCtx {
  brand: StudioBrand;
  clients: DesignSystemClient[];
  selectedSlug: string | null;
  setSelectedSlug: (slug: string | null) => void;
  loadingDs: boolean;
  hasDesignSystem: boolean;
}
const StudioBrandContext = createContext<BrandCtx | null>(null);
const CLIENT_KEY = "gitwork.studio.client.v1";

export function StudioBrandProvider({ children }: { children: ReactNode }) {
  const [selectedSlug, setSelectedSlugState] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(CLIENT_KEY) : null;
    if (raw) setSelectedSlugState(raw);
    setHydrated(true);
  }, []);
  const setSelectedSlug = useCallback((slug: string | null) => {
    setSelectedSlugState(slug);
    try {
      if (slug) window.localStorage.setItem(CLIENT_KEY, slug);
      else window.localStorage.removeItem(CLIENT_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const { data } = useQuery({ queryKey: ["studio", "design-system-clients"], queryFn: listDesignSystemClients, staleTime: 60_000 });
  const clients = useMemo(() => data?.clients ?? [], [data]);
  const ds = useClientDesignSystem(hydrated ? selectedSlug : null);
  const tokens = ds.data?.tokens ?? null;

  const brand = useMemo<StudioBrand>(() => {
    if (!selectedSlug || !tokens) return GITWORK_BRAND;
    const client = clients.find((c) => c.slug === selectedSlug);
    return buildBrand(tokens, tokens.clientName || client?.name || "Client", selectedSlug, client?.logoUrl ?? null);
  }, [selectedSlug, tokens, clients]);

  // Load the client's real brand fonts up front so the preview shows the actual typeface (exports
  // await the same promise via ensureBrandFonts). De-duped per family set, so this is cheap.
  useEffect(() => {
    void ensureBrandFonts(brand.fontLoadSpecs);
  }, [brand.fontLoadSpecs]);

  const value: BrandCtx = {
    brand,
    clients,
    selectedSlug,
    setSelectedSlug,
    loadingDs: ds.isFetching,
    hasDesignSystem: Boolean(tokens),
  };
  return <StudioBrandContext.Provider value={value}>{children}</StudioBrandContext.Provider>;
}

export function useStudioBrand(): BrandCtx {
  const ctx = useContext(StudioBrandContext);
  if (!ctx) throw new Error("useStudioBrand must be used within StudioBrandProvider");
  return ctx;
}
