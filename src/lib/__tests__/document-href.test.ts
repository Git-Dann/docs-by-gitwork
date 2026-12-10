/**
 * Where a document opens (§238). The bug this guards is not a broken URL — it is a URL that
 * works and opens the WRONG editor, which looks like an empty document rather than an error.
 */
import { describe, expect, it } from "vitest";
import { documentHref, isFileBacked } from "@/lib/document-href";
import { FILE_BACKED_DOC_TYPES } from "@/types/proposal";

describe("documentHref", () => {
  it("sends each file-backed type somewhere OTHER than the Blocks editor", () => {
    // The point is not that each has an editor — GRID no longer does — but that none of them is
    // ever answered with the Blocks URL, which would render empty blocks over a file.
    for (const documentType of FILE_BACKED_DOC_TYPES) {
      expect(documentHref({ id: "d1", documentType })).not.toBe("/app/docs/d1");
    }
  });

  it("names the editors", () => {
    expect(documentHref({ id: "d1", documentType: "PRESS" })).toBe("/app/docs/press/d1");
    // Parked (§247): a GRID row still exists, so it goes to the library rather than into Blocks.
    expect(documentHref({ id: "d1", documentType: "GRID" })).toBe("/app/docs");
    expect(documentHref({ id: "d1", documentType: "DECK" })).toBe("/deck?doc=d1");
  });

  it("leaves a sectioned document in Blocks", () => {
    expect(documentHref({ id: "d1", documentType: "PROPOSAL" })).toBe("/app/docs/d1");
    expect(documentHref({ id: "d1" })).toBe("/app/docs/d1");
  });

  it("agrees with isFileBacked", () => {
    for (const documentType of FILE_BACKED_DOC_TYPES) expect(isFileBacked(documentType)).toBe(true);
    expect(isFileBacked("PROPOSAL")).toBe(false);
    expect(isFileBacked(null)).toBe(false);
  });
});
