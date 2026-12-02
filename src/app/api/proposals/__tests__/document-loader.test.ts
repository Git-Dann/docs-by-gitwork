import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The editor page and its API route must share ONE access implementation.
 *
 * The page server-renders the document now, so "which documents may this user see" exists in a
 * place it did not before. Two copies of that logic is the kind of duplication that ends with one
 * of them quietly missing a gate — and the gate here is not cosmetic: a developer must not be able
 * to open an admin document type, and a user without `docs.viewCosts` must not receive costs in
 * the payload. A leak would be invisible, because both copies would still render a document.
 */

const root = join(__dirname, "..", "..", "..", "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

const route = read("app", "api", "proposals", "[id]", "route.ts");
const page = read("app", "(app)", "app", "docs", "[id]", "page.tsx");
const server = read("server", "documents-load.ts");

describe("loadDocumentForViewer is the single gate", () => {
  it("the API route uses it rather than querying directly", () => {
    expect(route).toContain("loadDocumentForViewer");
    // The direct query is what it replaced — if this comes back, the copies have re-forked.
    expect(route).not.toContain("prisma.document.findFirst");
  });

  it("the editor page uses it too", () => {
    expect(page).toContain("loadDocumentForViewer");
  });

  it("applies the document-type gate", () => {
    expect(server).toMatch(/allowedDocTypesForUser\(user\)\.includes\(document\.documentType\)/);
  });

  it("applies the cost field gate", () => {
    expect(server).toMatch(/canViewCosts: user \? canViewCosts\(user\) : true/);
  });

  it("returns null for not-found AND not-allowed, so neither leaks the other", () => {
    const body = server.slice(server.indexOf("export async function loadDocumentForViewer"));
    expect((body.match(/return null;/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe("the editor page server-renders the document", () => {
  it("passes it to the layout as initialProposal", () => {
    expect(page).toContain("initialProposal={initialProposal}");
  });

  it("is force-dynamic, because the payload depends on the viewer", () => {
    // Cached, one user's cost-bearing copy could be served to another who may not see costs.
    expect(page).toContain('export const dynamic = "force-dynamic"');
  });

  it("does not hard-fail when the server load returns nothing", () => {
    expect(page).toContain(".catch(() => null)");
    // Asserted on the IMPORT, not the call: the page's own docstring explains why `notFound()`
    // would be wrong here, so searching for the call text matches the explanation of it.
    expect(page).not.toMatch(/^import .*notFound.*$/m);
  });
});
