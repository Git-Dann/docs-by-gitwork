import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { dispatchNotification } from "@/server/notifications";
import { createPulseScanRecord, runAnalysis } from "@/server/pulse";
import { sendWorkspaceEmail, listAdminEmails, escapeHtml } from "@/server/email";
import { getSlackBotToken } from "@/server/slack/client";
import { modelFor } from "@/server/ai-provider";
import { MAX_DIGEST_RECIPIENTS, maybeSendWeeklyDigest, parseDigestEmails } from "@/server/pulse-agents/monitor-digest";
import { aiKeyFor } from "@/server/ai-keys";
import { readSecret } from "@/server/stored-secret";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";
import { targetKey } from "@/lib/pulse-projects";
import { scoringChanged, unreadFromChecks } from "@/lib/pulse-unread";
import { realScore, scoreFacts } from "@/server/pulse-score-facts";

export type MonitorFrequency = "DAILY" | "WEEKLY" | "OFF";

export interface MonitorRecord {
  id: string;
  workspaceId: string;
  projectName: string;
  inputType: "URL" | "GITHUB_REPO" | "FREE_TEXT";
  inputUrl: string | null;
  inputGithubRepo: string | null;
  clientId: string | null;
  webhookSecret: string;
  lastScanId: string | null;
  lastHealthScore: number | null;
  alertThreshold: number;
  isActive: boolean;
  frequency: MonitorFrequency;
  lastRunAt: string | null;
  createdAt: string;
  webhookUrl: string;
  /** Who receives the weekly summary email. Empty: no digest. */
  digestEmails: string[];
  lastDigestAt: string | null;
  /** When Pulse first couldn't open it. Null while it can. */
  blockedSince: string | null;
}

function serializeMonitor(record: {
  id: string; workspaceId: string; projectName: string; inputType: string;
  inputUrl: string | null; inputGithubRepo: string | null; clientId: string | null;
  webhookSecret: string; lastScanId: string | null; lastHealthScore: number | null;
  alertThreshold: number; isActive: boolean; frequency: string; lastRunAt: Date | null; createdAt: Date;
  digestEmails?: unknown; lastDigestAt?: Date | null; lastScoreVersion?: string | null; blockedSince?: Date | null;
}, appUrl: string): MonitorRecord {
  const { digestEmails, lastDigestAt, lastScoreVersion: _rules, blockedSince, ...rest } = record;
  return {
    ...rest,
    digestEmails: parseDigestEmails(digestEmails),
    lastDigestAt: lastDigestAt?.toISOString() ?? null,
    blockedSince: blockedSince?.toISOString() ?? null,
    inputType: record.inputType as "URL" | "GITHUB_REPO" | "FREE_TEXT",
    frequency: (record.frequency as MonitorFrequency) ?? "DAILY",
    lastRunAt: record.lastRunAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    webhookUrl: `${appUrl}/api/webhooks/github/${record.id}`,
  };
}

export async function listMonitors(workspaceId: string, appUrl: string): Promise<MonitorRecord[]> {
  const workspace = { id: workspaceId };
  const monitors = await prisma.pulseMonitor.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
  });
  // Runs from before a blocked site stopped counting left a 0 here. That was never a score.
  const facts = await scoreFacts(monitors.flatMap((m) => (m.lastHealthScore === 0 && m.lastScanId ? [m.lastScanId] : [])));
  return monitors.map((m) => serializeMonitor({ ...m, lastHealthScore: realScore(m.lastHealthScore, facts.get(m.lastScanId ?? "")) }, appUrl));
}

export async function createMonitor(workspaceId: string, input: {
  projectName: string;
  inputType: "URL" | "GITHUB_REPO" | "FREE_TEXT";
  inputUrl?: string;
  inputGithubRepo?: string;
  clientId?: string;
  alertThreshold?: number;
  frequency?: MonitorFrequency;
}, appUrl: string): Promise<MonitorRecord> {
  const workspace = { id: workspaceId };
  const monitor = await prisma.pulseMonitor.create({
    data: {
      workspaceId: workspace.id,
      projectName: input.projectName,
      inputType: input.inputType,
      inputUrl: input.inputUrl ?? null,
      inputGithubRepo: input.inputGithubRepo ?? null,
      clientId: input.clientId ?? null,
      alertThreshold: input.alertThreshold ?? 10,
      frequency: input.frequency ?? "DAILY",
      // §430: the schema default is a cuid, which is guessable in part (time + counter) and
      // short. The secret signs every GitHub push, so 32 random bytes.
      webhookSecret: newMonitorWebhookSecret(),
    },
  });
  return serializeMonitor(monitor, appUrl);
}

