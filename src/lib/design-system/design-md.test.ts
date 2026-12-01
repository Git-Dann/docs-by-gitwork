import { afterEach, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";

import type { DesignTokens } from "@/types/design-tokens";
import { buildDesignMd } from "./design-md";
import { buildDesignSystemPack } from "@/lib/design-system-zip";

// A full brand, shaped like a real import, and a bare one with only the required groups.
const full: DesignTokens = {
  clientName: "Campfire",
  version: "0.1",
  generatedAt: "2026-12-01T10:00:00.000Z",
  brandVoice: "Creative-led social agency. UK English, plain and direct.",
  colours: {
    primary: [{ name: "Ember", hex: "#E8812F", role: "primary", usage: "Primary buttons | key highlights" }],
    secondary: [{ name: "Charcoal", hex: "#1A1714", role: "secondary", usage: "Dark surfaces" }],
    neutrals: [{ name: "Ash", hex: "#F4F1EC", role: "neutral", usage: "Page backgrounds" }],
  },
  gradients: [{ name: "Glow", css: "linear-gradient(135deg, #E8812F, #1A1714)", usage: "Hero band" }],
  colourRamps: { ember: { "100": "#FCE7D6", "500": "#E8812F", "900": "#5A2C08" } },
  typography: {
    displayFont: "Inter Tight",
    bodyFont: "Inter",
    systemFallback: "system-ui, sans-serif",
    scale: [
      { role: "display", fontFamily: "Inter Tight", fontWeight: 600, fontSize: "56px", lineHeight: 1.05, letterSpacing: "-0.02em" },
      { role: "body", fontFamily: "Inter", fontWeight: 400, fontSize: "16px", lineHeight: 1.5, usage: "Paragraphs" },
      { role: "label", fontFamily: "Inter", fontWeight: 600, fontSize: "12px", lineHeight: 1.3, textTransform: "uppercase" },
    ],
  },
  spacing: { base: 4, scale: { "1": "4px", "2": "8px", "4": "16px", "8": "32px" } },
  radius: { sm: "6px", lg: "12px", full: "9999px" },
  shadows: [{ name: "card", css: "0 1px 3px rgba(0,0,0,0.12)", usage: "Cards" }],
  buttons: [
    { name: "Primary", className: "btn-primary", background: "#E8812F", textColour: "#1A1714", hoverBackground: "#D06F22", surfaces: ["light", "dark"], usage: "The one main action" },
  ],
  inputs: [{ state: "focus", border: "#E8812F", ring: "0 0 0 3px rgba(232,129,47,0.3)" }],
  badges: [{ label: "Live", background: "#E8812F", textColour: "#1A1714", group: "status" }],
  alerts: [{ name: "Error", background: "#FDECEC", textColour: "#8A1C1C", usage: "Failed actions" }],
  emptyState: { background: "rgba(0,0,0,0.03)", stroke: "rgba(0,0,0,0.2)", strokeWidth: "1.5px", strokeStyle: "dashed" },
  logoRules: { clearSpace: "the height of the flame", minSizes: { mark: "24px" }, colourRules: [{ surface: "Dark", logoVersion: "Ember logo" }] },
  cssVariables: ":root {\n  --color-ember: #E8812F;\n}",
  confidence: { shadows: "LOW", colours: "HIGH" },
};

const bare: DesignTokens = {
  clientName: "Bare Co",
  version: "1.0",
  generatedAt: "2026-12-01T10:00:00.000Z",
  colours: { primary: [{ name: "Blue", hex: "#1144AA", role: "primary", usage: "" }], secondary: [], neutrals: [] },
  gradients: [],
  typography: { displayFont: "Lora", bodyFont: "Lora", systemFallback: "serif", scale: [] },
  spacing: { base: 8, scale: {} },
  radius: {},
  shadows: [],
  buttons: [],
  cssVariables: "",
};

describe("DESIGN.md", () => {
  const md = buildDesignMd(full);

  it("quotes every value from the tokens", () => {
    for (const hex of ["#E8812F", "#1A1714", "#F4F1EC", "#FCE7D6", "#D06F22"]) expect(md).toContain(hex);
    for (const v of ["56px", "16px", "12px", "4px", "32px", "6px", "12px", "9999px"]) expect(md).toContain(v);
    expect(md).toContain("Inter Tight");
    expect(md).toContain("btn-primary");
    expect(md).toContain("```css\n:root {\n  --color-ember: #E8812F;\n}\n```");
    expect(md).toContain("the height of the flame");
  });

  it("states the rules as hard constraints an LLM won't treat as optional", () => {
    expect(md).toMatch(/^# Campfire: DESIGN\.md/);
    expect(md).toContain("## The golden rules");
    expect(md).toMatch(/^1\. \*\*Colour:\*\*/m);
    expect(md).toContain("NEVER introduce a new hex");
    expect(md).toContain("stop and ask");
    expect(md).toContain("UK English spelling");
    expect(md).toContain("## Before you ship");
    expect(md).toContain("- [ ] ");
  });

  it("flags what was read with low confidence instead of passing it off as settled", () => {
    expect(md).toContain("## Still to confirm");
    expect(md).toContain("**shadows:** low confidence");
    expect(md).not.toContain("**colours:**");
  });

  it("keeps a pipe in a value from breaking its table row", () => {
    expect(md).toContain("Primary buttons \\| key highlights");
  });

  it("leaves out what the tokens don't have, and never prints undefined", () => {
    const b = buildDesignMd(bare);
    for (const heading of ["## Spacing", "## Corner radius", "## Elevation", "## Components", "## Logo", "## CSS variables", "## Still to confirm", "### Gradients"]) {
      expect(b).not.toContain(heading);
    }
    expect(b).not.toMatch(/undefined|null|NaN/);
    expect(b).not.toContain("**Voice:**");
    expect(b).toContain("`Lora`"); // one font, listed once
    expect(b.match(/`Lora`/g)?.length).toBe(1);
    expect(b).not.toMatch(/\n{3,}/);
  });

  it("is deterministic", () => {
    expect(buildDesignMd(full)).toBe(md);
  });
});

describe("the design system download", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("carries DESIGN.md at its root, and the README says what it is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const files = unzipSync(await buildDesignSystemPack(full));
    expect(strFromU8(files["campfire-design-system/DESIGN.md"])).toBe(buildDesignMd(full));
    expect(strFromU8(files["campfire-design-system/README.md"])).toContain("`DESIGN.md`");
  });
});
