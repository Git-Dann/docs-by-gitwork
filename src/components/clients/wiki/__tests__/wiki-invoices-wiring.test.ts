import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Invoices (§389) are money, so the page is walled off from the rest of the wiki. Each of these
 * walls is a list entry or a line that's easy to "tidy" away, and none is a compile error:
 *
 *   - it can't be shared on its own (not in SHAREABLE_SECTIONS or the share labels);
 *   - the copy of the wiki every client user gets never says it's on (`forPublic`);
 *   - nothing outside the invoice routes and the share page reads the module that lists the
 *     folder, so Dispatch, the MCP, the knowledge index and the iOS reads can't reach it;
 *   - the team's nav shows it only through the shared rule, and the client's only through the
 *     per-viewer flag the share page works out.
 *
 * Reads source rather than importing, like `wiki-section-wiring.test.ts`.
 */

const ROOT = join(process.cwd(), "src");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

function declBlock(source: string, marker: string): string {
  const start = source.indexOf(marker);
  expect(start, `declaration not found: ${marker}`).toBeGreaterThan(-1);
  const rest = source.slice(start + marker.length);
  const close = /\n[ \t]*[\]}]/.exec(rest);
  expect(close, `unterminated declaration: ${marker}`).not.toBeNull();
  return marker + rest.slice(0, close!.index);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe("Invoices stay behind their own gate (§389)", () => {
  it("can't be shared as a page of its own", () => {
    const wiki = read("server/wiki.ts");
    expect(declBlock(wiki, "const SHAREABLE_SECTIONS = [")).not.toContain('"invoices"');
    expect(declBlock(read("lib/wiki-share-preview.ts"), "WIKI_SHARE_SECTION_LABELS")).not.toMatch(/\binvoices\b/);
  });

  it("the client's copy of the wiki never says it's on", () => {
    const wiki = read("server/wiki.ts");
    const pub = wiki.slice(wiki.indexOf("function forPublic"));
    expect(pub).toContain("invoicesEnabled: false,");
    expect(read("lib/wiki-client-visibility.ts")).not.toContain("invoices");
  });

  it("only the invoice routes and the share page import the server module", () => {
    const allowed = new Set([
      "app/api/clients/[slug]/wiki/invoices/route.ts",
      "app/api/clients/[slug]/wiki/invoices/file/[fileId]/route.ts",
      "app/api/clients/[slug]/wiki/invoices/settings/route.ts",
      "app/api/wiki/[token]/invoices/route.ts",
      "app/api/wiki/[token]/invoices/file/[fileId]/route.ts",
      "app/wiki/[slug]/[token]/page.tsx",
    ]);
    const importers = walk(ROOT)
      .filter((file) => !file.includes("__tests__"))
      .filter((file) => /from\s+["']@\/server\/wiki-invoices["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));
    expect(importers.sort()).toEqual([...allowed].sort());
  });

  it("the team's nav uses the shared rule; the client's uses the per-viewer flag", () => {
    const workspace = read("components/clients/wiki/wiki-workspace.tsx");
    expect(workspace).toContain("teamSeesInvoices(role, permissions)");
    expect(workspace).toContain("const invoicesOn = seesMoney && wiki.invoicesEnabled;");
    const publicView = read("components/clients/wiki/wiki-public-view.tsx");
    expect(publicView).toContain("invoices && !onlySection");
    const page = read("app/wiki/[slug]/[token]/page.tsx");
    expect(page).toContain("onlySection ? false : await shareViewerSeesInvoices(");
  });

  it("the server's team gate is the same rule, not Money's", () => {
    const server = read("server/wiki-invoices.ts");
    expect(server).toContain("if (!teamSeesInvoices(user.role, user.permissions)) throw new NotFoundError();");
    expect(server).not.toContain("canViewClientFinancials(");
  });

  it("no dashboard card: the arrangement is shared by everyone who opens the wiki", () => {
    expect(read("components/clients/wiki/wiki-dashboard.tsx")).toContain('.filter((s) => s !== "invoices")');
  });
});
