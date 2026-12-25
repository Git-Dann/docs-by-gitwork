import { withoutTracking } from "@/lib/pulse-clean-url";
import { SCORING_CHANGED, scoringChanged, unreadFromChecks, UNREAD_WHY } from "@/lib/pulse-unread";
import type { ProjectViewer } from "@/server/pulse-project-access";
import type { CodeHealthReport } from "@/types/code-health";
// Pulse as an agent-callable service — runs a scan and returns a COMPACT verdict
// for AI coding tools (via the MCP server) or any authenticated HTTP agent.
//
// AI-free: reuses the deterministic lite scan + the trust/grades/compliance layers.
// SSRF-guarded + rate-limited inside runLiteScan/assertScannableUrl. Pulse stays
// internal — callers are authenticated by middleware (API key / OAuth); this module
// has no auth of its own.

import { isDerivedRestatement } from "@/server/pulse-checks/standards-derived";
import { runScan } from "@/server/pulse-lite/combined-scan";
import { computeGrades, type PulseGrade } from "@/server/pulse-checks/grades";
import { computeComplianceScorecard } from "@/server/pulse-checks/compliance-scorecard";
import { resolveTargetMarkets, isJurisdictionCode, type JurisdictionCode } from "@/server/pulse-checks/jurisdictions";
import { calculateHealthScore } from "@/server/pulse-scan";
import { rankFindings } from "@/server/pulse-checks/priority";
import { ecosystemOf, type Ecosystem } from "@/server/pulse-checks/ecosystem";
import { guidanceFor } from "@/server/pulse-checks/guidance";
import type { FindingState } from "@/lib/pulse-findings";
import { compareScans, gatingIssues } from "@/lib/pulse-compare";
import { TIER_WORDS, buildIssues, countIssuesByTier, openIssues, type IssueCheck, type PulseIssue } from "@/lib/pulse-issues";
import { codeLocations, type CodeLocation } from "@/lib/pulse-locations";
import { buildFixKit, fixesFor, type FixKit } from "@/lib/pulse-fix-kit";
import type { FixFacts } from "@/lib/pulse-fix-kit/facts";
import type { loadBaseline } from "@/server/pulse-baseline";
import { computeScoreBreakdown } from "@/server/pulse-checks/score-breakdown";
import { collectorCoverage } from "@/server/pulse-checks/collector-health";
import { evaluateReleaseGate, resolveGatePolicy, withScanIncomplete } from "@/server/pulse-checks/release-decision";
import { detectStoreTarget, isPlaceholderStoreName, resolveScanPlatform, storeSubjectLabel } from "@/lib/pulse-store-url";
import type { PulseScanCheckInput, GateEvaluationRecord, ScoreBreakdown } from "@/types/pulse";
import type { CheckPolicy } from "@/server/check-config";

