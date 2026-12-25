/**
 * "Sign in stopped working on example.com", and "it works again". The same three places a Pulse
 * monitor alert goes (src/server/pulse-agents/monitor.ts): the bell, the admins' email and the
 * Slack channel set for Pulse alerts. Each is best-effort and none can stop the others.
 *
 * Said once per breakage: `alertedAt` is claimed with a conditional write before anything is sent.
 * Every word comes from a run row, which the runner has already taken the secrets out of.
 */
import { prisma } from "@/lib/prisma";
import { encodeTargetKey } from "@/lib/pulse-projects";
import { dispatchNotification } from "@/server/notifications";
import { escapeHtml, listAdminEmails, sendWorkspaceEmail } from "@/server/email";
import { getSlackBotToken } from "@/server/slack/client";

export async function announceBreak(journeyId: string, runId: string): Promise<boolean> {
  const { count } = await prisma.pulseJourney.updateMany({ where: { id: journeyId, alertedAt: null }, data: { alertedAt: new Date() } });
  if (count !== 1) return false;
  return tell(journeyId, runId, "broke");
}

export async function announceRecovery(journeyId: string, runId: string): Promise<boolean> {
  const { count } = await prisma.pulseJourney.updateMany({ where: { id: journeyId, alertedAt: { not: null } }, data: { alertedAt: null } });
  if (count !== 1) return false;
  return tell(journeyId, runId, "recovered");
}

/** Runs that couldn't be done, in a row, before anyone is told. One is a busy server or a restart. */
const STUCK_AFTER = 3;

/**
 * "Sign in hasn't been able to run". A journey that never runs finds nothing, which looks the same
 * as one that finds nothing wrong. Said once, and again only after it has run properly (store.ts).
 */
export async function announceStuck(journeyId: string): Promise<boolean> {
  const runs = await prisma.pulseJourneyRun.findMany({ where: { journeyId, status: { not: "RUNNING" } }, orderBy: { startedAt: "desc" }, take: STUCK_AFTER, select: { id: true, status: true } });
  if (runs.length < STUCK_AFTER || runs.some((r) => r.status !== "COULD_NOT_RUN")) return false;
  const { count } = await prisma.pulseJourney.updateMany({ where: { id: journeyId, stuckAlertedAt: null }, data: { stuckAlertedAt: new Date() } });
  if (count !== 1) return false;
  return tell(journeyId, runs[0].id, "stuck");
}

async function tell(journeyId: string, runId: string, what: "broke" | "recovered" | "stuck"): Promise<boolean> {
  const journey = await prisma.pulseJourney.findUnique({ where: { id: journeyId } });
  if (!journey || (what === "recovered" ? !journey.notifyOnRecovery : !journey.notifyOnBreak)) return false;
  const run = await prisma.pulseJourneyRun.findUnique({ where: { id: runId }, select: { message: true } });
  const host = new URL(journey.baseUrl).host;
  const title = what === "stuck" ? `"${journey.name}" can't be checked on ${host}` : what === "broke" ? `"${journey.name}" stopped working on ${host}` : `"${journey.name}" works again on ${host}`;
  const body = what === "stuck" ? `${run?.message ?? "Pulse couldn't run it."} That is ${STUCK_AFTER} times in a row, so nobody knows whether it still works. You won't be told again until it has run.` : what === "broke" ? `${run?.message ?? "A step failed."} It was tried twice.` : "Pulse walked through it and every step passed.";
  const path = `/app/pulse/projects/${encodeTargetKey(journey.targetKey)}?journey=${journey.id}`;
  const appUrl = process.env.NEXTAUTH_URL ?? "";
  const link = appUrl ? `${appUrl}${path}` : null;

  dispatchNotification({
    event: "pulse.monitor_drift", workspaceId: journey.workspaceId, target: { kind: "permission", permission: "pulse.manage" },
    title, body, actionUrl: path, groupKey: `pulse.journey:${what}:${runId}`,
  });
  try {
    const to = await listAdminEmails(journey.workspaceId);
    if (to.length > 0) {
      await sendWorkspaceEmail({
        workspaceId: journey.workspaceId, to, subject: `Pulse: ${title}`,
        html: `<div style="font-family:system-ui,sans-serif;max-width:520px"><h2 style="margin:0 0 8px">${escapeHtml(title)}</h2><p style="margin:0 0 16px">${escapeHtml(body)}</p>${link ? `<p style="margin:0"><a href="${escapeHtml(link)}">See what happened</a></p>` : ""}</div>`,
        text: `${title}. ${body}${link ? ` ${link}` : ""}`,
      });
    }
  } catch {
    /* best-effort */
  }
  try {
    const ws = await prisma.workspace.findUnique({ where: { id: journey.workspaceId }, select: { slackBotToken: true, slackBotTokenEncrypted: true, channelRoutes: true } });
    const token = getSlackBotToken(ws);
    const channel = ((ws?.channelRoutes ?? {}) as Record<string, unknown>)["pulse.alert"];
    if (token && typeof channel === "string" && channel) {
      const safe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ channel, text: `*${safe(title)}*\n${safe(body)}${link ? `\n<${link}|See what happened>` : ""}` }),
      });
    }
  } catch {
    /* best-effort */
  }
  return true;
}
