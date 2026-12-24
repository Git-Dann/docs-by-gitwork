#!/usr/bin/env node
/**
 * Pulse deploy gate. Scans a deployed URL (and, if you like, its repository) and exits non-zero
 * when it should not ship. No dependencies: any CI with Node 18 or newer can fetch and run it.
 *
 *   curl -fsSL "$PULSE_API_URL/pulse-gate.mjs" -o pulse-gate.mjs
 *   node pulse-gate.mjs --url https://preview.example.com --compare https://example.com --new-only
 *
 * It exits on Pulse's RELEASE DECISION, the same one the app shows, not on a score. INCONCLUSIVE is
 * not a pass: it means Pulse did not see enough to judge.
 *
 * Exit codes (any non-zero fails the build; distinct so CI can branch):
 *   0  passed
 *   1  BLOCKED: a confirmed, non-negotiable control is failing
 *   2  the gate itself could not run (bad config, unreachable API, nothing to compare with)
 *   3  INCONCLUSIVE: not enough evidence to decide
 *   4  CONDITIONAL under --strict, a confirmed issue, or --min-score not met
 *   5  --new-only: this change made something worse
 *
 * Env:
 *   PULSE_API_URL   base URL of Foundry (e.g. https://foundry.gitwork.co.uk)
 *   PULSE_API_KEY   a workspace API key (sent as Authorization: Bearer)
 * Args:
 *   --url <url>            the site to scan
 *   --repo <owner/repo>    the code to read, on its default branch. One of the two is required;
 *                          with both, one verdict covers the site and its code
 *   --compare [target]     say what changed since the last scan of this URL or owner/repo in Foundry
 *                          (no value: what is being scanned)
 *   --new-only             judge the change, not the history: fail only for problems that are new
 *                          since that scan. Needs a comparison
 *   --policy <id>          launch-ready (default), saas-production, handover
 *   --strict               also fail on CONDITIONAL
 *   --allow-inconclusive   do not fail on INCONCLUSIVE
 *   --min-score <0-100>    fail if the health score is lower
 *   --no-fail-on-confirmed leave confirmed issues to the decision
 *   --markets <a,b>        jurisdiction codes (e.g. EU,US-CA)
 *   --json                 print the raw verdict
 */
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function readArgs(argv) {
  const value = (name) => { const i = argv.indexOf(`--${name}`); const v = argv[i + 1]; return i === -1 ? undefined : v !== undefined && !v.startsWith("--") ? v : true; };
  const text = (name) => (typeof value(name) === "string" ? value(name) : undefined);
  const has = (name) => argv.includes(`--${name}`);
  const newOnly = has("new-only");
  return {
    url: text("url"),
    repo: text("repo"),
    compareTo: text("compare") ?? (has("compare") || newOnly ? text("url") ?? text("repo") : undefined),
    newOnly,
    policy: text("policy"),
    strict: has("strict"),
    allowInconclusive: has("allow-inconclusive"),
    minScore: Number(text("min-score") ?? 0) || 0,
    failOnConfirmed: !has("no-fail-on-confirmed"),
    markets: text("markets")?.split(",").map((s) => s.trim()).filter(Boolean),
    json: has("json"),
  };
}

/**
 * The exit code and the one sentence that explains it. Every flag but --new-only can only make the
 * gate stricter. --new-only changes the question, from "is this product ready?" to "did this change
 * make it worse?", so it always repeats the product's own decision beside its answer.
 */
