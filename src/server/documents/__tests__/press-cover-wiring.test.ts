/**
 * The cover choice has to survive the trip from a caller to the bytes.
 *
 * `press-template.test.ts` proves each variant renders; this proves the choice is actually
 * carried. Both plumbing points are one line each, which is exactly the kind of line that gets
 * dropped in a refactor and shows up as "the dark cover does nothing" months later (§213).
 */
import { describe, expect, it } from "vitest";

import { PRESS_COVERS } from "@/server/documents/press-template";
import { proposalCreateSchema } from "@/server/validators";

describe("the API accepts a cover choice", () => {
  it.each(PRESS_COVERS)("keeps %s on the parsed body", (cover) => {
    expect(proposalCreateSchema.parse({ title: "T", pressCover: cover })).toMatchObject({
      pressCover: cover,
    });
  });

  it("refuses a cover that does not exist", () => {
    expect(() => proposalCreateSchema.parse({ title: "T", pressCover: "neon" })).toThrow();
  });

  it("is optional — every existing caller omits it", () => {
    expect(proposalCreateSchema.parse({ title: "T" }).pressCover).toBeUndefined();
  });
});
