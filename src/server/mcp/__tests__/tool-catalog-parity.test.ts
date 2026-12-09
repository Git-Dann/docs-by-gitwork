/**
 * The MCP tool list exists in THREE places and nothing checked they agreed.
 *
 *   1. `src/server/mcp/handler.ts`                    — the registry that actually runs
 *   2. `src/components/settings/mcp-tools-catalog.tsx` — what a user reads before enabling it
 *   3. `scripts/mcp-smoke.ts`                          — a manual smoke script
 *
 * The catalog's own header comment says "keep this list in step with TOOLS in handler.ts
 * (the mcp-smoke test guards the count there)". It did not: `mcp-smoke` is not wired into
 * `verify` or CI, so nothing ran it — and the catalog had silently fallen TWO tools behind
 * (`create_course_request`, `list_course_requests`) before this test was written.
 *
 * That matters because the catalog is the page someone reads to decide what Claude can do
 * with their workspace. A tool missing from it is a capability nobody knows they granted;
 * a tool listed that does not exist is a promise the product cannot keep.
 *
 * Source text rather than imports: the catalog is a `"use client"` component and the
 * handler pulls in Prisma and the whole server tree, neither of which a node test wants.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/** Every `name: "..."` at a tool-entry's indentation. */
function toolNames(relative: string, indent = 4): string[] {
  const src = readFileSync(join(ROOT, relative), "utf8");
  return [...src.matchAll(new RegExp(`^ {${indent}}name: "([a-z_]+)",$`, "gm"))].map((m) => m[1]).sort();
}

// Tools in their own modules (a factory spread into TOOLS) are found by file name: every
// `src/server/mcp/*-tools.ts`. Listing them by hand is how seven document tools once shipped with
// none of them in the catalog a user reads (§238): a new module was simply never added here.
const MODULE_INDENT: Record<string, number> = { "document-tools.ts": 4 };
const toolModules = readdirSync(join(ROOT, "src/server/mcp")).filter((f) => f.endsWith("-tools.ts"));
const handler = [
  ...toolNames("src/server/mcp/handler.ts"),
  ...toolModules.flatMap((f) => toolNames(`src/server/mcp/${f}`, MODULE_INDENT[f] ?? 6)),
].sort();
const catalog = toolNames("src/components/settings/mcp-tools-catalog.tsx");

