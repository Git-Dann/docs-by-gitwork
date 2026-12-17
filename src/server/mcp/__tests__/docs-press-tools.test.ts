/**
 * Docs over MCP is Press-first (§409): create_document makes Press only, update_document no longer
 * writes Blocks sections, and duplicate / archive / add-to-wiki exist. These pin the shape an agent
 * sees, and what a copy keeps.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { metadataForCopy } from "@/lib/document-copy";
import { MCP_CREATABLE_DOCUMENT_TYPES } from "@/server/mcp/creatable-types";

const handler = readFileSync("src/server/mcp/handler.ts", "utf8");
const documentTools = readFileSync("src/server/mcp/document-tools.ts", "utf8");
const toolModules = readFileSync("src/server/mcp/tool-modules.ts", "utf8");
const proposalsModule = toolModules.slice(toolModules.indexOf("  proposals: ["), toolModules.indexOf("],", toolModules.indexOf("  proposals: [")));

function toolBlock(source: string, name: string): string {
  const start = source.indexOf(`name: "${name}"`);
  expect(start, name).toBeGreaterThan(-1);
  const next = source.indexOf("\n    name: \"", start + 10);
  return source.slice(start, next === -1 ? undefined : next);
}

describe("Docs over MCP is Press-first", () => {
  it("makes Press documents only", () => {
    expect([...MCP_CREATABLE_DOCUMENT_TYPES]).toEqual(["PRESS"]);
    const create = toolBlock(handler, "create_document");
    expect(create).toContain('documentType: "PRESS"');
    expect(create).not.toMatch(/getDefaultSectionPayload|costLineItems|timelinePhases/);
  });

  it("update_document no longer writes Blocks sections", () => {
    const update = toolBlock(handler, "update_document");
    expect(update).not.toMatch(/sections/);
    expect(update).toContain("set_press_content");
  });

  it("get_document reads a Press document's words, and export_document hands back its Word file", () => {
    expect(toolBlock(documentTools, "get_document")).toContain("wordText(");
    expect(toolBlock(documentTools, "export_document")).toContain("/api/documents/${parsed.documentId}/file");
  });

  it("the new tools are Docs tools", () => {
    for (const name of ["duplicate_document", "archive_document", "add_document_to_wiki"]) {
      expect(proposalsModule).toContain(`"${name}"`);
    }
  });

  it("the Docs duplicate copies the Word file too", () => {
    const route = readFileSync("src/app/api/proposals/[id]/duplicate/route.ts", "utf8");
    expect(route).toMatch(/pressDoc: existing\.pressDoc/);
  });
});

describe("what a copy keeps", () => {
  it("drops an invoice's paid and due dates and the sign-offs, keeps the rest", () => {
    const copy = metadataForCopy(
      { pressSuite: "invoice", pressSuiteMoney: { items: [1] }, pressSuitePaidAt: "2026-12-01", pressSuiteDueAt: "2026-12-31", productSignOff: true, owner: "Old" },
      "Dan",
    );
    expect(copy).toMatchObject({ pressSuite: "invoice", pressSuiteMoney: { items: [1] }, owner: "Dan", productSignOff: false });
    expect(copy).not.toHaveProperty("pressSuitePaidAt");
    expect(copy).not.toHaveProperty("pressSuiteDueAt");
  });

  it("copes with no metadata", () => {
    expect(metadataForCopy(null, null)).toMatchObject({ productSignOff: false });
  });
});
