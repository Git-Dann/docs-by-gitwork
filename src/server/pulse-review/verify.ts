/**
 * The second read: each candidate goes back with the code around it, to someone told to refute it.
 * Building the calls and applying the answers are PURE; run.ts makes the calls.
 *
 * Only what this step confirms is shown. A verdict that is missing, or a call that failed, counts
 * as "not checked": it is never shown as a finding and never quietly dropped either.
 */

import type { PulseReviewFinding, PulseReviewRuledOut } from "@/types/pulse";
import { GATE_PATH, helperScore, SIGNALS } from "./rank";
import { definitionPattern, estimateTokens, excerptRanges, importedNames, renderFile } from "./render";
import { lowerSeverity, type Candidate, type Verdict } from "./parse";
import { verifyBlock } from "./prompt";

export interface VerifyCall {
  /** Claim id in the prompt to candidate. */
  claims: Map<string, Candidate>;
  prompt: string;
}

export interface VerifyInput {
  candidates: Candidate[];
  files: Map<string, string>;
  edges: Map<string, Set<string>>;
  /** Already in the shared part, so not sent again. */
  sharedFiles: string[];
  batchTokens: number;
}

const CLAIMS_PER_CALL = 4;
const FILE_TOKENS = 12_000;
const BESIDE_TOKENS = 4_000;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Files the reviewer said it was missing: a path, or a name some file defines. */
function named(needs: string[], files: Map<string, string>): string[] {
  const out: string[] = [];
  for (const need of needs) {
    for (const token of need.match(/[\w@$./[\]-]{3,}/g) ?? []) {
      const clean = token.replace(/^[./@]+/, "").replace(/[.:]+$/, "");
      if (clean.includes("/")) {
        const hit = [...files.keys()].find((p) => p === clean || p.endsWith(`/${clean}`) || p.replace(/\.\w+$/, "").endsWith(clean));
        if (hit) out.push(hit);
      } else if (/^[A-Za-z_$][\w$]{4,}$/.test(clean) && /[A-Z_]/.test(clean.slice(1))) {
        const re = new RegExp(`(?:function|const|class|def|func)\\s+${escape(clean)}\\b`);
        const hit = [...files].find(([, text]) => re.test(text));
        if (hit) out.push(hit[0]);
      }
    }
  }
  return out;
}

function callersOf(path: string, edges: Map<string, Set<string>>): string[] {
  const out: string[] = [];
  for (const [from, to] of edges) if (to.has(path)) out.push(from);
  // The entry points first: they are where a check would be.
  return out.sort((a, b) => Number(/(route|api|server|action)/i.test(b)) - Number(/(route|api|server|action)/i.test(a)) || a.localeCompare(b)).slice(0, 3);
}

