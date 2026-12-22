/**
 * When a business's own connection has broken, and whether its Super Admins have been told
 * (CLAUDE.md §424). Pure, so the cron, the Connections page and the tests agree.
 *
 * A connection is broken when the provider refused Foundry's access: `NEEDS_RECONNECT` (the
 * daily check found the token refused), or `DISCONNECTED` with a reason (Slack told us the app
 * was removed). A person pressing Disconnect leaves no reason, so that never counts.
 */

export type ConnectionStatusId = "CONNECTED" | "NEEDS_RECONNECT" | "DISCONNECTED";

export interface ConnectionHealthRow {
  status: ConnectionStatusId;
  lastError: string | null;
  alertedAt: Date | string | null;
}

export function isBrokenConnection(row: Pick<ConnectionHealthRow, "status" | "lastError">): boolean {
  return row.status === "NEEDS_RECONNECT" || (row.status === "DISCONNECTED" && Boolean(row.lastError?.trim()));
}

/** Tell the Super Admins once per break: never again until it is connected and breaks again. */
export function shouldAlert(row: ConnectionHealthRow): boolean {
  return isBrokenConnection(row) && !row.alertedAt;
}

/** Slack errors that mean the token itself is dead, not that Slack had a bad minute. */
const SLACK_DEAD = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired", "team_disabled"]);

export type ProbeVerdict = "ok" | "broken" | "unknown";

export function slackProbeVerdict(res: { ok?: boolean; error?: string | null }): ProbeVerdict {
  if (res.ok) return "ok";
  return res.error && SLACK_DEAD.has(res.error) ? "broken" : "unknown";
}

/** GitHub answers 401 for a revoked or expired token; anything else is not proof. */
export function githubProbeVerdict(status: number): ProbeVerdict {
  if (status >= 200 && status < 300) return "ok";
  return status === 401 ? "broken" : "unknown";
}

/** "12 Dec", the day a break was found, in the UK. */
export function brokenOnLabel(at: Date | string | null | undefined): string | null {
  if (!at) return null;
  const d = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
}

export const PROVIDER_LABEL = { SLACK: "Slack", GITHUB: "GitHub", GOOGLE: "Google" } as const;

/** The alert's words: one line for the bell, a few for the email. */
export function reconnectAlertCopy(input: { provider: keyof typeof PROVIDER_LABEL; businessName: string; reason: string | null; on: Date }) {
  const name = PROVIDER_LABEL[input.provider];
  const day = brokenOnLabel(input.on) ?? "today";
  const title = `${name} needs reconnecting`;
  const body = `Foundry lost its access to ${input.businessName}'s ${name} on ${day}${input.reason ? `: ${input.reason.replace(/\.$/, "")}` : ""}. Reconnect it in Settings.`;
  return { title, body };
}
