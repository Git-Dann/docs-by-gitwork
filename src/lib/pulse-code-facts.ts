/**
 * The three headline facts about a scan's code: known vulnerabilities, branch protection and
 * exposed secrets. Pure.
 *
 * Read from the checks, not from `codeInsights`: when GitHub would not answer, the insights hold
 * empty lists and `false`, which the page showed as a green "None" for something nobody looked at.
 */
import type { CodeAgentInsights } from "@/types/pulse";

export type CodeFact = { text: string; tone: "good" | "bad" | "unknown" };
type FactCheck = { checkKey: string; status: string };

const UNKNOWN: CodeFact = { text: "Couldn't check", tone: "unknown" };

export function codeFacts(
  checks: readonly FactCheck[],
  insights: CodeAgentInsights,
): { vulnerabilities: CodeFact; branchProtection: CodeFact; secrets: CodeFact } {
  const statusOf = (key: string) => checks.find((c) => c.checkKey === key)?.status;
  const good = (key: string) => statusOf(key) === "PASS";
  const bad = (key: string) => ["FAIL", "WARN"].includes(statusOf(key) ?? "");
  const vulnKeys = ["dependency_vulnerabilities", "dependency_osv_vulnerabilities"];

  const critical = insights.vulnerabilities.filter((v) => v.severity === "CRITICAL").length;
  const high = insights.vulnerabilities.filter((v) => v.severity === "HIGH").length;
  const vulnerabilities: CodeFact =
    insights.vulnerabilities.length > 0
      ? { text: critical + high > 0 ? `${critical} critical, ${high} high` : `${insights.vulnerabilities.length} found`, tone: "bad" }
      : vulnKeys.some(bad)
        ? { text: "Found", tone: "bad" }
        : vulnKeys.some(good)
          ? { text: "None known", tone: "good" }
          : UNKNOWN;

  const branchProtection: CodeFact = insights.branchProtected
    ? { text: insights.requiresReviews ? "On, with reviews" : "On", tone: "good" }
    : bad("branch_protection")
      ? { text: "Off", tone: "bad" }
      : good("branch_protection")
        ? { text: "On", tone: "good" }
        : UNKNOWN;

  const found = insights.exposedSecrets?.length ?? 0;
  const secrets: CodeFact =
    found > 0
      ? { text: `${found} found`, tone: "bad" }
      : bad("repo_secret_keys")
        ? { text: "Found", tone: "bad" }
        : good("repo_secret_keys")
          ? { text: "None found", tone: "good" }
          : UNKNOWN;

  return { vulnerabilities, branchProtection, secrets };
}
