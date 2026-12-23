// The fix agent's branch used to be `pulse/audit-fixes-YYYY-MM-DD`, so a second run on the
// same day collided with the first run's branch, every GitHub write after it failed, and the
// person got `prUrl: null` with no reason.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { fixBranchName } from "../fix-agent";

describe("fixBranchName", () => {
  it("differs for two runs on the same day", () => {
    const a = fixBranchName("cmabc123456789", new Date("2026-12-22T09:00:00Z"));
    const b = fixBranchName("cmabc123456789", new Date("2026-12-22T15:30:07Z"));
    expect(a).not.toBe(b);
  });

  it("differs for two scans at the same moment", () => {
    const at = new Date("2026-12-22T09:00:00Z");
    expect(fixBranchName("scan-aaaaaaaa", at)).not.toBe(fixBranchName("scan-bbbbbbbb", at));
  });

  it("is a valid, readable git ref", () => {
    const name = fixBranchName("cm/x..y~z", new Date("2026-12-22T09:00:00Z"));
    expect(name).toBe("pulse/audit-fixes-20261222-090000-cmxyz");
    expect(name).not.toMatch(/\.\.|~|\^|:|\s/);
  });
});
