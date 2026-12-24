import { describe, expect, it } from "vitest";
import { httpRedirectStatus } from "@/server/pulse-scan";
import type { PulseCheckStatus, PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES, type CheckCategory } from "../categories";
import { annotateTrust, defaultSeverity } from "../confidence";
import { computePillarBreakdown } from "../pillars";
import { computePriority, rankFindings } from "../priority";
import { evaluateReleaseGate } from "../release-decision";
import { CEILING, computeScoreBreakdown } from "../score-breakdown";

const check = (checkKey: string, status: PulseCheckStatus, category: CheckCategory = CATEGORIES.SECURITY): PulseScanCheckInput =>
  annotateTrust({ category, checkKey, label: checkKey, status, confidence: "HIGH" });

/** A working site: plenty passes everywhere, which is what used to hide the problems. */
const passes = [CATEGORIES.SECURITY, CATEGORIES.INFRASTRUCTURE, CATEGORIES.LEGAL, CATEGORIES.SEO, CATEGORIES.PERFORMANCE, CATEGORIES.SECRETS_KEYS]
  .flatMap((category) => Array.from({ length: 30 }, (_, i) => check(`ok_${category}_${i}`, "PASS", category)));
const score = (...open: PulseScanCheckInput[]) => computeScoreBreakdown([...passes, ...open]).finalScore;

describe("the score is held down by what is open", () => {
  it("is not green when a site misses the basics, however much else passes", () => {
    const basics = [
      check("http_redirect", "FAIL", CATEGORIES.INFRASTRUCTURE), check("csp_header", "WARN"),
      check("hsts_header", "WARN"), check("dmarc_record", "WARN"),
    ];
    const b = computeScoreBreakdown([...passes, ...basics]);
    expect(b.rawScore).toBeGreaterThan(90);
    expect(b.finalScore).toBeLessThanOrEqual(CEILING.withFixFirst);
    expect(b.openIssues).toEqual({ fixFirst: 1, fixNext: 3 });
    expect(b.capsApplied[0]!.reason).toBe("1 to fix first and 3 to fix next");
  });

  it("is red with a live key in the code", () => {
    expect(score(check("repo_secret_keys", "FAIL", CATEGORIES.SECRETS_KEYS))).toBeLessThanOrEqual(CEILING.withCritical);
  });

  it("goes up when a problem is fixed, and leaves a clean product alone", () => {
    const one = score(check("csp_header", "WARN"));
    expect(score(check("csp_header", "WARN"), check("dmarc_record", "WARN"))).toBeLessThan(one);
    expect(one).toBeLessThan(score());
    expect(score()).toBe(100);
  });

  it("never holds a score down for a nice to have", () => {
    const b = computeScoreBreakdown([...passes, check("security_txt", "WARN"), check("caa_dns_record", "WARN"), check("permissions_policy", "WARN")]);
    expect(b.capsApplied).toEqual([]);
  });

  it("counts one problem once, however many checks see it", () => {
    const b = computeScoreBreakdown([...passes, check("csp_header", "WARN"), check("csp_unsafe_inline", "WARN"), check("tls_no_redirect_loop", "PASS")]);
    expect(b.openIssues!.fixNext).toBeLessThanOrEqual(2);
    const twins = computeScoreBreakdown([...passes, check("error_monitoring", "FAIL", CATEGORIES.OBSERVABILITY), check("svc_error_tracking", "FAIL", CATEGORIES.OBSERVABILITY)]);
    expect(twins.openIssues!.fixFirst + twins.openIssues!.fixNext).toBe(1);
  });

  it("does not hold a score down for something Pulse only suspects", () => {
    const unsure = annotateTrust({ category: CATEGORIES.SECURITY, checkKey: "csp_header", label: "x", status: "WARN", confidence: "LOW" });
    expect(computeScoreBreakdown([...passes, unsure]).capsApplied).toEqual([]);
  });

  it("keeps an older scan's areas on the average its own headline used", () => {
    const checks = [...passes, check("http_redirect", "FAIL", CATEGORIES.INFRASTRUCTURE)];
    const area = (version?: string) => computePillarBreakdown(checks, version).pillars.find((p) => p.key === "reliability")!.score!;
    expect(area("pulse-score-v3")).toBeGreaterThan(90);
    expect(area()).toBeLessThanOrEqual(CEILING.withFixFirst);
  });
});

describe("how much a check matters does not depend on its answer", () => {
  it("weighs a pass and a warning of the same control the same", () => {
    for (const key of ["http_redirect", "security_txt", "csp_header"]) {
      expect(check(key, "PASS").severity).toBe(check(key, "WARN").severity);
    }
  });
  it("ranks a missing redirect above a missing CAA record", () => {
    expect(defaultSeverity({ checkKey: "caa_dns_record", category: CATEGORIES.SECURITY })).toBe("LOW");
    expect(defaultSeverity({ checkKey: "http_redirect", category: CATEGORIES.INFRASTRUCTURE })).toBe("MEDIUM");
  });
});

describe("a leaked key leads the list", () => {
  it("comes above a missing policy page and a missing header", () => {
    const ranked = rankFindings([
      check("csp_header", "WARN"),
      annotateTrust({ category: CATEGORIES.LEGAL, checkKey: "terms_of_service", label: "x", status: "FAIL" }),
      check("repo_secret_keys", "FAIL", CATEGORIES.SECRETS_KEYS),
    ]);
    expect(ranked.map((r) => r.check.checkKey)).toEqual(["repo_secret_keys", "terms_of_service", "csp_header"]);
  });

  it("puts every way of leaking a key in Fix first", () => {
    for (const key of ["repo_secret_keys", "secrets_in_git_history", "android_signing_credentials_committed", "repo_env_committed"]) {
      expect(computePriority(check(key, "FAIL", CATEGORIES.SECRETS_KEYS)).tier, key).toBe("P1");
    }
  });

  it("puts a confirmed sign-in, access or payment failure there too, but not a warning", () => {
    for (const category of [CATEGORIES.AUTHENTICATION, CATEGORIES.ROLES, CATEGORIES.PAYMENTS]) {
      expect(computePriority(check("some_control", "FAIL", category)).tier).toBe("P1");
      expect(computePriority(check("some_control", "WARN", category)).tier).toBe("P3");
    }
  });

  it("does not block a release on a key in history, which may already be replaced", () => {
    const checks = [...passes, check("secrets_in_git_history", "FAIL", CATEGORIES.SECRETS_KEYS)];
    expect(evaluateReleaseGate(checks, computeScoreBreakdown(checks)).decision).toBe("CONDITIONAL");
  });
});

describe("the release verdict sees warnings that matter", () => {
  it("is not READY with the basics missing, and is with only nice to haves", () => {
    const decide = (...open: PulseScanCheckInput[]) => {
      const checks = [...passes, ...open];
      return evaluateReleaseGate(checks, computeScoreBreakdown(checks)).decision;
    };
    expect(decide(check("csp_header", "WARN"), check("dmarc_record", "WARN"))).toBe("CONDITIONAL");
    expect(decide(check("security_txt", "WARN"))).toBe("READY");
  });
});

describe("a site served without encryption", () => {
  it("fails when a page answers on http, and only warns when nothing does", () => {
    expect(httpRedirectStatus(true, 301)).toBe("PASS");
    expect(httpRedirectStatus(false, 200)).toBe("FAIL");
    expect(httpRedirectStatus(false, 302)).toBe("FAIL");
    expect(httpRedirectStatus(false, 404)).toBe("WARN");
  });
});
