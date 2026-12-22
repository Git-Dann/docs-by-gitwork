/**
 * Reconnect alerts (CLAUDE.md §424). Once a day, for every business other than Gitwork:
 *
 * 1. each live Slack (the shared Foundry app) and GitHub connection is checked with the provider.
 *    Only a definite refusal (Slack `invalid_auth`, `token_revoked`…; GitHub 401) marks it
 *    `NEEDS_RECONNECT`; a timeout or a 5xx changes nothing, so a bad minute at Slack never
 *    raises an alarm.
 * 2. each broken connection (src/lib/connection-health.ts) whose Super Admins have not been told
 *    gets one in-app notification and one email each, with a Reconnect link, and `alertedAt` is
 *    set. `saveConnection` clears it when the business connects again, so a second break alerts
 *    once more and a lasting one never repeats.
 *
 * Gitwork is skipped outright: its Slack is a pasted app, its GitHub the server token, and its own
 * platform health alerts cover both (src/server/ops-alert.ts).
 */

import type { WorkspaceConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readSecret } from "@/server/stored-secret";
import { authTest, getSlackBotToken } from "@/server/slack/client";
import { gitworkWorkspaceId } from "@/server/workspaces/home";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { escapeHtml, sendWorkspaceEmail } from "@/server/email";
import {
  githubProbeVerdict,
  isBrokenConnection,
  reconnectAlertCopy,
  shouldAlert,
  slackProbeVerdict,
  type ProbeVerdict,
} from "@/lib/connection-health";

export const RECONNECT_PATH = "/app/settings/integrations";

export interface HealthDeps {
  now?: Date;
  fetchImpl?: typeof fetch;
  slackAuthTest?: (token: string) => Promise<{ ok?: boolean; error?: string | null }>;
  notify?: (input: { workspaceId: string; userIds: string[]; title: string; body: string; groupKey: string }) => Promise<void> | void;
  sendEmail?: typeof sendWorkspaceEmail;
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

async function probe(conn: WorkspaceConnection, deps: HealthDeps): Promise<{ verdict: ProbeVerdict; reason: string | null }> {
  if (conn.provider === "SLACK") {
    const ws = await prisma.workspace.findUnique({
      where: { id: conn.workspaceId },
      select: { slackBotToken: true, slackBotTokenEncrypted: true },
    });
    const token = getSlackBotToken(ws);
    if (!token) return { verdict: "broken", reason: "Foundry's Slack token is missing." };
    const res = await (deps.slackAuthTest ?? authTest)(token).catch(() => ({ ok: false, error: "network" }));
    const verdict = slackProbeVerdict(res);
    return { verdict, reason: verdict === "broken" ? "Slack refused Foundry's access." : null };
  }
  if (conn.provider === "GITHUB") {
    const token = readSecret(conn.credentials);
    if (!token) return { verdict: "broken", reason: "The GitHub token is missing." };
    const res = await (deps.fetchImpl ?? fetch)("https://api.github.com/user", {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "foundry-by-gitwork", Authorization: `Bearer ${token}` },
      cache: "no-store",
    }).catch(() => null);
    if (!res) return { verdict: "unknown", reason: null };
    const verdict = githubProbeVerdict(res.status);
    return { verdict, reason: verdict === "broken" ? "GitHub refused the token: it was revoked or has expired." : null };
  }
  return { verdict: "unknown", reason: null };
}

/** Step 1: check every live connection outside Gitwork. */
export async function checkLiveConnections(deps: HealthDeps = {}): Promise<{ checked: number; broken: string[] }> {
  const now = deps.now ?? new Date();
  const gitworkId = await gitworkWorkspaceId();
  const live = await prisma.workspaceConnection.findMany({
    where: {
      status: "CONNECTED",
      provider: { in: ["SLACK", "GITHUB"] },
      ...(gitworkId ? { workspaceId: { not: gitworkId } } : {}),
    },
  });
  const broken: string[] = [];
  for (const conn of live) {
    const { verdict, reason } = await probe(conn, deps);
    if (verdict === "broken") {
      await prisma.workspaceConnection.update({
        where: { id: conn.id },
        data: { status: "NEEDS_RECONNECT", lastError: reason, lastCheckedAt: now },
      });
      broken.push(conn.id);
    } else if (verdict === "ok") {
      await prisma.workspaceConnection.update({ where: { id: conn.id }, data: { lastCheckedAt: now } });
    }
  }
  return { checked: live.length, broken };
}

