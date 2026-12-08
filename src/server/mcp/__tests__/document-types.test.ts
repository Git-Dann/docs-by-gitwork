/**
 * Which document types the MCP may create — the guard a comment in `handler.ts` claimed for
 * months without the file existing (§238).
 *
 * The list is derived, not hand-typed, so the risk is not a typo: it is that a new document type
 * lands on the wrong side of the line and nobody notices, in EITHER direction. GRID sat excluded
 * for exactly that reason — it gained a server-side blank workbook and the exclusion list, written
 * when no such thing existed, kept refusing it. So this asserts both halves by name.
 */

import { describe, expect, it } from "vitest";
import { DOCUMENT_TYPES, FILE_BACKED_DOC_TYPES } from "@/types/proposal";
import { MCP_CREATABLE_DOCUMENT_TYPES } from "@/server/mcp/creatable-types";

describe("MCP creatable document types", () => {
  it("creates everything except DECK", () => {
    expect([...MCP_CREATABLE_DOCUMENT_TYPES].sort()).toEqual(
      DOCUMENT_TYPES.filter((type) => type !== "DECK").sort(),
    );
  });

  it("excludes DECK, whose bytes nothing here can compose", () => {
    expect(MCP_CREATABLE_DOCUMENT_TYPES).not.toContain("DECK");
  });

  it("includes the file-backed types the server CAN seed", () => {
    // Being file-backed is not the test — being fillable is. Both of these are seeded at create
    // (`pressDoc` from the Gitwork template, `gridDoc` from `blankWorkbook`) and then writable:
    // PRESS in the Press editor, GRID via `set_grid_content`.
    expect(MCP_CREATABLE_DOCUMENT_TYPES).toContain("PRESS");
    expect(MCP_CREATABLE_DOCUMENT_TYPES).toContain("GRID");
  });

  it("forces a decision about any NEW file-backed type", () => {
    // If a fourth one is added, this fails and whoever added it has to say which side it is on —
    // rather than it quietly inheriting whichever default the filter happens to give it.
    expect([...FILE_BACKED_DOC_TYPES].sort()).toEqual(["DECK", "GRID", "PRESS"]);
  });
});