export async function updateMonitor(
  workspaceId: string,
  monitorId: string,
  input: { frequency?: MonitorFrequency; isActive?: boolean; alertThreshold?: number; digestEmails?: string[] },
  appUrl: string,
): Promise<MonitorRecord | null> {
  const workspace = { id: workspaceId };
  const result = await prisma.pulseMonitor.updateMany({
    where: { id: monitorId, workspaceId: workspace.id },
    data: {
      ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.alertThreshold !== undefined ? { alertThreshold: input.alertThreshold } : {}),
      ...(input.digestEmails !== undefined ? { digestEmails: parseDigestEmails(input.digestEmails).slice(0, MAX_DIGEST_RECIPIENTS) } : {}),
    },
  });
  if (result.count === 0) return null;
  const monitor = await prisma.pulseMonitor.findUnique({ where: { id: monitorId } });
  return monitor ? serializeMonitor(monitor, appUrl) : null;
}

export async function deleteMonitor(workspaceId: string, monitorId: string): Promise<void> {
  const workspace = { id: workspaceId };
  await prisma.pulseMonitor.deleteMany({
    where: { id: monitorId, workspaceId: workspace.id },
  });
}

const FREQUENCY_MS: Record<MonitorFrequency, number | null> = {
  DAILY: 22 * 60 * 60 * 1000, // slightly under 24h so a daily cron never skips a day
  WEEKLY: 7 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000,
  OFF: null,
};

/** Active monitors whose next scheduled run is due (for the cron). `now` is passed
 *  in so the decision is testable. */
export async function listDueMonitorIds(now: number = Date.now(), cap = 5): Promise<string[]> {
  const monitors = await prisma.pulseMonitor.findMany({
    where: { isActive: true, frequency: { not: "OFF" }, workspace: ACTIVE_WORKSPACE }, // §368: not for a suspended business
    select: { id: true, frequency: true, lastRunAt: true },
    // No cap here: the ones not run for longest are often weekly monitors that aren't due, and
    // twenty of those used to hide every daily one behind them (§468).
    orderBy: { lastRunAt: { sort: "asc", nulls: "first" } },
  });
  const due = monitors.filter((m) => {
    const interval = FREQUENCY_MS[(m.frequency as MonitorFrequency) ?? "DAILY"];
    if (interval === null) return false;
    if (!m.lastRunAt) return true;
    return now - m.lastRunAt.getTime() >= interval;
  });
  return due.slice(0, cap).map((m) => m.id);
}

// Verify GitHub webhook HMAC-SHA256 signature.
/** A monitor's GitHub webhook secret: 32 random bytes as hex (§430). */
export function newMonitorWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

export function verifyGithubSignature(body: string, secret: string, signature: string | null): boolean {
  // §430: an empty secret is no secret; anyone can compute that HMAC.
  if (!signature || !secret) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  try {
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

// Triggered by a webhook event — runs a new scan and checks for score regression.
/** Shortest gap between two scans of one monitor: a redelivery or a burst of pushes inside it is
 *  one scan. Exported for tests. */
export const MONITOR_RUN_GAP_MS = 2 * 60_000;

export async function triggerMonitorScan(monitorId: string): Promise<void> {
  const monitor = await prisma.pulseMonitor.findUnique({ where: { id: monitorId } });
  if (!monitor || !monitor.isActive) return;
  // The webhook reaches here as well as the cron, and a push to a suspended business's repo
  // must not start a scan, spend its AI or send alerts (§368).
  const live = await prisma.workspace.findFirst({
    where: { id: monitor.workspaceId, ...ACTIVE_WORKSPACE },
    select: { id: true },
  });
  if (!live) return;
  // Claim the run (§435). GitHub redelivers a webhook it thinks failed, a burst of pushes sends
  // one each, and the hourly cron can land at the same moment: each started a full scan, with its
  // AI spend and alert evaluation, on the same commit. A conditional stamp lets one caller in per
  // window, so two at once can't both pass. A later push after the window scans as before.
  const claimed = await prisma.pulseMonitor.updateMany({
    where: {
      id: monitorId,
      OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(Date.now() - MONITOR_RUN_GAP_MS) } }],
    },
    data: { lastRunAt: new Date() },
  });
  if (claimed.count !== 1) return;
  // Every GitHub read and the alert issue run as the monitor's business, never on Gitwork's
  // server token for someone else (§353).
  const { withWorkspaceGithub } = await import("@/server/github-scope");
  await withWorkspaceGithub(monitor.workspaceId, () => runMonitorScan(monitorId, monitor));
}

