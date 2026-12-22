/**
 * §430: route guards for Study and Proof, read from the source.
 * - Study run and plan generation claim the study first and 409 when it's busy.
 * - Study PATCH validates its body (no `status`).
 * - Proof POST has the same canManageDocs gate as PATCH, and a linked proposal must be this
 *   business's on create and on edit.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), "src/app/api", p), "utf8");

describe("Study routes", () => {
  it("run claims the study before starting, and 409s when it can't", () => {
    const src = read("study/studies/[studyId]/run/route.ts");
    expect(src).toMatch(/claimStudyRun\(/);
    expect(src).toMatch(/409/);
    expect(src.indexOf("claimStudyRun(")).toBeLessThan(src.indexOf("after("));
  });

  it("plan generation claims the study before starting, and 409s when it can't", () => {
    const src = read("study/studies/[studyId]/plan/route.ts");
    expect(src).toMatch(/claimPlanGeneration\(/);
    expect(src).toMatch(/409/);
    expect(src.indexOf("claimPlanGeneration(")).toBeLessThan(src.indexOf("after("));
  });

  it("PATCH validates its body", () => {
    expect(read("study/studies/[studyId]/route.ts")).toMatch(/studyUpdateSchema\.parse\(/);
  });
});

describe("Proof routes", () => {
  it("POST asserts canManageDocs before writing", () => {
    const src = read("proof/documents/route.ts");
    const post = src.slice(src.indexOf("export async function POST"));
    expect(post).toMatch(/assertCan\(await getEffectiveUserOrNull\(request\), canManageDocs/);
    expect(post.indexOf("canManageDocs")).toBeLessThan(post.indexOf("proofDocument.create"));
  });

  for (const [file, write] of [
    ["proof/documents/route.ts", "proofDocument.create"],
    ["proof/documents/[id]/route.ts", "proofDocument.update"],
  ] as const) {
    it(`${file} checks proposalId belongs to the workspace before writing`, () => {
      const src = read(file);
      const check = src.search(/document\.findFirst\(\{\s*where:\s*\{\s*id:\s*body\.proposalId,\s*workspaceId/);
      expect(check).toBeGreaterThan(-1);
      expect(check).toBeLessThan(src.indexOf(write));
    });
  }
});