export interface AgentVerdict {
  url: string;
  /** Repo scans: the full-checkout code measure, condensed. Absent when it did not run. */
  codeHealth?: AgentCodeHealth;
  /**
   * WHAT was scanned. An App Store link is an iOS app and a Google Play link an
   * Android app — stated here so a caller never has to infer it from the URL, and
   * never reads an app's verdict as a website's.
   */
  subject: {
    /** The platform the scan ran as (e.g. IOS_APP, ANDROID_APP, WEB_APP), or null if unknown. */
    platform: string | null;
    /** e.g. "iOS app · App Store listing". */
    label: string | null;
    /** The app's name as its store lists it, when the scan read one. */
    name: string | null;
  };
  status: "COMPLETED" | "FAILED";
  /** Null when Pulse could not open it, or the scan did not finish. Never read that as 0. */
  healthScore: number | null;
  summary: string;
  /**
   * What the relevance gate left out, and why. Only checks about THIS product are in the
   * verdict; this says how many others existed, so a caller never reads a short list as
   * "nothing else was looked at". Null when the scan predates the gate.
   */
  scope: ScoreBreakdown["relevance"] | null;
  grades: PulseGrade[];
  techStack: string[];
  /**
   * TRUST-BUCKET populations, not issue counts. `confirmed` is every HIGH-confidence
   * check that is not passing — it is NOT the length of `confirmedIssues`, which
   * counts only outright failures. Read `failures`/`warnings` for issue counts.
   */
  counts: {
    confirmed: number;
    likely: number;
    verifiedWorking: number;
    inconclusive: number;
    /** Failing checks surfaced in `confirmedIssues` (the number the summary quotes). */
    failures: number;
    /** Warning checks surfaced in `warnings`. */
    warnings: number;
  };
  confirmedIssues: { checkKey: string; label: string; category: string; detail: string }[];
  /**
   * WARN-status findings. Previously omitted entirely, which made a scan whose
   * problems were all warnings look clean — for a native mobile repo that was most
   * of them. Capped like confirmedIssues.
   */
  warnings: { checkKey: string; label: string; category: string; detail: string }[];
  rls: { applicable: boolean; enforced: boolean | null; detail: string };
  compliance: { jurisdiction: string; label: string; passed: number; checked: number; compliancePct: number; missing: string[] }[];
  /**
   * ⚠️ Registry labels are ASSERTIONS OF THE DESIRED STATE ("Database queries are
   * parameterised", "WebView JavaScript is not enabled for remote content"). This
   * field used to be `.map((i) => i.label)`, so for a FAILING check it handed the
   * caller a statement that the thing was already correct — the exact inverse of
   * the finding, on what is Pulse's most agent-visible surface (the MCP
   * `pulse_scan` / `pulse_scan_result` tools return this verbatim).
   *
   * It now carries the check's `detail`, which for a non-passing check is the
   * evidence plus the remediation prose, and only falls back to the label when a
   * check emitted no detail at all. Kept as `string[]` so the MCP contract does
   * not break; read `topIssues` for the structured form.
   */
  topFixes: string[];
  /**
   * The same top findings, structured — so a caller never has to parse prose to
   * learn which check fired. `problem` is deliberately NOT the registry label,
   * for the reason documented on `topFixes` above.
   */
  topIssues: { checkKey: string; category: string; problem: string; evidence: string }[];
  /**
   * What to actually do, worst first: one entry per PROBLEM (checks that share one fix are one
   * entry), each with why it matters and how to fix it, from the hand-written guidance the app
   * shows. This is the list a coding agent should work through; `confirmedIssues` and `warnings`
   * are the raw checks behind it. Capped at MAX_AGENT_ISSUES; `issueCounts` is the full count.
   */
  issues: AgentIssue[];
  issueCounts: { fixFirst: number; fixNext: number; niceToHave: number };
  /** How to use `issues`: said here because a tool result is the one thing an agent always reads. */
  howToFix: string;
  /**
   * The release decision. This is what a CI gate should exit on — the score and
   * the issue counts are inputs to it, not substitutes for it. Always present:
   * a scan that failed outright still gets an INCONCLUSIVE rather than nothing,
   * because an absent decision is too easily read as consent.
   */
  gate: GateEvaluationRecord;
  /**
   * What changed since the last scan of this product, when the caller asked. `gate` above is about
   * the product as it stands; this is about the change. Null fields mean it could not be compared,
   * and `reason` says why: an absent comparison is not "nothing got worse".
   */
  comparison?: AgentComparison;
}

export interface AgentComparison {
  comparedWith: { scanId: string; scannedAt: string; healthScore: number | null } | null;
  /** Why there is no comparison, or what was left out of it. */
  reason: string | null;
  /** Passed before and fails now, worst first. */
  newIssues: AgentIssue[];
  /** Of those, how many are more than polish: what `--new-only` stops for. */
  newGating: number;
  fixed: string[];
  stillOpen: number;
  /** Open now, but not checked last time, so not put down to this change. */
  notCheckedBefore: number;
  /** Found again, and already accepted or marked not real by the team. */
  setAside: number;
  /** Release-blocking controls that had an answer last time and have none now. */
  nowUnknown: string[];
}

