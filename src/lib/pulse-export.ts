/**
 * A scan's findings in formats other tools read. PURE.
 *
 *  - CSV: one row per problem, for a spreadsheet or a ticket import.
 *  - SARIF 2.1.0: findings that point at a file, for GitHub code scanning, GitLab or an editor.
 */
import type { FindingState } from "./pulse-findings";
import { EFFORT_WORDS, TIER_WORDS, buildIssues, type IssueCheck, type IssueTier } from "./pulse-issues";
import { codeLocations } from "./pulse-locations";

/** Text a spreadsheet would run as a formula gets a leading quote: some of it came from the scanned site. */
export function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const STAGE: Record<string, string> = {
  open: "Open", reopened: "Open again", task_done: "Task done, still found", in_progress: "On the board", fixed: "Fixed", accepted: "Risk accepted", false_positive: "Not a real issue", unchecked: "Not checked",
};

export function issuesCsv(checks: IssueCheck[], states: FindingState[] = []): string {
  const rows = buildIssues(checks, states).filter((i) => i.findings.some((f) => f.check.status === "FAIL" || f.check.status === "WARN"));
  const head = ["Priority", "Problem", "Why it matters", "How to fix it", "Effort", "Who fixes it", "Category", "State", "What Pulse saw", "Files", "Check keys"];
  const lines = rows.map((i) => [
    TIER_WORDS[i.tier].title, i.title, i.why, i.fix, i.effort ? EFFORT_WORDS[i.effort] : "", i.owner, i.category, STAGE[i.lead.stage] ?? i.lead.stage,
    i.findings.map((f) => f.check.detail).filter(Boolean).join(" "),
    [...new Set(i.findings.flatMap((f) => codeLocations(f.check)).map((l) => (l.line ? `${l.path}:${l.line}` : l.path)))].join("; "),
    i.checkKeys.join("; "),
  ]);
  // The mark tells Excel the file is UTF-8.
  return `\uFEFF${[head, ...lines].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

const LEVEL: Record<IssueTier, "error" | "warning" | "note"> = { P1: "error", P2: "warning", P3: "note" };

/** Null when no finding points at a file: an empty upload would clear a repository's alerts. */
export function issuesSarif(checks: IssueCheck[], states: FindingState[], scan: { url: string; commit: string | null; repo: string | null }): object | null {
  const rules = new Map<string, object>();
  const results: object[] = [];
  for (const issue of buildIssues(checks, states)) {
    for (const f of issue.findings) {
      const c = f.check;
      if (c.status !== "FAIL" && c.status !== "WARN") continue;
      const at = codeLocations(c, 10);
      if (at.length === 0) continue;
      rules.set(c.checkKey, {
        id: c.checkKey,
        name: c.checkKey,
        shortDescription: { text: issue.title },
        ...(issue.why ? { fullDescription: { text: issue.why } } : {}),
        help: { text: issue.fix ?? c.detail ?? issue.title },
        defaultConfiguration: { level: LEVEL[issue.tier] },
        properties: { category: c.category },
      });
      const suppressed = f.stage === "accepted" || f.stage === "false_positive";
      results.push({
        ruleId: c.checkKey,
        level: LEVEL[issue.tier],
        message: { text: c.detail || issue.title },
        locations: at.map((l) => ({ physicalLocation: { artifactLocation: { uri: l.path.split("/").map(encodeURIComponent).join("/"), uriBaseId: "%SRCROOT%" }, region: { startLine: l.line ?? 1 } } })),
        partialFingerprints: { pulseCheck: `${c.checkKey}:${at[0]!.path}` },
        ...(suppressed ? { suppressions: [{ kind: "external", justification: f.stage === "accepted" ? "Risk accepted in Pulse." : "Marked not a real issue in Pulse." }] } : {}),
      });
    }
  }
  if (results.length === 0) return null;
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "Foundry Pulse", informationUri: scan.url, rules: [...rules.values()] } },
      ...(scan.repo && scan.commit ? { versionControlProvenance: [{ repositoryUri: `https://github.com/${scan.repo}`, revisionId: scan.commit }] } : {}),
      results,
    }],
  };
}
