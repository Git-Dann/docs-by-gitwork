import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { proposalCreateSchema } from "@/server/validators";
import { MCP_CREATABLE_DOCUMENT_TYPES } from "@/server/mcp/creatable-types";
import { DOCUMENT_TYPES, FILE_BACKED_DOC_TYPES } from "@/types/proposal";

/**
 * The guard this file exists for.
 *
 * `DocumentType` was a bare TypeScript union, and the same strings were then re-typed by hand in
 * the Zod create schema, in two MCP tool schemas and in two label maps. Adding PRESS and GRID to
 * the Prisma enum and the union (§194) left the Zod schema behind, so every click on the Press
 * card answered `Validation failed: documentType — Invalid option: expected one of …`.
 *
 * `tsc` could not catch it and did not: the stale list was a NARROWER set of string literals, which
 * satisfies every assignment it takes part in. Only a reconciliation against the schema finds it,
 * which is why this reads `schema.prisma` as text rather than trusting a generated type.
 */

/** The enum exactly as `prisma/schema.prisma` declares it — the real source of truth. */
function prismaDocumentTypes(): string[] {
  const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
  const block = /enum DocumentType \{([^}]*)\}/.exec(schema);
  if (!block) throw new Error("No `enum DocumentType` in schema.prisma");

  return block[1]
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter(Boolean);
}

describe("DOCUMENT_TYPES is the one list", () => {
  it("matches the Prisma enum exactly, in order", () => {
    // Order matters only so the two files stay readable side by side; the real assertion is that
    // neither list carries a member the other does not.
    expect([...DOCUMENT_TYPES]).toEqual(prismaDocumentTypes());
  });

  it("names a document type the database cannot store", () => {
    // The opposite direction, stated separately so a failure says WHICH way it drifted.
    const prisma = new Set(prismaDocumentTypes());
    expect(DOCUMENT_TYPES.filter((type) => !prisma.has(type))).toEqual([]);
  });
});

describe("the create schema accepts every type", () => {
  // The actual regression. Driving the real schema, not re-reading its declaration: the bug was
  // that the declaration and the enum disagreed, so asserting on the declaration proves nothing.
  it.each(DOCUMENT_TYPES)("accepts %s", (documentType) => {
    const parsed = proposalCreateSchema.safeParse({ title: "A document", documentType });

    expect(parsed.success, parsed.error?.issues[0]?.message).toBe(true);
  });

  it("still rejects a type that does not exist", () => {
    // Guard against "fixing" the above by loosening the field to z.string().
    expect(proposalCreateSchema.safeParse({ title: "A document", documentType: "SPREADSHEET" }).success)
      .toBe(false);
  });
});

/**
 * Which of those types an MCP client may CREATE — the guard `handler.ts` has always claimed here.
 *
 * The claim was half true: this file existed, but it reconciled the type list with the database
 * and the create schema and said nothing about the MCP's own narrowing. So the narrowing drifted
 * unwatched, and GRID sat excluded long after `blankWorkbook()` could seed one (§238).
 *
 * The list is derived, not hand-typed, so the risk is not a typo: it is a new type landing on the
 * wrong side of the line in EITHER direction. Both are asserted by name.
 */
describe("MCP creatable document types", () => {
  it("creates Press only, as Docs' own New document does (§341, §409)", () => {
    expect([...MCP_CREATABLE_DOCUMENT_TYPES]).toEqual(["PRESS"]);
    // Every Blocks type stays a real type (older documents still open), but none can be made.
    for (const type of DOCUMENT_TYPES.filter((t) => t !== "PRESS")) {
      expect(MCP_CREATABLE_DOCUMENT_TYPES as readonly string[]).not.toContain(type);
    }
  });

  it("excludes the two nobody could then fill", () => {
    // DECK's bytes are a vendored slide app's own format. GRID's editor is parked (§247), so a
    // workbook an agent wrote would have nothing to open it — which is the same failure in a
    // different disguise, and the reason this is NOT simply "is it file-backed".
    expect(MCP_CREATABLE_DOCUMENT_TYPES).not.toContain("DECK");
    expect(MCP_CREATABLE_DOCUMENT_TYPES).not.toContain("GRID");
  });

  it("includes PRESS, the one file-backed type the server can seed and an agent can write", () => {
    expect(MCP_CREATABLE_DOCUMENT_TYPES).toContain("PRESS");
  });

  it("forces a decision about any NEW file-backed type", () => {
    // If a fourth one is added, this fails and whoever added it has to say which side it is on —
    // rather than it quietly inheriting whichever default the filter happens to give it.
    expect([...FILE_BACKED_DOC_TYPES].sort()).toEqual(["DECK", "GRID", "PRESS"]);
  });
});
