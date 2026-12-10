"use client";

import { useEffect, useMemo } from "react";
import { brandFontStylesheets } from "@/lib/design-system/brand-fonts";
import type { DesignTokens } from "@/types/design-tokens";

/**
 * Load the brand's own fonts (Google Fonts) so every specimen is the real typeface, not whatever
 * the viewer's machine has installed (§279). Each stylesheet is added to the page once.
 */
export function useBrandFonts(tokens: DesignTokens) {
  const urls = useMemo(() => brandFontStylesheets(tokens), [tokens]);
  useEffect(() => {
    for (const href of urls) {
      if (document.head.querySelector(`link[data-brand-font="${CSS.escape(href)}"]`)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.dataset.brandFont = href;
      document.head.appendChild(link);
    }
  }, [urls]);
}

/** The same, as a component, for views that also render on the server (the guidelines deck). */
export function BrandFontLoader({ tokens }: { tokens: DesignTokens }) {
  useBrandFonts(tokens);
  return null;
}