async function runMonitorScan(
  monitorId: string,
  monitor: NonNullable<Awaited<ReturnType<typeof prisma.pulseMonitor.findUnique>>>,
): Promise<void> {
  // Stamp the attempt BEFORE anything that can throw. It was only stamped at the end, so a
  // monitor that failed (bad AI key, unsafe base URL, a crash mid-scan) kept a stale
  // lastRunAt, sorted first in `listDueMonitorIds` every hour, and three of them filled the
  // cron's three slots so no other monitor ever ran.
  await prisma.pulseMonitor.update({ where: { id: monitorId }, data: { lastRunAt: new Date() } });

  // The monitor's own workspace: its AI settings run the scan, and the scan is saved there.
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: monitor.workspaceId } });
  const p = (workspace.aiProvider ?? "ANTHROPIC") as "ANTHROPIC" | "OPENAI" | "GEMINI" | "LOCAL";
  const aiConfig = {
    provider: p,
    apiKey: (() => {
      if (p === "OPENAI") return aiKeyFor("OPENAI", workspace, "env");
      if (p === "GEMINI") return aiKeyFor("GEMINI", workspace, "env");
      if (p === "LOCAL") return readSecret(workspace.openaiApiKey) ?? "local";
      return aiKeyFor("ANTHROPIC", workspace, "env");
    })(),
    model: p === "OPENAI" ? modelFor("OPENAI", workspace.openaiModel) :
           p === "GEMINI" ? modelFor("GEMINI", workspace.geminiModel) :
           p === "LOCAL" ? modelFor("LOCAL", workspace.localLlmModel) :
           modelFor("ANTHROPIC", workspace.anthropicModel),
    baseUrl: p === "GEMINI" ? "https://generativelanguage.googleapis.com/v1beta/openai/" :
             p === "LOCAL" ? (workspace.localLlmUrl ?? "http://localhost:11434/v1") :
             null,
  };
  await assertSafeAiBaseUrl(aiConfig, workspace.id);

  // A monitor has no platform of its own, so re-scan as the platform this target was last
  // scanned as — without it every monitored re-scan ran as "Other" and was graded on a
  // different set of checks from the scan it is compared against.
  // Matched with the shared `targetKey` rule, not the raw URL, so `Example.com/` finds the
  // last scan of `example.com` the way the project list and history do.
  const monitorKey = targetKey({ inputUrl: monitor.inputUrl, inputGithubRepo: monitor.inputGithubRepo, projectName: monitor.projectName });
  const candidates = await prisma.pulseScan.findMany({
    where: {
      workspaceId: monitor.workspaceId,
      inputType: monitor.inputType,
      platform: { not: null },
    },
    orderBy: { createdAt: "desc" },
    select: { platform: true, inputUrl: true, inputGithubRepo: true, projectName: true },
  });
  const lastScan = candidates.find((s) => targetKey(s) === monitorKey);
  const platform = lastScan?.platform ?? undefined;

  const { scan } = await createPulseScanRecord({
    projectName: monitor.projectName,
    inputType: monitor.inputType as "URL" | "GITHUB_REPO" | "FREE_TEXT",
    inputUrl: monitor.inputUrl ?? undefined,
    inputGithubRepo: monitor.inputGithubRepo ?? undefined,
    platform,
    clientId: monitor.clientId ?? undefined,
    workspaceId: monitor.workspaceId,
  });

  await runAnalysis(scan.id, {
    inputType: monitor.inputType as "URL" | "GITHUB_REPO" | "FREE_TEXT",
    inputUrl: monitor.inputUrl ?? undefined,
    inputGithubRepo: monitor.inputGithubRepo ?? undefined,
    platform,
    projectName: monitor.projectName,
    clientId: monitor.clientId ?? undefined,
  }, aiConfig);

  // Evaluate alerts: score regression OR a new CONFIRMED-critical finding (e.g. RLS off).
  const completedScan = await prisma.pulseScan.findUnique({
    where: { id: scan.id },
    select: {
      healthScore: true, status: true, errorCode: true,
      checks: { where: { status: { in: ["FAIL", "INCONCLUSIVE"] } }, select: { checkKey: true, label: true, status: true, trustBucket: true } },
    },
  });

  // Not opened: a bot wall, a timeout, a repository Pulse lost access to. That says nothing about
  // the product, so the last score and problems stand, and people are told once, not every night.
  const unread = completedScan?.status === "COMPLETED" ? unreadFromChecks(completedScan.checks)
    : completedScan?.errorCode === "REPO_UNREADABLE" ? "repo" : null;
  if (unread) {
    const first = await prisma.pulseMonitor.updateMany({ where: { id: monitorId, blockedSince: null }, data: { blockedSince: new Date() } });
    await prisma.pulseMonitor.update({ where: { id: monitorId }, data: { lastScanId: scan.id, lastRunAt: new Date() } });
    if (first.count === 1) {
      await sendMonitorAlert(monitor, {
        reasons: [unread === "repo" ? "Pulse couldn't read the repository, so nothing was checked" : "Pulse couldn't open the site, so nothing was checked"],
        note: "The last score still stands. You won't be told again until Pulse has been able to open it.",
        scanId: scan.id,
      });
    }
    return;
  }

  if (completedScan?.status === "COMPLETED" && completedScan.healthScore !== null) {
    const facts = await scoreFacts([scan.id, ...(monitor.lastScanId ? [monitor.lastScanId] : [])]);
    const scoreVersion = facts.get(scan.id)?.scoreVersion ?? null;
    // Before a blocked run stopped counting, one left a 0 and an empty list of problems behind.
    const blockedLastTime = monitor.lastHealthScore === 0 && Boolean(monitor.lastScanId && facts.get(monitor.lastScanId)?.unread);
    const prevScore = blockedLastTime ? null : monitor.lastHealthScore;
    const newScore = completedScan.healthScore;
    const confirmed = completedScan.checks.filter((c) => c.status === "FAIL" && c.trustBucket === "CONFIRMED");
    const prevCriticalKeys = !blockedLastTime && Array.isArray(monitor.lastCriticalKeys)
      ? (monitor.lastCriticalKeys as string[]).filter((k): k is string => typeof k === "string")
      : null;
    const newCriticalKeys = confirmed.map((c) => c.checkKey);
    const labels = Object.fromEntries(confirmed.map((c) => [c.checkKey, c.label]));

    const decision = evaluateMonitorAlert({ prevScore, newScore, scoringChanged: scoringChanged(monitor.lastScoreVersion, scoreVersion), alertThreshold: monitor.alertThreshold, prevCriticalKeys, newCriticalKeys, labels });
    if (decision.alert) {
      await sendMonitorAlert(monitor, { reasons: decision.reasons, scanId: scan.id });
    }

    await prisma.pulseMonitor.update({
      where: { id: monitorId },
      data: { lastScanId: scan.id, lastHealthScore: newScore, lastRunAt: new Date(), lastCriticalKeys: newCriticalKeys, lastScoreVersion: scoreVersion, blockedSince: null },
    });

    // The weekly summary email, when this monitor has recipients and a week has passed.
    // Never allowed to fail the run: the scan and its alerts already stand.
    await maybeSendWeeklyDigest(monitorId, scan.id).catch((e) => console.warn(`[monitor-digest] ${monitorId}:`, (e as Error).message));
  } else {
    await prisma.pulseMonitor.update({
      where: { id: monitorId },
      data: { lastScanId: scan.id, lastRunAt: new Date() },
    });
  }
}

