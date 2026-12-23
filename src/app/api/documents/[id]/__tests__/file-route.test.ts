import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The storage contract for Press.
 *
 * Asserted against the source because the interesting properties are structural — which gate runs,
 * which column a type writes to, and that a caller cannot choose. A request-level test would need
 * a database and would still not show that PRESS can never write `gridDoc`.
 *
 * It covered Grid too until §247 parked it. The `gridDoc` column is deliberately still in the
 * schema, and the last case below keeps asserting that — a dormant column that quietly vanished
 * would make bringing Grid back a migration rather than a revert.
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
    expect(put.indexOf("document.update(")).toBeGreaterThan(-1);
    expect(put.indexOf("canManageDocs")).toBeLessThan(put.indexOf("document.update("));
  });

  it("does not require manage rights to READ", () => {
    // Viewing a document you can already see is not an edit.
    expect(handler("GET")).not.toContain("canManageDocs");
  });
});

describe("the document's own type decides the substrate", () => {
  it("PRESS writes bytes, and writes nothing else", () => {
    const put = handler("PUT");
    const press = put.slice(put.indexOf('=== "PRESS"'));

    expect(press).toContain("pressDoc:");
    // The route must not touch the dormant column (§247). It is kept in the schema so Grid can
    // return, not so something else can write to it in the meantime.
    expect(put).not.toContain("gridDoc:");
  });

  it("refuses a document that is not Press", () => {
    // A PROPOSAL's content is its sections; writing a .docx onto one would be silent corruption.
    // A GRID now lands here too, which is correct: nothing can read or write one (§247).
    for (const method of ["GET", "PUT"] as const) {
      expect(handler(method), method).toContain("Not a Press document");
    }
  });

  it("caps the payload with the SAME ceiling the MCP writer uses", () => {
    // The constant used to be declared here, where only this route could see it. The MCP writes
    // the same substrate (§238), so the ceiling lives beside the format and both writers import
    // it — an agent must not be able to store what the editor then refuses to save.
    expect(route).toMatch(/import \{[^}]*MAX_PRESS_BYTES[^}]*\} from "@\/server\/documents\/press-body"/);
    expect(route).toMatch(/MAX_PRESS_BYTES/);
    expect(handler("PUT")).toContain("413");
  });
});

describe("an unsaved document is not an error", () => {
  it("answers null rather than 404 when nothing has been saved yet", () => {
    // A brand-new Press document has no payload until its first save. Treating that as a failure
    // would make every new document open to an error state.
    const get = handler("GET");
    expect(get).toContain("press: null");
  });
});

describe("the columns exist and are nullable", () => {
  it("pressDoc is Bytes and gridDoc is Json, both optional", () => {
    // Bytes for .docx (binary), Json for a workbook snapshot (already JSON) — and nullable,
    // because a document exists before its content does. `gridDoc` is asserted even though
    // nothing reads or writes it: §247 kept the column ON PURPOSE so Grid can come back as a
    // revert rather than a migration, and a column nobody guards is a column that drifts out.
    expect(schema).toMatch(/pressDoc\s+Bytes\?/);
    expect(schema).toMatch(/gridDoc\s+Json\?/);
  });
});

describe("a save can't silently overwrite someone else's (§430)", () => {
  it("GET hands out the stored file's version", () => {
    expect(handler("GET")).toContain("pressVersion(");
    expect(route).toContain('"X-Press-Version"');
  });

  it("PUT honours If-Match under a row lock and answers 409 when stale", () => {
    const put = handler("PUT");
    expect(put).toContain('headers.get("if-match")');
    expect(put).toContain("FOR UPDATE");
    expect(put).toContain("409");
  });

  it("PUT refuses a signed or out-for-signature document before writing", () => {
    const put = handler("PUT");
    expect(put).toContain("pressEditLock(");
    expect(put).toContain("423");
    expect(put.indexOf("pressEditLock(")).toBeLessThan(put.indexOf("document.update("));
  });

  it("PUT checks the zip really is a Word document, and the declared size before buffering", () => {
    const put = handler("PUT");
    expect(put).toContain("isDocx(bytes)");
    expect(put.indexOf('headers.get("content-length")')).toBeLessThan(put.indexOf("request.arrayBuffer()"));
  });
});

describe("the cover route follows the same lock (§430)", () => {
  const cover = readFileSync(join(root, "src/app/api/documents/[id]/cover/route.ts"), "utf8");
  it("refuses a locked document and returns the new version", () => {
    expect(cover).toContain("pressEditLock(");
    expect(cover).toContain("423");
    expect(cover).toContain('"X-Press-Version"');
  });
});
