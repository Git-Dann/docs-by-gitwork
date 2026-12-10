/**
 * A business's accent colour becomes the `--brand-*` scale (CLAUDE.md §271). Whatever it picks,
 * the colours Foundry actually puts text on, or uses as text, pass WCAG AA in both themes.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import {
  AA,
  DARK_CANVAS,
  DARK_SURFACE_1,
  LIGHT_CANVAS,
  accentNeedsClamp,
  brandScale,
  brandStyleCss,
  contrast,
} from "@/lib/brand-scale";
import { GITWORK_IDENTITY, workspaceIdentity } from "@/lib/workspace-identity";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { accentCssFor } from "@/server/workspace-identity";

// The awkward ones on purpose: pale yellow, pure white, black, neon, mid-greys, the brand blue.
const ACCENTS = [
  "#FFFF00", "#FFFFFF", "#000000", "#00FF00", "#FF00FF", "#00FFFF", "#FF5500", "#FFD700",
  "#808080", "#777777", "#1D4ED8", "#0B0B0C", "#FAFAF9", "#E11D48", "#7C3AED", "#14B8A6",
  "#F5F5DC", "#123456", "#ABCDEF", "#FF9999",
];

describe("brandScale", () => {
  it.each(ACCENTS)("%s passes AA in light mode", (hex) => {
    const light = brandScale(hex)!.light;
    for (const step of ["--brand-500", "--brand-600", "--brand-700", "--brand-800"] as const) {
      // White text on a primary button, and the colour as link text on the canvas.
      expect(contrast("#FFFFFF", light[step])).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(light["--brand-700"], LIGHT_CANVAS)).toBeGreaterThanOrEqual(AA);
  });

  it.each(ACCENTS)("%s passes AA in dark mode", (hex) => {
    const dark = brandScale(hex)!.dark;
    for (const step of ["--brand-500", "--brand-600"] as const) {
      // Dark-mode primary buttons carry #0B0B0C text.
      expect(contrast(DARK_CANVAS, dark[step])).toBeGreaterThanOrEqual(AA);
      expect(contrast(dark[step], DARK_SURFACE_1)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(dark["--brand-700"], DARK_SURFACE_1)).toBeGreaterThanOrEqual(AA);
    expect(contrast(dark["--brand-700"], DARK_CANVAS)).toBeGreaterThanOrEqual(AA);
  });

  it("keeps an accent that already passes", () => {
    expect(brandScale("#1D4ED8")!.light["--brand-700"]).toBe("#1D4ED8");
    expect(accentNeedsClamp("#1D4ED8")).toBe(false);
    expect(accentNeedsClamp("#FFFF00")).toBe(true);
  });

  it("refuses anything that is not a six-digit hex", () => {
    expect(brandScale("red")).toBeNull();
    expect(brandScale("#FFF")).toBeNull();
    expect(brandStyleCss("url(javascript:alert(1))")).toBeNull();
  });

  it("steps aside for a seasonal theme", () => {
    const css = brandStyleCss("#FF5500")!;
    expect(css).toContain(':not([data-halloween]):not([data-christmas])');
    expect(css).toContain('[data-theme="dark"]');
  });
});

describe("accentCssFor", () => {
  it("is never emitted for Gitwork, whatever is stored", () => {
    expect(accentCssFor(GITWORK_IDENTITY)).toBeNull();
    const gitwork = workspaceIdentity({ slug: "gitwork", name: "Gitwork", branding: parseWorkspaceBranding({ accentHex: "#FF5500" }) });
    expect(accentCssFor(gitwork)).toBeNull();
    // Even an identity that somehow carries an accent: Gitwork's blue is never overridden.
    expect(accentCssFor({ ...GITWORK_IDENTITY, accentHex: "#FF5500" })).toBeNull();
  });

  it("is emitted for another business with an accent, and not without one", () => {
    const acme = workspaceIdentity({ slug: "acme", name: "Acme", branding: parseWorkspaceBranding({ accentHex: "#FF5500" }) });
    expect(accentCssFor(acme)).toContain("--brand-700:");
    const plain = workspaceIdentity({ slug: "plain", name: "Plain", branding: parseWorkspaceBranding(null) });
    expect(accentCssFor(plain)).toBeNull();
  });
});
