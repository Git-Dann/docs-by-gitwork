/**
 * "Check again": which half of a product to look at, and what the new answer means.
 * Pure, so the page, the server and the tests agree.
 */
import type { PulseRecheck, RecheckOutcome, RecheckResult } from "@/types/pulse-recheck";

/** A run that has said nothing for this long died with its server. */
export const RECHECK_STALE_MS = 6 * 60_000;

const ADVERSE = new Set(["FAIL", "WARN"]);

export function outcomeOf(status: string | undefined): RecheckOutcome {
  if (status === "PASS") return "PASSES";
  if (status && ADVERSE.has(status)) return "STILL_THERE";
  // Held back, skipped or unreadable this time. A check that did not run is not a fix.
  return "COULD_NOT_TELL";
}

/** Every problem of the scan that this half could answer, judged against the new checks. */
export function recheckResults(
  asked: readonly string[],
  now: readonly { checkKey: string; status: string; detail?: string | null }[],
  at: Date = new Date(),
): Record<string, RecheckResult> {
  const byKey = new Map(now.map((c) => [c.checkKey, c]));
  return Object.fromEntries(asked.map((key) => {
    const c = byKey.get(key);
    return [key, { outcome: outcomeOf(c?.status), detail: c?.detail ?? null, checkedAt: at.toISOString() }];
  }));
}

/** What the page shows: a run its server died under reads as failed, not as running for ever. */
export function settleRecheck(value: unknown, now = Date.now()): PulseRecheck | null {
  if (!value || typeof value !== "object" || !("runId" in value)) return null;
  const r = value as PulseRecheck;
  if (r.status === "RUNNING" && now - Date.parse(r.startedAt) > RECHECK_STALE_MS) {
    return { ...r, status: "FAILED", error: "The last check stopped part-way, most likely because Foundry restarted. Try again." };
  }
  return r;
}

export interface IssueRecheck { outcome: RecheckOutcome; checkedAt: string; detail: string | null }

/**
 * One answer for an issue made of several checks: fixed only when every one of them passes,
 * still there when any fails. Null when none has been checked again.
 */
export function recheckOfIssue(checkKeys: readonly string[], recheck: PulseRecheck | null | undefined): IssueRecheck | null {
  const results = checkKeys.map((k) => recheck?.results[k]).filter((r): r is RecheckResult => Boolean(r));
  if (results.length === 0) return null;
  const bad = results.find((r) => r.outcome === "STILL_THERE");
  const unsure = results.find((r) => r.outcome === "COULD_NOT_TELL");
  if (bad) return bad;
  if (unsure || results.length < checkKeys.length) return unsure ?? { ...results[0]!, outcome: "COULD_NOT_TELL", detail: null };
  return results[0]!;
}
