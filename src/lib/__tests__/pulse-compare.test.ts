import { describe, expect, it } from "vitest";
import { compareScans, gatingIssues } from "@/lib/pulse-compare";
import { codeLocations } from "@/lib/pulse-locations";
import { buildIssues, type IssueCheck } from "@/lib/pulse-issues";
import { reportIssues } from "@/lib/pulse-report-issues";

const c = (checkKey: string, status: string): IssueCheck => ({ checkKey, label: checkKey, category: "Security", status, detail: null, evidence: null, confidence: "HIGH", trustBucket: status === "FAIL" ? "CONFIRMED" : null }) as IssueCheck;
const keys = (l: { checkKeys: string[] }[]) => l.flatMap((i) => i.checkKeys);

describe("compareScans", () => {
  const before = [c("a_ok", "PASS"), c("b_bad", "FAIL"), c("c_warned", "WARN"), c("d_unseen", "INCONCLUSIVE"), c("f_gone", "WARN"), c("g_same", "WARN")];
  const now = [c("a_ok", "FAIL"), c("b_bad", "PASS"), c("c_warned", "FAIL"), c("d_unseen", "FAIL"), c("e_new_check", "FAIL"), c("f_gone", "SKIPPED"), c("g_same", "WARN")];
  const r = compareScans(before, now);

  it("blames a change only for what passed before, or got worse", () => {
    expect(keys(r.newIssues).sort()).toEqual(["a_ok", "c_warned"]);
  });
  it("does not blame it for what nobody could see last time, or for a check that did not exist", () => {
    expect(keys(r.unclear).sort()).toEqual(["d_unseen", "e_new_check"]);
  });
  it("calls a problem fixed only when it passes, not when it stopped being checked", () => {
    expect(keys(r.fixed)).toEqual(["b_bad"]);
    expect(keys(r.stillOpen)).toEqual(["g_same"]);
  });
  it("leaves out what the team has already accepted", () => {
    const accepted = reportIssues(now, { accepted: ["a_ok"], notReal: [] });
    expect(accepted.accepted).toHaveLength(1);
    const state = { checkKey: "a_ok", decision: "ACCEPTED_RISK" as const, note: null, taskId: null, decidedByName: null, decidedAt: null };
    const s = compareScans(before, now, [state]);
    expect(keys(s.newIssues)).toEqual(["c_warned"]);
    expect(keys(s.setAside)).toEqual(["a_ok"]);
  });
  it("never stops a build for polish", () => {
    const [polish] = buildIssues([{ ...c("media_kit", "WARN"), category: "SEO", confidence: "LOW" }]);
    expect(polish!.tier).toBe("P3");
    expect(gatingIssues({ newIssues: [polish!] })).toEqual([]);
  });
});

describe("codeLocations", () => {
  const at = (detail: string, evidence: string | null = null) => codeLocations({ detail, evidence }).map((l) => (l.line ? `${l.path}:${l.line}` : l.path));
  it("reads files and lines out of what a check said", () => {
    expect(at("Raw SQL in src/server/db.ts:42 and app/api/[id]/route.ts.")).toEqual(["src/server/db.ts:42", "app/api/[id]/route.ts"]);
    expect(at("x", "Repository evidence: src/components/clients/wiki/page.tsx")).toEqual(["src/components/clients/wiki/page.tsx"]);
    expect(at("in .github/workflows/deploy.yml:9")).toEqual([".github/workflows/deploy.yml:9"]);
    expect(at("The image in Dockerfile runs as root")).toEqual(["Dockerfile"]);
  });
  it("does not take a page address, a library name or a page's markup for a file", () => {
    expect(at("https://example.com/assets/app.js returned 200; built with Next.js and Node.js")).toEqual([]);
    expect(at("x", '{"failures":[{"selector":"body > a.b/c.css"}]}')).toEqual([]);
    expect(at("/privacy.html is missing")).toEqual([]);
  });
});
