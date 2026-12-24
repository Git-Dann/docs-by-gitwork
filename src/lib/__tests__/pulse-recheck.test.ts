import { describe, expect, it } from "vitest";
import { recheckOfIssue, recheckResults, settleRecheck } from "@/lib/pulse-recheck";
import type { PulseRecheck } from "@/types/pulse-recheck";

const at = new Date("2026-12-23T10:00:00Z");
const run = (results: PulseRecheck["results"], patch: Partial<PulseRecheck> = {}): PulseRecheck => ({ status: "IDLE", runId: "r", startedAt: at.toISOString(), part: "site", error: null, results, ...patch });

describe("checking a finding again", () => {
  it("only calls a problem fixed when the check ran and passed", () => {
    const r = recheckResults(["a", "b", "c", "d", "e"], [{ checkKey: "a", status: "PASS" }, { checkKey: "b", status: "WARN", detail: "no" }, { checkKey: "c", status: "INCONCLUSIVE" }, { checkKey: "d", status: "SKIPPED" }], at);
    expect(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.outcome]))).toEqual({ a: "PASSES", b: "STILL_THERE", c: "COULD_NOT_TELL", d: "COULD_NOT_TELL", e: "COULD_NOT_TELL" });
    expect(r.b!.detail).toBe("no");
  });

  it("answers for an issue of several checks: fixed only when all of them are", () => {
    const res = recheckResults(["a", "b"], [{ checkKey: "a", status: "PASS" }, { checkKey: "b", status: "FAIL" }], at);
    expect(recheckOfIssue(["a"], run(res))!.outcome).toBe("PASSES");
    expect(recheckOfIssue(["a", "b"], run(res))!.outcome).toBe("STILL_THERE");
    // One of the two was never looked at, so nobody can say the whole issue is fixed.
    expect(recheckOfIssue(["a", "z"], run(res))!.outcome).toBe("COULD_NOT_TELL");
    expect(recheckOfIssue(["z"], run(res))).toBeNull();
    expect(recheckOfIssue(["a"], null)).toBeNull();
  });

  it("says a run its server died under has failed, so the button works again", () => {
    const going = run({}, { status: "RUNNING" });
    expect(settleRecheck(going, at.getTime() + 60_000)!.status).toBe("RUNNING");
    expect(settleRecheck(going, at.getTime() + 20 * 60_000)!.status).toBe("FAILED");
    expect(settleRecheck({ foo: 1 })).toBeNull();
  });
});