export function decide(verdict, o) {
  const gate = verdict.gate;
  if (!gate?.decision) return { code: 2, text: "This Pulse deployment returned no release decision. Upgrade it, or pin an older gate script." };
  // A question that was already open last time says nothing about this change. One that had an
  // answer then and has none now does, and so does a scan that saw too little.
  const openBefore = o.newOnly && verdict.comparison?.comparedWith && (verdict.comparison.nowUnknown ?? [""]).length === 0
    && (gate.unverified ?? []).length > 0 && gate.unverified.every((r) => r.code === "BLOCKING_CONTROL_UNESTABLISHED" || r.code === "EVIDENCE_REQUIRED");
  if (gate.decision === "INCONCLUSIVE" && !o.allowInconclusive && !openBefore) {
    return { code: 3, text: "INCONCLUSIVE: Pulse did not verify enough to say. Fix the coverage, or pass --allow-inconclusive if you accept shipping unverified." };
  }
  if (o.newOnly) {
    const c = verdict.comparison;
    if (!c?.comparedWith) return { code: 2, text: c?.reason ?? "There was nothing to compare with." };
    if (c.newGating > 0) return { code: 5, text: `This change made something worse: ${c.newGating} new ${c.newGating === 1 ? "problem" : "problems"}.` };
    return { code: 0, text: `Nothing new since the last scan.${gate.decision === "BLOCKED" ? " The product is still BLOCKED for release, for problems that were already there." : ` Decision for the product: ${gate.decision}.`}` };
  }
  if (gate.decision === "BLOCKED") return { code: 1, text: "BLOCKED: this cannot ship." };
  const extra = [];
  if (o.strict && gate.decision === "CONDITIONAL") extra.push("CONDITIONAL under --strict");
  if (o.failOnConfirmed && (verdict.confirmedIssues?.length ?? 0) > 0) extra.push(`${verdict.confirmedIssues.length} confirmed ${verdict.confirmedIssues.length === 1 ? "issue" : "issues"}`);
  if (o.minScore > 0 && verdict.healthScore == null) extra.push("there is no health score, because Pulse could not open it");
  else if (o.minScore > 0 && verdict.healthScore < o.minScore) extra.push(`health ${verdict.healthScore} is under ${o.minScore}`);
  if (extra.length > 0) return { code: 4, text: `Failed: ${extra.join("; ")}.` };
  return { code: 0, text: `Passed (${gate.decision}).` };
}

/** A target Pulse could not open has no score, which is not the same as 0. */
const score = (v) => (v.healthScore == null ? "couldn't open it" : `${v.healthScore}/100`);