/** What the second reader needs beside the file itself, most useful first. */
function besideFiles(c: Candidate, input: VerifyInput): string[] {
  const { files, edges } = input;
  const imports = [...(edges.get(c.file) ?? [])].filter((p) => files.has(p));
  const useful = imports.map((p) => ({ p, s: helperScore(p, files.get(p)!) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const deeper = useful.slice(0, 4).flatMap((x) => [...(edges.get(x.p) ?? [])]).filter((p) => files.has(p) && helperScore(p, files.get(p)!) >= 50);
  const gates = [...files.keys()].filter((p) => GATE_PATH.test(p));
  const also = c.alsoIn.slice(0, 2).map((p) => p.replace(/:\d+$/, ""));
  const all = [...named(c.needs, files), ...useful.slice(0, 6).map((x) => x.p), ...callersOf(c.file, edges), ...gates, ...deeper.slice(0, 3), ...also];
  return [...new Set(all)].filter((p) => p !== c.file && files.has(p) && !input.sharedFiles.includes(p));
}

export function buildVerifyCalls(input: VerifyInput): VerifyCall[] {
  const byFile = new Map<string, Candidate[]>();
  for (const c of input.candidates) byFile.set(c.file, [...(byFile.get(c.file) ?? []), c]);

  const calls: VerifyCall[] = [];
  type Draft = { claims: Candidate[]; blocks: Map<string, string>; tokens: number };
  let d: Draft | null = null;
  const flush = () => {
    if (!d) return;
    const claims = new Map(d.claims.map((c, i) => [`c${i + 1}`, c]));
    const list = [...claims].map(([id, c]) => ({ id, title: c.title, severity: c.severity, file: c.file, line: c.line, quote: c.quote, scenario: c.scenario, why: c.why, guardsLookedFor: c.checked, stillUnseen: c.needs }));
    calls.push({ claims, prompt: verifyBlock(JSON.stringify(list, null, 1), [...d.blocks.values()].join("\n\n")) });
    d = null;
  };

  for (const [file, group] of byFile) {
    for (let i = 0; i < group.length; i += CLAIMS_PER_CALL) {
      const claims = group.slice(i, i + CLAIMS_PER_CALL);
      const text = input.files.get(file)!;
      // The quoted lines first, whatever else has to go.
      const fileTokens = Math.min(FILE_TOKENS, Math.floor(input.batchTokens * 0.5));
      const around = claims.map((c) => new RegExp(`^${escape(text.split("\n")[c.line - 1])}$`));
      const own = renderFile(file, text, excerptRanges(text, fileTokens, [...around, ...SIGNALS.map((s) => s.re)]), "the claims are about this file");
      const blocks = new Map([[file, own]]);
      let tokens = estimateTokens(own);
      const names = definitionPattern([...importedNames(text), ...claims.flatMap((c) => c.needs)]);
      for (const p of new Set(claims.flatMap((c) => besideFiles(c, input)))) {
        const t = input.files.get(p)!;
        const block = renderFile(p, t, excerptRanges(t, BESIDE_TOKENS, names), "context");
        const cost = estimateTokens(block);
        if (tokens + cost > input.batchTokens) continue;
        blocks.set(p, block);
        tokens += cost;
      }
      if (d && (d.claims.length + claims.length > CLAIMS_PER_CALL || d.tokens + tokens > input.batchTokens)) flush();
      const into: Draft = d ?? { claims: [], blocks: new Map(), tokens: 0 };
      into.claims.push(...claims);
      // A file already sent as context for another claim is sent whole when a claim is about it.
      for (const [p, b] of blocks) if (!into.blocks.has(p) || p === file) into.blocks.set(p, b);
      into.tokens += tokens;
      d = into;
    }
  }
  flush();
  return calls;
}

export interface Verified {
  findings: PulseReviewFinding[];
  ruledOut: PulseReviewRuledOut[];
  unchecked: number;
}

/** Keep what survived. The second reader can lower a severity, never raise it. */
export function applyVerdicts(claims: Map<string, Candidate>, verdicts: Map<string, Verdict>): Verified {
  const out: Verified = { findings: [], ruledOut: [], unchecked: 0 };
  for (const [id, c] of claims) {
    const v = verdicts.get(id);
    if (!v) {
      out.unchecked++;
      continue;
    }
    const severity = v.severity ? lowerSeverity(c.severity, v.severity) : c.severity;
    if (v.verdict === "refuted" || (v.verdict === "likely" && severity === "MEDIUM")) {
      const reason = v.verdict === "refuted" ? v.reason : `Not certain, and minor if true. ${v.reason}`;
      out.ruledOut.push({ title: c.title, file: c.file, line: c.line, reason });
      continue;
    }
    out.findings.push({
      id: c.id,
      severity,
      title: c.title,
      area: c.area,
      file: c.file,
      line: c.line,
      endLine: c.endLine,
      quote: c.quote,
      scenario: c.scenario,
      why: c.why,
      fix: c.fix,
      confidence: v.verdict === "confirmed" ? "CONFIRMED" : "LIKELY",
      verification: v.reason,
      alsoIn: c.alsoIn.slice(0, 12),
    });
  }
  return out;
}
