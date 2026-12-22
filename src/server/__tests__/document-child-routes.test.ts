/**
 * The old timeline and costing routes deleted and recreated their rows, which broke every
 * payment-schedule row's `timelinePhaseId`, and skipped the SENT / fully-signed locks and the
 * doc-type gate. They now save through `updateDocument`, which has all three.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe.each(["timeline", "costing"])("POST /api/proposals/[id]/%s", (name) => {
  const src = read(`src/app/api/proposals/[id]/${name}/route.ts`);

  it("saves through updateDocument", () => {
    expect(src).toContain("updateDocument(actor, id,");
  });

  it("never deletes and recreates the rows", () => {
    expect(src).not.toMatch(/\.(timelinePhase|costLineItem)\.(deleteMany|createMany)/);
  });
});