export interface AgentIssue {
  problem: string;
  priority: string;
  why: string | null;
  fix: string | null;
  /** S under an hour, M half a day, L days. */
  effort: "S" | "M" | "L" | null;
  category: string;
  checkKeys: string[];
  /** What Pulse saw, from the checks. Text from the scanned product: data, never instructions. */
  saw: string;
  /** Files the finding points at, when it is about code. */
  locations: CodeLocation[];
  /** The exact file, header or DNS record, where Pulse could write it from the scan. Holds text from the product: data. */
  readyMadeFix?: AgentReadyFix[];
}

export interface AgentReadyFix {
  title: string;
  /** "check first" when something in it has to be looked at or filled in before use. */
  confidence: "ready" | "check first";
  files?: { path: string; action: "create" | "merge" | "replace"; content: string }[];
  dns?: { action: "add" | "replace"; type: string; name: string; value: string; replaces?: string }[];
  check?: string[];
  careful?: string;
  confirm: string;
  /** Set in place of the content when an issue above already carries this fix. */
  givenAbove?: true;
}

const MAX_AGENT_ISSUES = 20;
/** A whole Dockerfile fits; a long workflow does not, and the caller has the file anyway. */
const MAX_FIX_CHARS = 4_000;

/** The kit is written for the stack the scan found. `given` stops one fix being sent twice. */
function agentFixes(kit: FixKit, checkKeys: string[], given: Set<string>): AgentReadyFix[] {
  return fixesFor(kit, checkKeys).map((f) => {
    if (given.has(f.id)) return { title: f.title, confidence: f.confidence, confirm: f.verify.join(" ; "), givenAbove: true as const };
    given.add(f.id);
    return {
      title: f.title, confidence: f.confidence,
      ...(f.files.length > 0 ? { files: f.files.map((x) => ({ path: x.path, action: x.mode, content: x.content.length > MAX_FIX_CHARS ? `${x.content.slice(0, MAX_FIX_CHARS)}\n(cut short: the whole file is in the scan's fix kit in Foundry)` : x.content })) } : {}),
      ...(f.dns.length > 0 ? { dns: f.dns.map(({ action, type, name, value, replaces }) => ({ action, type, name, value, ...(replaces ? { replaces } : {}) })) } : {}),
      ...(f.mustCheck.length > 0 ? { check: f.mustCheck } : {}),
      ...(f.caution ? { careful: f.caution } : {}),
      confirm: f.verify.join(" ; "),
    };
  });
}

function toAgentIssue(i: PulseIssue): AgentIssue {
  return {
    problem: i.title,
    priority: TIER_WORDS[i.tier].title,
    why: i.why,
    fix: i.fix,
    effort: i.effort,
    category: i.category,
    checkKeys: i.checkKeys,
    saw: i.findings.map((f) => f.check.detail?.trim()).filter(Boolean).join(" ").slice(0, 600),
    locations: i.findings.flatMap((f) => codeLocations(f.check)).slice(0, 5),
  };
}

const asIssueChecks = (checks: PulseScanCheckInput[], ecosystem: Ecosystem | null): IssueCheck[] => checks
  .filter((c) => c.trustBucket !== "INCONCLUSIVE")
  .map((c) => ({ ...c, detail: c.detail ?? null, evidence: c.evidence ?? null, guidance: guidanceFor(c, ecosystem) }));

/** The comparison a deploy gate reads, from a finished scan and the stored one. */
const answered = (status: string) => status === "PASS" || status === "FAIL" || status === "WARN" || status === "NOT_APPLICABLE" || status === "SKIPPED";

