// DESIGN.md: a client's design system as a strict rule set, written for the people and the
// LLMs that build in the brand's name. Paste it into Claude/Cursor/a repo root and every
// screen that comes out of it is held to the same tokens.
//
// Pure and deterministic, like guidelines-content.ts: same tokens in, same file out. Every
// value is quoted from the tokens; a group the tokens don't carry is left out, never invented.
// The rules are phrased as MUST / NEVER on purpose: an LLM treats "prefer" as optional.

import type { DesignTokens, TypographyToken } from "@/types/design-tokens";
import { generateGuidelinesContent } from "./guidelines-content";

/** A markdown table cell: no pipes or line breaks to break the row. */
function cell(v: string | number | undefined | null): string {
  if (v === undefined || v === null || v === "") return "—";
  return String(v).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
}

function table(head: string[], rows: Array<Array<string | number | undefined | null>>): string[] {
  if (rows.length === 0) return [];
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`),
  ];
}

function code(v: string): string {
  return "`" + v.replace(/`/g, "'") + "`";
}

/** "16px" → 16; "1rem" → 16; anything else → null. */
function px(v: string): number | null {
  const m = v.trim().match(/^(-?\d+(?:\.\d+)?)(px|rem)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return (m[2] ?? "px").toLowerCase() === "rem" ? n * 16 : n;
}

function typeRow(t: TypographyToken) {
  return [
    t.role,
    t.fontStretch ? `${t.fontFamily} (font-stretch ${t.fontStretch})` : t.fontFamily,
    t.fontWeight,
    t.fontSize,
    t.lineHeight,
    t.letterSpacing,
    t.textTransform && t.textTransform !== "none" ? t.textTransform : undefined,
    t.usage,
  ];
}

function plural(n: number, word: string): string {
  return n === 1 ? `one ${word}` : `${n} ${word}s`;
}

/** The file name the download uses. */
export const DESIGN_MD_FILENAME = "DESIGN.md";

export function buildDesignMd(tokens: DesignTokens): string {
  const name = tokens.clientName;
  const guide = generateGuidelinesContent(tokens);
  const allColours = [...tokens.colours.primary, ...tokens.colours.secondary, ...tokens.colours.neutrals];
  const fonts = [tokens.typography.displayFont, tokens.typography.bodyFont, tokens.typography.monoFont]
    .filter((f): f is string => Boolean(f && f.trim()))
    .filter((f, i, a) => a.indexOf(f) === i);
  const spacing = Object.entries(tokens.spacing.scale ?? {});
  const radius = Object.entries(tokens.radius ?? {});
  const sizes = tokens.typography.scale.map((t) => t.fontSize).filter((v, i, a) => a.indexOf(v) === i);
  const lowConfidence = Object.entries(tokens.confidence ?? {}).filter(([, c]) => c === "LOW" || c === "MEDIUM");

  const L: string[] = [];
  const h = (s: string) => L.push("", s, "");

  // ── Header ────────────────────────────────────────────────────────────────────
  L.push(`# ${name}: DESIGN.md`);
  L.push("");
  L.push(
    `> The golden rules for anything designed or built in the ${name} name: product UI, marketing pages, ` +
      `emails, decks and social. Version ${tokens.version}, generated ${tokens.generatedAt.slice(0, 10)} from ` +
      `${name}'s design tokens in Foundry by Gitwork. When this file and anything else disagree, this file wins.`,
  );
  if (tokens.brandVoice?.trim()) {
    L.push("");
    L.push(`**Brand:** ${tokens.brandVoice.trim()}`);
  }

  // ── For LLMs ──────────────────────────────────────────────────────────────────
  h("## How to use this file (people and AI assistants)");
  L.push(
    "Put this file at the root of the repo (or in the assistant's project instructions) and treat it as a hard constraint, not a suggestion.",
    "",
    "- **MUST** means always. **NEVER** means not once, not even to make a layout work.",
    "- Use only the values in the tables below. If a design needs something that isn't here (a new colour, a new size, a new radius), **stop and ask**; do not invent one, approximate one or pull one from a framework default.",
    "- Reference tokens through the CSS custom properties in [CSS variables](#css-variables), never as raw values scattered through the code.",
    "- Before finishing any piece of work, run the [checklist](#before-you-ship) at the end of this file.",
  );

  // ── Golden rules ──────────────────────────────────────────────────────────────
  h("## The golden rules");
  const rules: string[] = [];
  rules.push(
    `**Colour:** use only the ${plural(allColours.length, "colour")} in the palette below${tokens.gradients.length ? " and the listed gradients" : ""}. NEVER introduce a new hex, a tint, or a framework palette colour (no default Tailwind \`blue-500\`, no \`#000\`/\`#fff\` unless they are listed).`,
  );
  if (tokens.colours.primary[0]) {
    rules.push(
      `**Lead colour:** ${tokens.colours.primary[0].name} (${code(tokens.colours.primary[0].hex)}) is the brand's lead colour.${tokens.colours.primary[0].usage?.trim() ? ` Use it for: ${tokens.colours.primary[0].usage.trim().replace(/\.?$/, ".")}` : ""}`,
    );
  }
  rules.push(
    `**Type:** use only ${fonts.map((f) => code(f)).join(", ")}. ${tokens.typography.displayFont} for display and headings, ${tokens.typography.bodyFont} for body${tokens.typography.monoFont ? `, ${tokens.typography.monoFont} for code and data` : ""}. Fallback stack: ${code(tokens.typography.systemFallback)}. NEVER add another typeface.`,
  );
  if (sizes.length) {
    rules.push(
      `**Type sizes:** only the sizes in the type scale (${sizes.map(code).join(", ")}), each with its own weight and line height. NEVER set an in-between size.`,
    );
  }
  if (spacing.length) {
    rules.push(
      `**Spacing:** every margin, padding and gap comes from the ${tokens.spacing.base}px spacing scale (${spacing.map(([, v]) => code(v)).join(", ")}). NEVER use an off-scale value like 13px or 22px.`,
    );
  }
  if (radius.length) {
    rules.push(`**Corners:** only the radii listed (${radius.map(([k, v]) => `${k} ${code(v)}`).join(", ")}). Keep one radius per component type across a screen.`);
  }
  if (tokens.shadows.length) {
    rules.push(`**Elevation:** only the listed ${plural(tokens.shadows.length, "shadow")}. NEVER hand-roll a box-shadow.`);
  }
  if (tokens.buttons.length) {
    rules.push(`**Buttons:** only the ${plural(tokens.buttons.length, "button variant")} below, each on the surfaces it lists. NEVER restyle a button ad hoc.`);
  }
  rules.push("**Contrast:** text MUST meet WCAG 2.2 AA (4.5:1 body, 3:1 large text and UI). If a palette pairing fails, use another listed pairing; NEVER lighten or darken a colour to fix it.");
  if (tokens.logoRules) {
    rules.push("**Logo:** follow the logo rules below exactly. NEVER recolour, stretch, rotate, outline, add effects to or redraw the logo.");
  }
  if (tokens.brandVoice?.trim()) {
    rules.push(`**Voice:** all copy follows the brand line above. ${/UK English/i.test(tokens.brandVoice) ? "Use UK English spelling (colour, organise, centre)." : ""}`.trim());
  }
  rules.forEach((r, i) => L.push(`${i + 1}. ${r}`));

  // ── Colour ────────────────────────────────────────────────────────────────────
  h("## Colour");
  const colourGroups: Array<[string, typeof allColours]> = [
    ["Primary", tokens.colours.primary],
    ["Secondary", tokens.colours.secondary],
    ["Neutrals", tokens.colours.neutrals],
  ];
  for (const [label, list] of colourGroups) {
    if (!list.length) continue;
    L.push(`### ${label}`, "");
    L.push(...table(["Name", "Hex", "Role", "Use it for"], list.map((c) => [c.name, code(c.hex), c.role, c.usage])));
    L.push("");
  }
  if (tokens.colourRamps && Object.keys(tokens.colourRamps).length) {
    L.push("### Tonal ramps", "", "Use ramp steps for hover, pressed, borders and subtle fills. Only these steps exist.", "");
    for (const [ramp, steps] of Object.entries(tokens.colourRamps)) {
      L.push(`- **${ramp}:** ${Object.entries(steps).map(([k, v]) => `${k} ${code(v)}`).join(" · ")}`);
    }
    L.push("");
  }
  if (tokens.gradients.length) {
    L.push("### Gradients", "");
    L.push(...table(["Name", "CSS", "Use it for"], tokens.gradients.map((g) => [g.name, code(g.css), g.usage])));
    L.push("");
  }

  // ── Typography ────────────────────────────────────────────────────────────────
  h("## Typography");
  L.push(
    `- **Display / headings:** ${tokens.typography.displayFont}`,
    `- **Body:** ${tokens.typography.bodyFont}`,
    ...(tokens.typography.monoFont ? [`- **Mono (code, data, labels):** ${tokens.typography.monoFont}`] : []),
    `- **Fallback stack:** ${code(tokens.typography.systemFallback)}`,
    "",
  );
  L.push(
    ...table(
      ["Role", "Font", "Weight", "Size", "Line height", "Letter spacing", "Case", "Use it for"],
      tokens.typography.scale.map(typeRow),
    ),
  );
  L.push("", "Use each role for what it says. NEVER use a display size for body copy or fake a heading with bold body text.");

  // ── Spacing / radius / shadow ───────────────────────────────────────────────
  if (spacing.length) {
    h("## Spacing");
    L.push(`Base unit: **${tokens.spacing.base}px**. Every space is one of these steps:`, "");
    L.push(...table(["Token", "Value"], spacing.map(([k, v]) => [code(k), v])));
    const small = spacing.map(([, v]) => px(v)).filter((n): n is number => n !== null && n > 0);
    if (small.length) {
      L.push("", `The smallest gap is ${Math.min(...small)}px. Tap targets MUST be at least 44×44px whatever the spacing around them.`);
    }
  }
  if (radius.length) {
    h("## Corner radius");
    L.push(...table(["Token", "Value"], radius.map(([k, v]) => [code(k), v])));
  }
  if (tokens.shadows.length) {
    h("## Elevation (shadows)");
    L.push(...table(["Name", "CSS", "Use it for"], tokens.shadows.map((s) => [s.name, code(s.css), s.usage])));
  }

  // ── Components ────────────────────────────────────────────────────────────────
  if (tokens.buttons.length || tokens.inputs?.length || tokens.badges?.length || tokens.alerts?.length || tokens.emptyState) {
    h("## Components");
  }
  if (tokens.buttons.length) {
    L.push("### Buttons", "");
    L.push(
      ...table(
        ["Variant", "Class", "Background", "Text", "Border", "Hover", "Surfaces", "Use it for"],
        tokens.buttons.map((b) => [
          b.name,
          b.className ? code(b.className) : undefined,
          code(b.background),
          code(b.textColour),
          b.border ? code(b.border) : undefined,
          b.hoverBackground ? code(b.hoverBackground) : undefined,
          b.surfaces.join(", "),
          b.usage,
        ]),
      ),
    );
    L.push("", "One primary button per view. Every button MUST have a visible focus state and a disabled state.", "");
  }
  if (tokens.inputs?.length) {
    L.push("### Inputs", "");
    L.push(
      ...table(
        ["State", "Border", "Focus ring", "Background", "Text", "Note"],
        tokens.inputs.map((s) => [s.state, s.border && code(s.border), s.ring && code(s.ring), s.background && code(s.background), s.textColour && code(s.textColour), s.note]),
      ),
    );
    L.push("", "Every input has a visible label (placeholders are not labels) and shows its error in words, not colour alone.", "");
  }
  if (tokens.badges?.length) {
    L.push("### Badges", "");
    L.push(
      ...table(
        ["Label", "Group", "Background", "Text", "Border"],
        tokens.badges.map((b) => [b.label, b.group, code(b.background), code(b.textColour), b.border && code(b.border)]),
      ),
    );
    L.push("");
  }
  if (tokens.alerts?.length) {
    L.push("### Alerts", "");
    L.push(
      ...table(
        ["Alert", "Background", "Text", "Border", "Use it for"],
        tokens.alerts.map((a) => [a.name, code(a.background), code(a.textColour), a.border && code(a.border), a.usage]),
      ),
    );
    L.push("");
  }
  if (tokens.emptyState) {
    const e = tokens.emptyState;
    L.push("### Empty states", "");
    L.push(`Background ${code(e.background)}, a ${e.strokeWidth} ${e.strokeStyle} stroke in ${code(e.stroke)}. Say what will appear and how to add the first one.`, "");
  }

  // ── Logo ──────────────────────────────────────────────────────────────────────
  if (tokens.logoRules) {
    const lr = tokens.logoRules;
    h("## Logo");
    for (const b of guide.logoRulesText) L.push(`- ${b}`);
    if (lr.colourRules?.length) {
      L.push("", ...table(["On this surface", "Use"], lr.colourRules.map((c) => [c.surface, c.logoVersion])));
    }
    if (lr.formats && Object.keys(lr.formats).length) {
      L.push("", ...table(["Format", "Use"], Object.entries(lr.formats).map(([k, v]) => [k, v])));
    }
    if (lr.fileNamingConvention) L.push("", `File naming: ${code(lr.fileNamingConvention)}`);
    if (lr.notes?.trim()) L.push("", lr.notes.trim());
  }

  // ── Do / don't ────────────────────────────────────────────────────────────────
  h("## Do and don't");
  L.push("**Do**", "", ...guide.dosAndDonts.dos.map((d) => `- ${d}`), "", "**Don't**", "", ...guide.dosAndDonts.donts.map((d) => `- ${d}`));

  // ── CSS variables ─────────────────────────────────────────────────────────────
  if (tokens.cssVariables?.trim()) {
    h("## CSS variables");
    L.push("Paste this once into the global stylesheet, then use `var(--…)` everywhere. These names are the contract between design and code.", "");
    L.push("```css", tokens.cssVariables.trim(), "```");
  }

  // ── Open questions ────────────────────────────────────────────────────────────
  if (lowConfidence.length) {
    h("## Still to confirm");
    L.push("These groups were read from the source with less than full confidence. Use them as written, and flag anything that looks wrong rather than correcting it yourself:", "");
    for (const [group, c] of lowConfidence) L.push(`- **${group}:** ${c.toLowerCase()} confidence`);
  }

  // ── Checklist ─────────────────────────────────────────────────────────────────
  h("## Before you ship");
  const checks = [
    "Every colour is a palette token (search the diff for raw hex values).",
    `Only ${fonts.join(", ")} appear, at type-scale sizes.`,
    ...(spacing.length ? ["Every space is on the spacing scale."] : []),
    ...(radius.length ? ["Corners use the listed radii, one per component type."] : []),
    ...(tokens.buttons.length ? ["Buttons are listed variants, one primary per view, with focus and disabled states."] : []),
    "Text passes WCAG 2.2 AA contrast; nothing relies on colour alone.",
    "It works at 390px wide with no sideways scroll, and every tap target is at least 44×44px.",
    ...(tokens.logoRules ? ["The logo has its clear space and is the right version for the surface."] : []),
    "Anything not covered here was asked about, not invented.",
  ];
  L.push(...checks.map((c) => `- [ ] ${c}`));
  L.push("");

  return L.join("\n").replace(/\n{3,}/g, "\n\n");
}
