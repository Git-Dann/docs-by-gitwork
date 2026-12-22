/**
 * Contrast warnings for a document theme's colours (§423). Separate from doc-theme.ts so that
 * module stays free of brand-scale, which imports workspace-branding, which imports doc-theme.
 */

import { AA, contrast } from "@/lib/brand-scale";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Plain-English warnings for colours that will be hard to read where they are used. */
export function docColourWarnings(primaryHex: string | null | undefined, secondaryHex: string | null | undefined): string[] {
  const out: string[] = [];
  if (primaryHex && HEX.test(primaryHex)) {
    const onPaper = contrast(primaryHex, "#FFFFFF");
    if (onPaper < 3) {
      out.push(
        `The primary colour is faint on white paper (${onPaper.toFixed(1)}:1). Headings and labels in it will be hard to read; a darker shade works better.`,
      );
    }
  }
  if (secondaryHex && HEX.test(secondaryHex)) {
    // The dark cover sets its text in the house cream on this panel.
    const onPanel = contrast(secondaryHex, "#F2EDE4");
    if (onPanel < AA) {
      out.push(
        `Light text on the secondary colour is hard to read (${onPanel.toFixed(1)}:1, AA needs ${AA}). The dark cover puts its title on it, so pick a darker shade.`,
      );
    }
  }
  return out;
}