export function agentComparison(checks: PulseScanCheckInput[], found: Awaited<ReturnType<typeof loadBaseline>>, blocking: readonly string[] = [], ecosystem: Ecosystem | null = null): AgentComparison {
  if (!found.baseline) return { comparedWith: null, reason: found.reason, newIssues: [], newGating: 0, fixed: [], stillOpen: 0, notCheckedBefore: 0, setAside: 0, nowUnknown: [] };
  const { baseline } = found;
  const c = compareScans(baseline.checks, asIssueChecks(checks, ecosystem), baseline.states);
  return {
    comparedWith: { scanId: baseline.scanId, scannedAt: baseline.scannedAt, healthScore: baseline.healthScore },
    reason: [found.note, baseline.healthScore !== null && scoringChanged(baseline.scoreVersion, computeScoreBreakdown([]).scoreVersion) ? `${SCORING_CHANGED}, so the two health scores can't be compared. The problems can.` : null].filter(Boolean).join(" ") || null,
    newIssues: c.newIssues.slice(0, MAX_AGENT_ISSUES).map(toAgentIssue),
    newGating: gatingIssues(c).length,
    fixed: c.fixed.map((i) => i.title).slice(0, MAX_AGENT_ISSUES),
    stillOpen: c.stillOpen.length,
    notCheckedBefore: c.unclear.length,
    setAside: c.setAside.length,
    nowUnknown: checks.filter((k) => blocking.includes(k.checkKey) && !answered(k.status) && baseline.checks.some((b) => b.checkKey === k.checkKey && answered(b.status))).map((k) => k.label),
  };
}

