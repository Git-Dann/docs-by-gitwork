/**
 * The optional hard stop on the AI budget (§357): off by default, says why when it stops, and
 * fails open when spend can't be read, so a billing outage never silences Dispatch.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const findUnique = vi.fn<(args: unknown) => Promise<{ dispatchConfig: unknown } | null>>();
vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUnique: (a: unknown) => findUnique(a) } } }));

const budget = await import("../budget");

const period = { label: "December 2026" };

describe("budgetStopReason", () => {
  beforeEach(() => findUnique.mockReset());

  it("is null when the hard stop is off (the default), without reading spend", async () => {
    findUnique.mockResolvedValue({ dispatchConfig: { budgetUsd: 100 } });
    expect(await budget.budgetStopReason("ws1")).toBeNull();
  });

  it("says why once spend reaches the budget, and not before", () => {
    expect(budget.hardStopMessage({ spentUsd: 40, budgetUsd: 100, period })).toBeNull();
    expect(budget.hardStopMessage({ spentUsd: 99.99, budgetUsd: 100, period })).toBeNull();
    const over = budget.hardStopMessage({ spentUsd: 100, budgetUsd: 100, period });
    expect(over).toMatch(/December 2026 is used up \(\$100\.00 of \$100\.00\)/);
    expect(over).toMatch(/Dispatch → Settings/);
  });

  it("never stops when no budget is set", () => {
    expect(budget.hardStopMessage({ spentUsd: 5, budgetUsd: 0, period })).toBeNull();
  });

  it("stops at spend >= budget, fails open on an error, and every Dispatch entry point checks it", () => {
    const src = readFileSync(path.join(__dirname, "../budget.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function budgetStopReason"));
    expect(fn).toMatch(/\.budgetHardStop\) return null/);
    expect(fn).toMatch(/budgetStatus\(workspaceId, now\)\.catch\(\(\) => null\)/);
    expect(fn).toMatch(/hardStopMessage\(status\)/);
    for (const file of ["../loop.ts", "../draft.ts", "../small-talk.ts"]) {
      expect(readFileSync(path.join(__dirname, file), "utf8"), file).toMatch(/budgetStopReason\(/);
    }
  });
});
