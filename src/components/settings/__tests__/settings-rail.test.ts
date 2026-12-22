import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RAIL_ENTRY_COUNT, RAIL_LINK_OUTS, RAIL_SECTION_IDS } from "@/components/settings/settings-shell";
import { DISPATCH_HOME } from "@/lib/dispatch/page";

/**
 * The rail is a plain grouped list, one line per row (Dec 2026); closely related sections share
 * a row as tabs. Grouping is presentation only, so the risk is a section that silently stops
 * being reachable from the rail. Every section that renders a panel must sit in exactly one row.
 */
const RENDERED_SECTIONS = [
  "account", "notifications",
  "general", "templates", "bank",
  "onboarding", "launchpad",
  "people", "roles",
  "integrations", "mcp", "developer", "dependencies",
  "agents", "checks", "curator", "foreman",
  "labs",
  "audit", "privacy", "support",
] as const;

describe("settings rail", () => {
  it("reaches every section that renders a panel", () => {
    for (const id of RENDERED_SECTIONS) expect(RAIL_SECTION_IDS, id).toContain(id);
  });

  it("every section in the rail is one the settings page will open", () => {
    // The page keeps its own VALID_SECTIONS list (a Next page can't export it) and 404s on
    // anything else: Settings → Dispatch shipped in the rail but missing here (Nov 2026).
    const page = readFileSync(join(process.cwd(), "src/app/(app)/app/settings/[section]/page.tsx"), "utf8");
    const list = page.slice(page.indexOf("const VALID_SECTIONS"), page.indexOf("];", page.indexOf("const VALID_SECTIONS")));
    for (const id of RAIL_SECTION_IDS) expect(list, `${id} is in the rail but the page 404s on it`).toContain(`"${id}"`);
  });

  it("lists each section once", () => {
    expect(new Set(RAIL_SECTION_IDS).size).toBe(RAIL_SECTION_IDS.length);
  });

  it("keeps the Dispatch row, as a link to Dispatch's own page (§371)", () => {
    // Dispatch's settings, knowledge base, library and tuning left Settings for /app/dispatch. The
    // row stays because it is where people look for them (it got its own row for that, §250).
    expect(RAIL_LINK_OUTS).toEqual([DISPATCH_HOME]);
    for (const id of ["dispatch", "knowledge", "library", "tuning"]) expect(RAIL_SECTION_IDS).not.toContain(id);
  });

  it("Support is a tab beside Privacy, never shown in Gitwork's own workspace (§420)", () => {
    const shell = readFileSync(join(process.cwd(), "src/components/settings/settings-shell.tsx"), "utf8");
    expect(shell).toMatch(/\{ id: "support", label: "Support", businessOnly: true \}/);
    expect(shell).toMatch(/if \(section\.businessOnly\) return !!account\?\.workspaceSlug && !isHomeWorkspaceSlug\(account\.workspaceSlug\);/);
    // The page itself 404s for Gitwork too, so a typed URL finds nothing either.
    const page = readFileSync(join(process.cwd(), "src/app/(app)/app/settings/[section]/page.tsx"), "utf8");
    expect(page).toMatch(/sectionId === "support" && \(!member \|\| isHomeWorkspaceSlug\(member\.workspace\.slug\)\)\) notFound\(\)/);
    expect(page).toMatch(/isHomeWorkspaceSlug/);
  });

  it("stays short enough to scan: one line a row, no more than 15 rows", () => {
    expect(RAIL_ENTRY_COUNT).toBeLessThanOrEqual(15);
  });
});