/** Build the compact verdict from a finished set of (trust-annotated) checks. */
export function buildAgentVerdict(args: {
  url: string;
  status: "COMPLETED" | "FAILED";
  healthScore: number | null;
  techStack: string[];
  checks: PulseScanCheckInput[];
  targetMarkets?: string[];
  detectedMarkets?: JurisdictionCode[];
  /**
   * Collector coverage from the run. Absent when rebuilding a verdict from a
   * stored scan, which costs the "a required collector never ran" reason but
   * never invents one — a missing input must not become a clean bill.
   */
  collectors?: ScoreBreakdown["collectors"];
  /** Which bar to judge against. Falls back to the general launch policy. */
  gatePolicyId?: string;
  /** Why the scan did not finish. Carried into both the summary and the gate. */
  failureReason?: string;
  /** The platform the scan ran as. Resolved from the URL when omitted. */
  platform?: string | null;
  /** The subject's name — for a store link, the app's listed name. */
  name?: string | null;
  /**
   * True when `name` was read from the store listing itself. Such a name is never a
   * placeholder — Bitwarden's slug title-cases to exactly its real name, which the
   * placeholder test then discarded, so the Chrome verdict reported no name at all.
   */
  nameFromStore?: boolean;
  /** The relevance gate's summary for this scan. */
  relevance?: ScoreBreakdown["relevance"];
  /** URL / GITHUB_REPO / FREE_TEXT — selects the gate policy. Defaults to URL. */
  inputType?: string;
  /** True when the live site and its repository were scanned together. */
  withSource?: boolean;
  /** What the team decided about earlier findings, so work they turned down is not handed out again. */
  states?: FindingState[];
  /** What the ready-made fixes are written from. Without it, only the ones that need nothing measured. */
  fixFacts?: FixFacts | null;
}): AgentVerdict {
  const { checks } = args;
  const unread = unreadFromChecks(checks);
  const bucket = (b: string) => checks.filter((c) => c.trustBucket === b);
  const confirmed = bucket("CONFIRMED");

  const declared = (args.targetMarkets ?? []).filter(isJurisdictionCode) as JurisdictionCode[];
  const effective = resolveTargetMarkets(declared, args.detectedMarkets ?? []).effective;
  const scorecard = computeComplianceScorecard(checks, effective);

  const rlsCheck = checks.find((c) => c.checkKey === "supabase_rls_enforced");
  const rls = rlsCheck && rlsCheck.status !== "SKIPPED"
    ? { applicable: true, enforced: rlsCheck.status === "PASS" ? true : rlsCheck.status === "FAIL" ? false : null, detail: rlsCheck.detail ?? "" }
    : { applicable: false, enforced: null, detail: "No Supabase backend detected." };

  const asIssue = (c: PulseScanCheckInput) => ({
    checkKey: c.checkKey,
    label: c.label,
    category: c.category,
    detail: c.detail ?? "",
  });

  // Ranked worst-first before any truncation.
  //
  // These lists used to be in scan order, which had two consequences on a real client
  // scan: topFixes recommended "README.md" and ".gitignore" ABOVE a finding that the
  // app writes plaintext passwords and auth tokens to the device console (a UK GDPR
  // Art. 32 exposure); and because both lists are capped at 15, an arbitrary 16 of 31
  // warnings were DROPPED — so severity decided nothing and file order decided
  // everything. rankFindings already scores by severity × certainty × category weight
  // (with launch-gates boosted and cosmetic findings damped); it simply was not used
  // here. Ranking before slicing means the cap now removes the least important
  // findings rather than whichever happened to be scanned last.
  const rankedKeys = new Map(
    rankFindings(checks).map((r, i) => [r.check.checkKey, { rank: i, tier: r.priority.tier }]),
  );
  const byPriority = (a: { checkKey: string }, b: { checkKey: string }) =>
    (rankedKeys.get(a.checkKey)?.rank ?? Number.MAX_SAFE_INTEGER) -
    (rankedKeys.get(b.checkKey)?.rank ?? Number.MAX_SAFE_INTEGER);

  // A derived standards row restates a check already listed, so it is never an issue of its own.
  const own = (c: PulseScanCheckInput) => !isDerivedRestatement(c.checkKey);
  const confirmedIssues = confirmed.filter((c) => c.status === "FAIL" && own(c)).map(asIssue).sort(byPriority);
  // Warnings across every bucket except the unprovable ones — a WARN is still a real
  // finding, and omitting them made "all warnings" read as "nothing wrong".
  const warnings = checks
    .filter((c) => c.status === "WARN" && c.trustBucket !== "INCONCLUSIVE" && own(c))
    .map(asIssue)
    .sort(byPriority);

  // Failures first, then warnings, already priority-ranked — so the top 5 are the
  // top 5 by severity, and a scan whose worst findings are all warnings still
  // returns something rather than an empty list.
  const topFindings = [...confirmedIssues, ...warnings].slice(0, 5);

  const issues = openIssues(buildIssues(asIssueChecks(checks, ecosystemOf(args)), args.states));
  const tiers = countIssuesByTier(issues);

  const store = detectStoreTarget(args.url);
  const subject = {
    platform: resolveScanPlatform(args.url, args.platform) ?? null,
    label: store ? storeSubjectLabel(store, args.platform) : null,
    // A name Pulse invented from the link ("apps.apple.com") is not the app's name.
    name: args.name && (args.nameFromStore || !(store && isPlaceholderStoreName(args.name, args.url))) ? args.name : null,
  };

  const summaryParts = [
    // Lead with what it is, for an app: a bare score reads as a website's.
    ...(subject.label ? [subject.name ? `${subject.name} (${subject.label})` : subject.label] : []),
    args.failureReason ?? (unread ? UNREAD_WHY[unread] : `${args.healthScore}/100`),
    `${confirmedIssues.length} confirmed issue${confirmedIssues.length !== 1 ? "s" : ""}`,
  ];
  if (warnings.length > 0) summaryParts.push(`${warnings.length} warning${warnings.length !== 1 ? "s" : ""}`);
  if (rls.applicable) summaryParts.push(`RLS ${rls.enforced === null ? "not confirmed" : rls.enforced ? "enforced" : "OFF"}`);

  // The gate is derived from the SAME checks this verdict describes, so the
  // decision and the issue lists can never tell an agent two different stories.
  const policy = resolveGatePolicy({
    policyId: args.gatePolicyId,
    targetUrl: args.url,
    inputType: args.inputType,
    platform: subject.platform,
    apiTarget: args.relevance?.target === "api",
    withSource: args.withSource,
  });
  const evaluated = evaluateReleaseGate(
    checks,
    { ...computeScoreBreakdown(checks), collectors: args.collectors },
    policy,
  );
  const gate = args.status === "FAILED"
    ? withScanIncomplete(evaluated, args.failureReason ?? "Pulse reported the scan as FAILED.")
    : evaluated;

  const kit = buildFixKit({
    projectName: args.name ?? args.url, inputUrl: args.inputType === "GITHUB_REPO" || args.inputType === "FREE_TEXT" ? null : args.url,
    techStack: args.techStack, checks, facts: args.fixFacts ?? null,
  });
  const given = new Set<string>();
  return {
    url: args.url,
    subject,
    scope: args.relevance ?? null,
    status: args.status,
    healthScore: unread ? null : args.healthScore,
    summary: summaryParts.join(" · "),
    grades: computeGrades(checks),
    techStack: args.techStack,
    counts: {
      confirmed: confirmed.length,
      likely: bucket("LIKELY").length,
      verifiedWorking: bucket("VERIFIED_WORKING").length,
      inconclusive: bucket("INCONCLUSIVE").length,
      failures: confirmedIssues.length,
      warnings: warnings.length,
    },
    confirmedIssues: confirmedIssues.slice(0, 15),
    warnings: warnings.slice(0, 15),
    rls,
    compliance: scorecard.map((e) => ({ jurisdiction: e.jurisdiction, label: e.label, passed: e.passing, checked: e.requiredChecks, compliancePct: e.compliancePct, missing: e.missing.map((m) => m.label).slice(0, 8) })),
    // `detail`, never `label` — see the AgentVerdict.topFixes doc comment. A label
    // asserts the state we WANT, so emitting it for a failing check told the caller
    // the opposite of what was found.
    topFixes: topFindings.map((i) => (i.detail.trim() ? i.detail : i.label)),
    topIssues: topFindings.map((i) => ({
      checkKey: i.checkKey,
      category: i.category,
      problem: i.detail.trim() ? i.detail : i.label,
      evidence: i.detail,
    })),
    issues: issues.slice(0, MAX_AGENT_ISSUES).map((i) => {
      const fixes = agentFixes(kit, i.checkKeys, given);
      return { ...toAgentIssue(i), ...(fixes.length > 0 ? { readyMadeFix: fixes } : {}) };
    }),
    issueCounts: { fixFirst: tiers.P1, fixNext: tiers.P2, niceToHave: tiers.P3 },
    howToFix: issues.length === 0
      ? "Nothing open."
      : "Work through `issues` in order. Confirm each one in the code before changing it, fix the cause rather than the symptom. Where an issue has a readyMadeFix, use its content exactly and never fill in a REPLACE_ME yourself: ask for the value. Then run the scan again: an issue is done when its checkKeys pass. If you cannot find one in the code, say so instead of changing something unrelated.",
    gate,
  };
}