/** Text from a scanned page can hold anything: keep it on one line, out of the markup around it. */
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const md = (s) => flat(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([\\`*_[\]|])/g, "\\$1");
/** GitHub reads `::error …::` lines as commands, so these characters must be escaped. */
const esc = (s) => flat(s).replace(/%/g, "%25");
const prop = (s) => esc(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** GitHub annotations for problems that point at a file. */
export function annotations(verdict, o) {
  const list = o.newOnly ? verdict.comparison?.newIssues ?? [] : verdict.issues ?? [];
  return list.flatMap((i) => (i.locations ?? []).slice(0, 1).map((l) =>
    `::${i.priority === "Fix first" ? "error" : "warning"} file=${prop(l.path)}${l.line ? `,line=${l.line}` : ""},title=${prop(`Pulse: ${i.problem}`)}::${esc(i.fix ?? i.why ?? i.problem)}`));
}

export function summaryMarkdown(verdict, result, o) {
  const c = verdict.comparison;
  const list = (items) => items.map((i) => `- **${md(i.problem)}** (${md(i.priority)})${i.fix ? `<br>${md(i.fix)}` : ""}`).join("\n");
  const out = [
    `## ${result.code === 0 ? "✅" : "❌"} Pulse: ${md(result.text)}`,
    `| Scanned | Decision | Health | Coverage |\n|---|---|---|---|\n| ${md(verdict.url)} | ${verdict.gate?.decision ?? "none"} | ${score(verdict)} | ${verdict.gate?.metrics?.coverage ?? 0}% |`,
  ];
  if (c?.comparedWith) {
    out.push(`Compared with the scan of ${c.comparedWith.scannedAt.slice(0, 10)}: **${c.newIssues.length} new**, ${c.fixed.length} fixed, ${c.stillOpen} still open${c.notCheckedBefore ? `, ${c.notCheckedBefore} not checked last time` : ""}${c.setAside ? `, ${c.setAside} set aside by the team` : ""}.`);
    if (c.reason) out.push(md(c.reason));
    if (c.newIssues.length) out.push(`### New in this change\n${list(c.newIssues)}`);
    if (c.fixed.length) out.push(`### Fixed\n${c.fixed.map((t) => `- ${md(t)}`).join("\n")}`);
  } else if (c?.reason) out.push(md(c.reason));
  const open = (verdict.issues ?? []).filter((i) => i.priority !== "Nice to have").slice(0, 10);
  if (!o.newOnly && open.length) out.push(`### What to fix\n${list(open)}`);
  return `${out.join("\n\n")}\n`;
}

function printVerdict(v) {
  const gate = v.gate;
  const verdictScore = v.healthScore == null ? score(v) : `${gate?.metrics?.health}/100`;
  console.log(`\nPulse: ${flat(v.url)}`);
  if (gate?.decision) {
    console.log(`  Decision: ${gate.decision}   (policy ${gate.policy.id}@${gate.policy.version})`);
    console.log(`  Health ${verdictScore}, coverage ${gate.metrics.coverage}%`);
  }
  console.log(`  ${flat(v.summary)}`);
  const section = (title, lines) => { if (lines?.length) { console.log(`  ${title}:`); for (const l of lines) console.log(`    • ${flat(l)}`); } };
  section("Blocking", gate?.blocking?.map((r) => `[${r.code}] ${r.summary}`));
  section("Not established", gate?.unverified?.map((r) => `[${r.code}] ${r.summary}`));
  section("Conditions", gate?.conditional?.map((r) => `[${r.code}] ${r.summary}`));
  const c = v.comparison;
  if (c?.comparedWith) {
    console.log(`  Since the scan of ${c.comparedWith.scannedAt.slice(0, 10)}: ${c.newIssues.length} new, ${c.fixed.length} fixed, ${c.stillOpen} still open`);
    section("New", c.newIssues.map((i) => `${i.problem} (${i.priority})${i.locations?.[0] ? ` ${i.locations[0].path}${i.locations[0].line ? `:${i.locations[0].line}` : ""}` : ""}`));
    section("Fixed", c.fixed);
  }
  if (c?.reason) console.log(`  ${flat(c.reason)}`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const o = readArgs(argv);
  const apiUrl = (env.PULSE_API_URL || "").replace(/\/$/, "");
  const stop = (text) => { console.error(`✗ ${text}`); return 2; };
  if (!apiUrl || !env.PULSE_API_KEY) return stop("Set PULSE_API_URL and PULSE_API_KEY.");
  if (!o.url && !o.repo) return stop("Say what to scan: --url <url>, --repo <owner/repo>, or both.");
  let verdict;
  try {
    const res = await fetch(`${apiUrl}/api/agents/pulse-scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.PULSE_API_KEY}` },
      body: JSON.stringify({ url: o.url, githubRepo: o.repo, targetMarkets: o.markets, gatePolicyId: o.policy, compareTo: o.compareTo }),
    });
    const body = await res.text();
    if (!res.ok) return stop(`Pulse answered ${res.status}: ${body.trim().slice(0, 500)}`);
    const answer = JSON.parse(body);
    // A comparing scan has already sent its 200 by the time anything can go wrong.
    if (!answer.verdict) return stop(answer.error ?? "Pulse returned no verdict.");
    verdict = answer.verdict;
  } catch (e) {
    return stop(`Pulse could not be reached: ${e.message}`);
  }
  const result = decide(verdict, o);
  if (o.json) console.log(JSON.stringify(verdict, null, 2));
  else {
    printVerdict(verdict);
    if (env.GITHUB_ACTIONS === "true") for (const a of annotations(verdict, o)) console.log(a);
    (result.code === 0 ? console.log : console.error)(`\n${result.code === 0 ? "✓" : "✗"} ${result.text}\n`);
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryMarkdown(verdict, result, o));
  return result.code;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
