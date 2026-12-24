/**
 * What changed between two scans of one product, for a deploy gate. PURE.
 *
 * The question a pull request needs answered is not "is this product perfect?" but "did this
 * change make it worse?". A problem counts as new only when the same check PASSED before, or only
 * warned and now fails. A check Pulse could not run last time proves nothing about this change, so
 * it is counted apart and never blamed on it.
 */
import type { FindingState } from "./pulse-findings";
import { buildIssues, type IssueCheck, type PulseIssue } from "./pulse-issues";

export interface ScanComparison<C extends IssueCheck = IssueCheck> {
  /** Worst first. */
  newIssues: PulseIssue<C>[];
  /** Open last time, and every check behind it passes now. */
  fixed: PulseIssue<IssueCheck>[];
  /** Open then and now. */
  stillOpen: PulseIssue<C>[];
  /** Open now, but not checked last time. */
  unclear: PulseIssue<C>[];
  /** Found again, and already accepted or marked not real by the team. */
  setAside: PulseIssue<C>[];
}

const adverse = (s: string | undefined) => s === "FAIL" || s === "WARN";

export function compareScans<C extends IssueCheck>(before: readonly IssueCheck[], now: readonly C[], states: FindingState[] = []): ScanComparison<C> {
  const was = new Map(before.map((c) => [c.checkKey, c.status as string]));
  const is = new Map(now.map((c) => [c.checkKey, c.status as string]));
  const out: ScanComparison<C> = { newIssues: [], fixed: [], stillOpen: [], unclear: [], setAside: [] };

  for (const issue of buildIssues([...now], states)) {
    if (issue.view === "dismissed") { out.setAside.push(issue); continue; }
    const failing = issue.checkKeys.filter((k) => adverse(is.get(k)));
    if (failing.length === 0) continue;
    const worse = failing.some((k) => was.get(k) === "PASS" || (was.get(k) === "WARN" && is.get(k) === "FAIL"));
    if (worse) out.newIssues.push(issue);
    else if (failing.some((k) => adverse(was.get(k)))) out.stillOpen.push(issue);
    else out.unclear.push(issue);
  }
  for (const issue of buildIssues([...before], states)) {
    if (issue.view === "dismissed") continue;
    const failed = issue.checkKeys.filter((k) => adverse(was.get(k)));
    if (failed.length > 0 && failed.every((k) => is.get(k) === "PASS")) out.fixed.push(issue);
  }
  return out;
}

/** The new problems a gate stops for. Polish never fails a build. */
export function gatingIssues<C extends IssueCheck>(c: Pick<ScanComparison<C>, "newIssues">): PulseIssue<C>[] {
  return c.newIssues.filter((i) => i.tier !== "P3");
}
