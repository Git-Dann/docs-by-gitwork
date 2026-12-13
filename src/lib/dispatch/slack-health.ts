/**
 * How Dispatch is doing in Slack (§306): counts over the last week, from `DispatchExchange` rows,
 * for Settings → Dispatch → Assistant. Status and timing only: no question or answer text is ever
 * read for it, because chats stay private (§304).
 */

export interface SlackHealth {
  days: number;
  asked: number;
  answered: number;
  /** It tried and couldn't: an error, no AI to answer with, or an answer Slack wouldn't deliver. */
  failed: number;
  /** Turned away by the per-channel limit. */
  limited: number;
  /** Middle response time of answered questions, ms; null with none. */
  medianMs: number | null;
}

export function slackHealth(rows: { status: string; latencyMs: number | null; error?: string | null }[], days: number): SlackHealth {
  const done = rows.filter((r) => r.status !== "pending");
  // An answer whose Slack post or DM failed (`error: "slack:…"`) never reached the person.
  const undelivered = (r: { status: string; error?: string | null }) => r.status === "answered" && !!r.error?.startsWith("slack:");
  const answered = done.filter((r) => r.status === "answered" && !undelivered(r));
  const times = answered.flatMap((r) => (typeof r.latencyMs === "number" && r.latencyMs >= 0 ? [r.latencyMs] : [])).sort((a, b) => a - b);
  const mid = times.length ? (times.length % 2 ? times[(times.length - 1) / 2] : Math.round((times[times.length / 2 - 1] + times[times.length / 2]) / 2)) : null;
  return {
    days,
    asked: done.length,
    answered: answered.length,
    failed: done.filter((r) => r.status === "error" || r.status === "no_ai" || undelivered(r)).length,
    limited: done.filter((r) => r.status === "rate_limited").length,
    medianMs: mid,
  };
}

/** "4.2s", "38s", "2m 5s". */
export function formatLatency(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}