async function defaultNotify(input: { workspaceId: string; userIds: string[]; title: string; body: string; groupKey: string }) {
  const { dispatchNotification } = await import("@/server/notifications");
  dispatchNotification({
    event: "integrations.needs_reconnect",
    workspaceId: input.workspaceId,
    title: input.title,
    body: input.body,
    actionUrl: RECONNECT_PATH,
    target: { kind: "users", userIds: input.userIds },
    groupKey: input.groupKey,
    count: 1,
  });
}

/** Step 2: tell each business's Super Admins about each break, once. */
export async function alertBrokenConnections(deps: HealthDeps = {}): Promise<{ alerted: string[] }> {
  const now = deps.now ?? new Date();
  const gitworkId = await gitworkWorkspaceId();
  const rows = await prisma.workspaceConnection.findMany({
    where: {
      alertedAt: null,
      status: { in: ["NEEDS_RECONNECT", "DISCONNECTED"] },
      ...(gitworkId ? { workspaceId: { not: gitworkId } } : {}),
    },
  });
  const alerted: string[] = [];
  for (const row of rows) {
    if (!shouldAlert(row) || !isBrokenConnection(row)) continue;
    if (gitworkId && row.workspaceId === gitworkId) continue;
    const ws = await prisma.workspace.findUnique({ where: { id: row.workspaceId }, select: { name: true, suspendedAt: true } });
    if (!ws || ws.suspendedAt) continue;
    const owners = await prisma.workspaceMember.findMany({
      where: { workspaceId: row.workspaceId, role: "SUPER_ADMIN", ...ACTIVE_MEMBER },
      select: { userId: true, user: { select: { email: true } } },
    });
    // Claim it first, so two overlapping runs can't both send.
    const claimed = await prisma.workspaceConnection.updateMany({ where: { id: row.id, alertedAt: null }, data: { alertedAt: now } });
    if (claimed.count !== 1) continue;
    const provider = row.provider as "SLACK" | "GITHUB" | "GOOGLE";
    const copy = reconnectAlertCopy({ provider, businessName: ws.name, reason: row.lastError, on: row.lastCheckedAt ?? now });
    await (deps.notify ?? defaultNotify)({
      workspaceId: row.workspaceId,
      userIds: owners.map((o) => o.userId),
      title: copy.title,
      body: copy.body,
      groupKey: `integrations.needs_reconnect:${row.id}:${now.toISOString().slice(0, 10)}`,
    });
    const link = `${appUrl()}${RECONNECT_PATH}`;
    const send = deps.sendEmail ?? sendWorkspaceEmail;
    for (const owner of owners) {
      if (!owner.user?.email) continue;
      const sent = await send({
        workspaceId: row.workspaceId,
        to: owner.user.email,
        subject: copy.title,
        text: `${copy.body}\n\nReconnect: ${link}\n`,
        html: `<p>${escapeHtml(copy.body)}</p><p><a href="${escapeHtml(link)}">Reconnect</a></p>`,
      }).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
      if (!sent.ok) console.error("[connection-health] email not sent:", sent.error);
    }
    alerted.push(row.id);
  }
  return { alerted };
}

export async function runConnectionHealth(deps: HealthDeps = {}) {
  const checked = await checkLiveConnections(deps);
  const { alerted } = await alertBrokenConnections(deps);
  return { checked: checked.checked, broken: checked.broken.length, alerted: alerted.length };
}