/** PURE alert decision — fire on a score drop ≥ threshold OR a newly-appeared CONFIRMED problem.
 *  A monitor's first run has nothing to compare with (`prevCriticalKeys` null), so nothing is
 *  new yet (§468). A score worked out by different rules from the last one is a new baseline, not
 *  a fall. Pulled out so it's unit-testable. */
export function evaluateMonitorAlert(args: {
  prevScore: number | null;
  newScore: number;
  alertThreshold: number;
  prevCriticalKeys: string[] | null;
  newCriticalKeys: string[];
  scoringChanged?: boolean;
  /** What each check is called, for the message. */
  labels?: Record<string, string>;
}): { alert: boolean; scoreDrop: number; newCriticals: string[]; reasons: string[] } {
  const comparable = args.prevScore !== null && !args.scoringChanged;
  const scoreDrop = comparable ? args.prevScore! - args.newScore : 0;
  const scoreDropAlert = comparable && scoreDrop >= args.alertThreshold;
  const prev = new Set(args.prevCriticalKeys ?? []);
  const newCriticals = args.prevCriticalKeys ? args.newCriticalKeys.filter((k) => !prev.has(k)) : [];
  const reasons: string[] = [];
  if (scoreDropAlert) reasons.push(`Health score dropped ${scoreDrop} points (${args.prevScore} → ${args.newScore})`);
  if (newCriticals.length > 0) reasons.push(`${newCriticals.length} new confirmed ${newCriticals.length === 1 ? "problem" : "problems"}: ${newCriticals.map((k) => args.labels?.[k] ?? k).join(", ")}`);
  return { alert: scoreDropAlert || newCriticals.length > 0, scoreDrop, newCriticals, reasons };
}

