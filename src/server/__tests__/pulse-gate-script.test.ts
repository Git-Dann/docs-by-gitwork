import { describe, expect, it } from "vitest";
// A plain script, served from public/ for any repository's CI.
import * as gate from "../../../public/pulse-gate.mjs";
import { targetOf } from "@/lib/pulse-projects";

const verdict = (decision: string, patch: object = {}) => ({
  url: "https://a.test", healthScore: 70, summary: "s", confirmedIssues: [], issues: [],
  gate: { decision, policy: { id: "launch-ready", version: 1 }, metrics: { health: 70, coverage: 80 }, blocking: [], conditional: [], unverified: [] },
  ...patch,
});
const args = (s: string) => gate.readArgs(s.split(" "));
const issue = { problem: "Sessions can be read by scripts", priority: "Fix first", fix: "Set HttpOnly", why: null, locations: [{ path: "src/a,b.ts", line: 4 }] };
const compared = (newIssues: object[], newGating = newIssues.length) => ({ comparedWith: { scanId: "s", scannedAt: "2026-12-01T00:00:00Z", healthScore: 60 }, reason: null, newIssues, newGating, fixed: [], stillOpen: 3, notCheckedBefore: 0, setAside: 0 });
const code = (v: object, a: string) => gate.decide(v, args(a)).code;

describe("the deploy gate script", () => {
  it("exits on the release decision", () => {
    expect(code(verdict("READY"), "--url u")).toBe(0);
    expect(code(verdict("CONDITIONAL"), "--url u")).toBe(0);
    expect(code(verdict("CONDITIONAL"), "--url u --strict")).toBe(4);
    expect(code(verdict("BLOCKED"), "--url u --allow-inconclusive --no-fail-on-confirmed")).toBe(1);
    expect(code(verdict("INCONCLUSIVE"), "--url u")).toBe(3);
    expect(code(verdict("READY", { confirmedIssues: [{}] }), "--url u")).toBe(4);
    expect(code(verdict("READY"), "--url u --min-score 80")).toBe(4);
    expect(code({ url: "x" }, "--url u")).toBe(2);
  });

  it("with --new-only, stops for what this change broke and says the product is still blocked", () => {
    expect(code(verdict("BLOCKED", { comparison: compared([issue]) }), "--url u --new-only")).toBe(5);
    const ok = gate.decide(verdict("BLOCKED", { comparison: compared([]) }), args("--url u --new-only"));
    expect(ok.code).toBe(0);
    expect(ok.text).toMatch(/still BLOCKED/);
    // Polish that is new is listed, and does not fail the build.
    expect(code(verdict("READY", { comparison: compared([issue], 0) }), "--url u --new-only")).toBe(0);
  });

  it("never passes a comparison that did not happen, or a scan that saw too little", () => {
    expect(code(verdict("READY", { comparison: { comparedWith: null, reason: "no scan" } }), "--url u --new-only")).toBe(2);
    expect(code(verdict("READY"), "--url u --new-only")).toBe(2);
    expect(code(verdict("INCONCLUSIVE", { comparison: compared([]) }), "--url u --new-only")).toBe(3);
  });

  it("with --new-only, does not stop for a question that was already open last time", () => {
    const unsure = (codes: string[], nowUnknown: string[]) => ({
      ...verdict("INCONCLUSIVE", { comparison: { ...compared([]), nowUnknown } }),
      gate: { decision: "INCONCLUSIVE", unverified: codes.map((c) => ({ code: c, summary: "", checkKeys: [] })) },
    });
    expect(code(unsure(["BLOCKING_CONTROL_UNESTABLISHED"], []), "--url u --new-only")).toBe(0);
    // It had an answer last time and has none now, or the scan saw too little.
    expect(code(unsure(["BLOCKING_CONTROL_UNESTABLISHED"], ["RLS"]), "--url u --new-only")).toBe(3);
    expect(code(unsure(["BLOCKING_CONTROL_UNESTABLISHED", "COVERAGE_BELOW_FLOOR"], []), "--url u --new-only")).toBe(3);
    // Without --new-only the decision is the answer.
    expect(code(unsure(["BLOCKING_CONTROL_UNESTABLISHED"], []), "--url u")).toBe(3);
  });

  it("compares with the URL itself unless told otherwise", () => {
    expect(args("--url https://a.test --new-only").compareTo).toBe("https://a.test");
    expect(args("--url https://p.test --compare https://a.test").compareTo).toBe("https://a.test");
    expect(args("--url https://a.test").compareTo).toBeUndefined();
  });

  it("never prints a score for something Pulse could not open, or lets --min-score pass it", () => {
    const none = verdict("INCONCLUSIVE", { healthScore: null });
    expect(gate.summaryMarkdown(none, { code: 3, text: "x" }, args("--url u"))).toContain("couldn't open it");
    const d = gate.decide(verdict("READY", { healthScore: null }), args("--url u --min-score 80"));
    expect(d.code).toBe(4);
    expect(d.text).toMatch(/no health score/);
  });

  it("escapes what it prints for GitHub, because a scanned page wrote some of it", () => {
    const evil = { ...issue, problem: "x::error::\n::set-output name=a::b", fix: "100% <img src=x>" };
    const [line] = gate.annotations(verdict("READY", { issues: [evil] }), args("--url u"));
    expect(line).not.toContain("\n");
    expect(line).toContain("file=src/a%2Cb.ts,line=4");
    expect(line).toContain("100%25");
    const summary = gate.summaryMarkdown(verdict("READY", { issues: [evil] }), { code: 0, text: "ok" }, args("--url u"));
    expect(summary).not.toContain("<img");
  });
});

describe("what a gate compares with", () => {
  it("tells a site from a repository", () => {
    expect(targetOf("https://example.com/")).toMatchObject({ inputUrl: "https://example.com/", inputGithubRepo: null });
    expect(targetOf("example.com")).toMatchObject({ inputUrl: "https://example.com" });
    expect(targetOf("example.com/shop")).toMatchObject({ inputUrl: "https://example.com/shop", inputGithubRepo: null });
    expect(targetOf("Git-Dann/docs-by-gitwork")).toMatchObject({ inputUrl: null, inputGithubRepo: "Git-Dann/docs-by-gitwork" });
    expect(targetOf("https://github.com/o/r.git")).toMatchObject({ inputUrl: null, inputGithubRepo: "o/r" });
  });
});