describe("MCP tool lists agree", () => {
  it("finds tools at all — a broken matcher would pass everything silently", () => {
    // Without this, a regex that matched nothing would report two empty lists as equal.
    expect(handler.length).toBeGreaterThan(20);
    expect(catalog.length).toBeGreaterThan(20);
  });

  it("every tool module is actually spread into the registry", () => {
    // A module that's written and tested but never spread into TOOLS ships nothing.
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    for (const f of toolModules) {
      const factory = readFileSync(join(ROOT, `src/server/mcp/${f}`), "utf8").match(/export function (build[A-Za-z]+Tools)\(/)?.[1];
      if (!factory) continue;
      expect(src, `${f}: ${factory} is never spread into TOOLS`).toMatch(new RegExp(`\\.\\.\\.${factory}\\(`));
    }
  });

  it("every registered tool is described in the user-facing catalog", () => {
    const missing = handler.filter((n) => !catalog.includes(n));
    expect(missing, `not in mcp-tools-catalog.tsx: ${missing.join(", ")}`).toEqual([]);
  });

  it("the catalog describes no tool that does not exist", () => {
    const phantom = catalog.filter((n) => !handler.includes(n));
    expect(phantom, `in the catalog but not registered: ${phantom.join(", ")}`).toEqual([]);
  });

  it("the smoke script's expected list and count match the registry", () => {
    // Not run by `verify` (it needs a live server), so it drifts unwatched. Its
    // expectations are plain text and can be checked here for free.
    const smoke = readFileSync(join(ROOT, "scripts/mcp-smoke.ts"), "utf8");
    // ⚠️ Read the COMPARISON, not the message beside it. The count appears twice —
    // `check("returns 35 tools", tools.length === 35, …)` — and the first version of
    // this test read only the prose. Changing the comparison to 34 left the message
    // saying 35, so the test passed against a script that would now fail for real.
    const compared = smoke.match(/tools\.length === (\d+)/);
    expect(compared, "mcp-smoke.ts no longer compares a tool count").toBeTruthy();
    expect(Number(compared![1]), "mcp-smoke.ts asserts the wrong tool count").toBe(handler.length);

    const stated = smoke.match(/returns (\d+) tools/);
    expect(stated, "mcp-smoke.ts no longer states a tool count").toBeTruthy();
    expect(Number(stated![1]), "mcp-smoke.ts's message disagrees with its own assertion").toBe(
      handler.length,
    );

    const block = smoke.slice(smoke.indexOf("const expected = ["));
    const listed = [...block.slice(0, block.indexOf("]")).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    const missing = handler.filter((n) => !listed.includes(n));
    expect(missing, `not in mcp-smoke.ts's expected list: ${missing.join(", ")}`).toEqual([]);
  });
});

describe("running-cost tools are registered", () => {
  it.each([
    "get_running_costs",
    "set_cost_line",
    "delete_cost_line",
    "set_running_costs_settings",
  ])("%s", (name) => {
    expect(handler).toContain(name);
  });

  it("the three writers are gated on 'Manage clients'", () => {
    // Reading a cost model is fine for anyone who can see the client; writing one
    // changes a figure the client reads, so it takes the same permission the REST
    // routes require. A tool that forgot would be a quiet privilege hole.
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    for (const name of ["set_cost_line", "delete_cost_line", "set_running_costs_settings"]) {
      const start = src.indexOf(`name: "${name}",`);
      const end = src.indexOf('    name: "', start + 20);
      const block = src.slice(start, end === -1 ? undefined : end);
      expect(block, `${name} is not gated`).toContain("assertCan(user, canManageClients");
    }
  });
});

describe("comparison tools are registered and their writers gated", () => {
  const WRITERS = [
    "create_comparison",
    "update_comparison",
    "add_comparison_columns",
    "rename_comparison_column",
    "remove_comparison_column",
    "add_comparison_rows",
    "set_comparison_cells",
    "delete_comparison",
    "enable_wiki_section",
  ];

  it.each(["list_comparisons", "get_comparison", ...WRITERS])("%s", (name) => {
    expect(handler).toContain(name);
  });

  it("every writer asserts 'Manage clients' — a table is something the client reads", () => {
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    for (const name of WRITERS) {
      const start = src.indexOf(`name: "${name}",`);
      const end = src.indexOf('    name: "', start + 20);
      const block = src.slice(start, end === -1 ? undefined : end);
      expect(block, `${name} is not gated`).toContain("assertCan(user, canManageClients");
    }
  });
});

describe("Sheets is retired (CLAUDE.md §127)", () => {
  it("no sheet tools are registered or described", () => {
    expect(handler.filter((n) => n.includes("sheet") && !n.startsWith("sheets_to_board"))).toEqual([]);
    expect(catalog.filter((n) => n.includes("sheet") && !n.startsWith("sheets_to_board"))).toEqual([]);
    expect(existsSync(join(ROOT, "src/server/mcp/sheet-tools.ts"))).toBe(false);
  });

  it("enable_wiki_section can't switch Sheets back on", () => {
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    const toggles = src.slice(src.indexOf("const WIKI_SECTION_TOGGLES"), src.indexOf("const TOGGLEABLE_WIKI_SECTIONS"));
    expect(toggles).toContain("board:");
    expect(toggles).not.toMatch(/\bsheets:/);
  });

  it("moving sheets onto the board is there, and both tools need 'Manage clients'", () => {
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    for (const name of ["sheets_to_board_plan", "sheets_to_board_apply"]) {
      expect(handler).toContain(name);
      const start = src.indexOf(`name: "${name}",`);
      const end = src.indexOf('    name: "', start + 20);
      expect(src.slice(start, end), `${name} is not gated`).toContain("assertCan(user, canManageClients");
    }
  });
});

describe("monitor tools are registered and gated", () => {
  const src = () => readFileSync(join(ROOT, "src/server/mcp/monitor-tools.ts"), "utf8");
  const block = (name: string) => {
    const s = src();
    const start = s.indexOf(`name: "${name}",`);
    expect(start, `${name} not found`).toBeGreaterThan(-1);
    const end = s.indexOf('      name: "', start + 20);
    return s.slice(start, end === -1 ? undefined : end);
  };

  it.each(["summarise_monitors", "update_monitor", "check_monitor", "delete_monitor", "list_monitor_incidents", "update_monitor_incident"])(
    "%s",
    (name) => expect(handler).toContain(name),
  );

  it("the writers need 'Manage clients', like add_monitor", () => {
    for (const name of ["update_monitor", "check_monitor", "delete_monitor"]) {
      expect(block(name), `${name} is not gated`).toContain("assertCan(user, canManageClients");
    }
  });

  it("the every-client readers need the Monitors permission, as the Monitors page does", () => {
    expect(block("summarise_monitors")).toContain("assertMonitorsReader(user)");
    expect(block("list_monitor_incidents")).toContain("assertMonitorsReader(user)");
  });

  it("incident actions are for the team, on a client the caller can see", () => {
    const b = block("update_monitor_incident");
    expect(b).toContain("assertTeam(user)");
    expect(b).toContain("resolveClient(user, p.client)");
  });
});

describe("project tools are registered and the writer gated", () => {
  it.each(["list_projects", "create_project"])("%s", (name) => {
    expect(handler).toContain(name);
  });

  it("create_project needs 'Manage clients', and list_projects only shows money to financial viewers", () => {
    const src = readFileSync(join(ROOT, "src/server/mcp/handler.ts"), "utf8");
    const block = (name: string) => {
      const start = src.indexOf(`name: "${name}",`);
      const end = src.indexOf('    name: "', start + 20);
      return src.slice(start, end === -1 ? undefined : end);
    };
    expect(block("create_project")).toContain("assertCan(user, canManageClients");
    expect(block("list_projects")).toContain("financials: canViewClientFinancials(user)");
  });
});