async function sendMonitorAlert(
  monitor: { workspaceId: string; projectName: string },
  alert: { reasons: string[]; note?: string; scanId: string },
): Promise<void> {
  const appUrl = process.env.NEXTAUTH_URL ?? process.env.VERCEL_URL ?? "";
  const scanUrl = appUrl ? `${appUrl}/app/pulse/${alert.scanId}` : null;
  const headline = alert.reasons.join(" · ") || `Pulse change on ${monitor.projectName}`;
  const note = alert.note ?? "Continuous monitoring flagged this on the latest scan. Review it before it reaches users.";
  const reasonsHtml = alert.reasons.map((r) => `<li style="margin:0 0 4px">${escapeHtml(r)}</li>`).join("");

  // In-app bell/Desk alert to the Pulse team.
  dispatchNotification({
    event: "pulse.monitor_drift",
    workspaceId: monitor.workspaceId,
    target: { kind: "permission", permission: "pulse.manage" },
    title: `${monitor.projectName} — ${headline}`,
    actionUrl: `/app/pulse/${alert.scanId}`,
    groupKey: `pulse.monitor_drift:${alert.scanId}`,
  });

  // 1. Email the team (every monitor type). Best-effort.
  try {
    const recipients = await listAdminEmails(monitor.workspaceId);
    if (recipients.length > 0) {
      await sendWorkspaceEmail({
        workspaceId: monitor.workspaceId,
        to: recipients,
        subject: `Pulse alert: ${monitor.projectName} — ${headline}`,
        html: `
          <div style="font-family:system-ui,sans-serif;max-width:520px">
            <h2 style="margin:0 0 8px">⚠️ Pulse monitoring alert</h2>
            <p style="margin:0 0 4px"><strong>Project:</strong> ${escapeHtml(monitor.projectName)}</p>
            <ul style="margin:0 0 12px;padding-left:18px">${reasonsHtml}</ul>
            <p style="margin:0 0 16px">${escapeHtml(note)}</p>
            ${scanUrl ? `<p style="margin:0"><a href="${scanUrl}" style="background:#4f46e5;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none">View full report →</a></p>` : ""}
          </div>`,
        text: `Pulse alert: ${monitor.projectName} — ${headline}.${alert.note ? ` ${alert.note}` : ""}${scanUrl ? ` View: ${scanUrl}` : ""}`,
      });
    }
  } catch {
    // best-effort
  }

  // 2. Slack (best-effort) via the workspace bot token + channelRoutes["pulse.alert"].
  try {
    const ws = await prisma.workspace.findUnique({
      where: { id: monitor.workspaceId },
      select: { slackBotToken: true, slackBotTokenEncrypted: true, channelRoutes: true },
    });
    const token = getSlackBotToken(ws);
    const routes = (ws?.channelRoutes ?? {}) as Record<string, string>;
    const channel = typeof routes["pulse.alert"] === "string" ? routes["pulse.alert"] : null;
    if (token && channel) {
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ channel, text: `⚠️ *Pulse alert · ${monitor.projectName}*\n${alert.reasons.map((r) => `• ${r}`).join("\n")}${alert.note ? `\n${alert.note}` : ""}${scanUrl ? `\n<${scanUrl}|View full report>` : ""}` }),
      }).catch(() => {});
    }
  } catch {
    // best-effort
  }
}