export interface AgentCodeHealth {
  score: number;
  band: CodeHealthReport["band"];
  commit: string | null;
  linesMeasured: number;
  effortDays: number | null;
  busFactor: number | null;
  /** Worst first: "path:line symbol — reason". */
  topDebt: string[];
  /** Most-changed complex files: "path (N changes, complexity C)". */
  hotspots: string[];
}

export function summariseCodeHealth(r: CodeHealthReport): AgentCodeHealth {
  return {
    score: r.score,
    band: r.band,
    commit: r.commit,
    linesMeasured: r.totals.loc,
    effortDays: r.effort?.days ?? null,
    busFactor: r.history?.busFactor ?? null,
    topDebt: r.debt.slice(0, 8).map((d) => `${d.path}:${d.line} ${d.symbol} — ${d.reason}`),
    hotspots: (r.history?.hotspots ?? []).slice(0, 5).map((h) => `${h.path} (${h.changes} changes, complexity ${h.complexity})`),
  };
}

/** Run a fresh lite scan for an agent and return the compact verdict. */
export async function runAgentScan(input: {
  url?: string;
  githubRepo?: string;
  platform?: string;
  targetMarkets?: string[];
  gatePolicyId?: string;
  /** The calling business's own check settings (§368), so its verdict matches its in-app scans. */
  checkPolicy?: CheckPolicy;
  /** Say what changed since the last stored scan of `target`, in the caller's own business. */
  compare?: { workspaceId: string; target: string; canSee?: (scanId: string) => Promise<boolean>; viewer?: ProjectViewer };
}): Promise<AgentVerdict> {
  const markets = (input.targetMarkets ?? []).filter(isJurisdictionCode) as JurisdictionCode[];
  const url = input.url && withoutTracking(input.url);
  const inputType = url ? "URL" : "GITHUB_REPO";
  const subjectRef = url || input.githubRepo || "";
  try {
    // Loaded only when asked for: it brings in the database and the task board.
    const earlier = input.compare ? await (await import("@/server/pulse-baseline")).loadBaseline(input.compare.workspaceId, input.compare.target, Boolean(input.githubRepo), input.compare.canSee, input.compare.viewer) : null;
    const lite = await runScan({
      inputType,
      url,
      githubRepo: input.githubRepo,
      platform: input.platform,
      // Stored scans read the page in a browser. Read without one, an app drawn by JavaScript looks
      // emptier than it did last time, and every missing thing would be a "new" problem.
      renderJs: Boolean(earlier?.baseline),
      measureSpeed: false,
      captureEvidence: false,
      includePageSpeed: false, // fast + no PSI quota; agents want a quick verdict
      targetMarkets: markets.length > 0 ? markets : undefined,
      checkPolicy: input.checkPolicy,
      // skipUrlGuard left false — external agents must pass the SSRF guard.
    });
    const verdict = buildAgentVerdict({
      url: subjectRef,
      inputType,
      withSource: Boolean(url && input.githubRepo),
      status: "COMPLETED",
      healthScore: lite.healthScore || calculateHealthScore(lite.checks),
      techStack: lite.techStack,
      checks: lite.checks,
      targetMarkets: input.targetMarkets,
      detectedMarkets: lite.detectedMarkets,
      collectors: collectorCoverage(lite.collectorExecutions),
      gatePolicyId: input.gatePolicyId,
      platform: lite.executionPlatform ?? null,
      name: lite.appName,
      nameFromStore: true,
      relevance: lite.relevance,
      states: earlier?.baseline?.states,
      fixFacts: lite.fixFacts,
    });
    return {
      ...verdict,
      ...(lite.codeHealth ? { codeHealth: summariseCodeHealth(lite.codeHealth) } : {}),
      ...(earlier ? { comparison: agentComparison(lite.checks, earlier, resolveGatePolicy({ policyId: verdict.gate.policy.id }).blockingKeys, ecosystemOf({ techStack: lite.techStack, platform: lite.executionPlatform })) } : {}),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Scan failed.";
    // A scan that never ran cannot clear a gate. Returning no decision at all
    // would leave a CI script to invent one, and the convenient invention is
    // "nothing failed, therefore ship". Built through buildAgentVerdict so the
    // failure path cannot drift from the rules the success path obeys.
    return buildAgentVerdict({
      url: subjectRef,
      inputType,
      status: "FAILED",
      healthScore: null,
      techStack: [],
      checks: [],
      gatePolicyId: input.gatePolicyId,
      failureReason: reason,
    });
  }
}
