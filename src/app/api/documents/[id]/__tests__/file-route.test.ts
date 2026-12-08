import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The storage contract for Press and Grid.
 *
 * Asserted against the source because the interesting properties are structural — which gate runs,
 * which column a type writes to, and that a caller cannot choose. A request-level test would need
 * a database and would still not show that PRESS can never write `gridDoc`.
 */

// `__dirname` is …/src/app/api/documents/[id]/__tests__ — six levels to the repo root.
const root = join(__dirname, "..", "..", "..", "..", "..", "..");
const route = readFileSync(join(root, "src/app/api/documents/[id]/file/route.ts"), "utf8");
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");

function handler(method: "GET" | "PUT"): string {
  const from = route.indexOf(`export async function ${method}`);
  const next = route.indexOf("export async function", from + 10);
  return route.slice(from, next === -1 ? undefined : next);
}

describe("the file route is gated", () => {
  it("scopes both halves to the caller's workspace", () => {
    // Without this, a document id from another business is enough to read or overwrite its file.
    for (const method of ["GET", "PUT"] as const) {
      expect(handler(method), method).toContain("requireDocumentInWorkspace(");
    }
  });

  it("requires canManageDocs to WRITE, and checks it before doing anything", () => {
    const put = handler("PUT");
    expect(put).toContain("canManageDocs");
    // Order matters: the permission check must precede the body read and the update.
    expect(put.indexOf("canManageDocs")).toBeLessThan(put.indexOf("prisma.document.update"));
  });

  it("does not require manage rights to READ", () => {
    // Viewing a document you can already see is not an edit.
    expect(handler("GET")).not.toContain("canManageDocs");
  });
});

describe("the document's own type decides the substrate", () => {
  it("PRESS writes bytes, GRID writes JSON, and neither can write the other's column", () => {
    const put = handler("PUT");
    const grid = put.slice(put.indexOf('=== "GRID"'), put.indexOf('=== "PRESS"'));
    const press = put.slice(put.indexOf('=== "PRESS"'));

    expect(grid).toContain("gridDoc:");
    expect(grid).not.toContain("pressDoc:");
    expect(press).toContain("pressDoc:");
    expect(press).not.toContain("gridDoc:");
  });

  it("refuses a document that is neither", () => {
    // A PROPOSAL's content is its sections; writing a .docx onto one would be silent corruption.
    for (const method of ["GET", "PUT"] as const) {
      expect(handler(method), method).toContain("Not a Press or Grid document");
    }
  });

  it("caps both payloads, with the SAME ceilings the MCP writers use", () => {
    // The two constants used to be declared here, where only this route could see them. The MCP
    // can now write both substrates (§238), so each ceiling lives beside its format and both
    // writers import it — an agent must not be able to store what the editor then refuses to save.
    expect(route).toMatch(/import \{[^}]*MAX_PRESS_BYTES[^}]*\} from "@\/server\/documents\/press-body"/);
    expect(route).toMatch(/import \{[^}]*MAX_GRID_BYTES[^}]*\} from "@\/lib\/grid-workbook"/);
    expect(route).toMatch(/MAX_PRESS_BYTES/);
    expect(route).toMatch(/MAX_GRID_BYTES/);
    expect(handler("PUT")).toContain("413");
  });
});

describe("an unsaved document is not an error", () => {
  it("answers null rather than 404 when nothing has been saved yet", () => {
    // A brand-new Press/Grid document has no payload until its first save. Treating that as a
    // failure would make every new document open to an error state.
    const get = handler("GET");
    expect(get).toContain("press: null");
    expect(get).toContain("gridDoc ?? null");
  });
});

describe("the columns exist and are nullable", () => {
  it("pressDoc is Bytes and gridDoc is Json, both optional", () => {
    // Bytes for .docx (binary), Json for a workbook snapshot (already JSON) — and nullable,
    // because a document exists before its content does.
    expect(schema).toMatch(/pressDoc\s+Bytes\?/);
    expect(schema).toMatch(/gridDoc\s+Json\?/);
  });
});
