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
import { useQuery } from "@tanstack/react-query";
import { listDesignSystemClients, type DesignSystemClient } from "@/lib/api";
import { useClientDesignSystem } from "@/hooks/use-design-system";
import { ensureBrandFonts } from "@/lib/studio-fonts";
import { fontStack } from "./screenshots/config";
import type { StylePreset, StylePresetId } from "./config";
import { GITWORK_BRAND, buildBrand, onColor, type StudioBrand } from "./brand-core";

// The pure brand (types, the house brand, tokens → brand) lives in brand-core.ts so the server can use it (§407).
export { GITWORK_BRAND, brandBackgroundSwatches, buildBrand, onColor, rgba, type StudioBrand } from "./brand-core";

export { ensureBrandFonts } from "@/lib/studio-fonts";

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
  /** `brand` is the picked client's, not the house one standing in while it loads. */
  brandReady: boolean;
  hasDesignSystem: boolean;
  /** The client to Save to Drive for, when a client is picked and has a Drive folder linked (§408); else null. */
  driveSlug: string | null;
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

  const { data, isFetched: clientsFetched } = useQuery({ queryKey: ["studio", "design-system-clients"], queryFn: listDesignSystemClients, staleTime: 60_000 });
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
    brandReady: hydrated && (!selectedSlug || (ds.isSuccess && clientsFetched)),
    hasDesignSystem: Boolean(tokens),
    driveSlug: brand.source === "client" && selectedSlug && clients.find((c) => c.slug === selectedSlug)?.driveLinked ? selectedSlug : null,
  };
  return <StudioBrandContext.Provider value={value}>{children}</StudioBrandContext.Provider>;
}

export function useStudioBrand(): BrandCtx {
  const ctx = useContext(StudioBrandContext);
  if (!ctx) throw new Error("useStudioBrand must be used within StudioBrandProvider");
  return ctx;
}
