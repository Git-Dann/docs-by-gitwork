/**
 * wiki-monitors.ts — uptime/health monitors for a client wiki's Monitors section.
 *
 * Monitors are probed on a schedule (/api/cron/wiki-monitors) by the connector
 * registry in ./wiki-monitors/. Each probe writes a WikiMonitorCheck and updates
 * the denormalised last* fields on WikiMonitor for fast public reads. The DTO adds
 * rolling uptime %, average latency, and a recent-status strip for the public board.
 */

import type { Prisma, WikiMonitor, WikiMonitorStatus, WikiMonitorType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { runProbe, type MonitorStatus } from "./wiki-monitors/index";
import { dispatchNotification } from "@/server/notifications";
import {
  WINDOW,
  alertBlocks,
  ALERT_AFTER_MINUTES,
  alertMessage,
  CONFIRM_AFTER_MS,
  checkEveryMs,
  CHECK_SLACK_MS,
  incidentHeading,
  shouldConfirm,
  shouldPostAlert,
  isStale,
  nextAlertState,
  staleMessage,
  type ProbeStatus,
  type ServiceRow,
} from "@/lib/monitor-alerts";
import { suggestMonitors, type MonitorSuggestion } from "@/lib/monitor-suggestions";
import { allMonitorsPath } from "@/server/workspaces/home";
import { heartbeatCheckDue, inMaintenance } from "@/lib/monitor-expiry";
import { combineLocations } from "@/lib/monitor-request";
import {
  incidentChangeFor,
  isIncidentStatus,
  sortIncidents,
  type IncidentDTO,
  type IncidentStatus,
} from "@/lib/monitor-incidents";
import { storeSecret } from "@/server/stored-secret";
import { monitorHeaders } from "./wiki-monitors/http";
import { remoteProbe } from "./wiki-monitors/remote";
import { randomBytes } from "node:crypto";
import {
  DEFAULT_MONITOR_ENVIRONMENT,
  isClientVisibleEnvironment,
  isMonitorEnvironment,
  nameWithEnvironment,
  type MonitorEnvironment,
} from "@/lib/monitor-environment";
import { ACTIVE_WORKSPACE } from "@/server/workspaces/gate";

/** The URL a job calls each time it runs. Add /fail to report a failed run. */
export function heartbeatPingUrl(token: string): string {
  return `${appBaseUrl()}/api/public/heartbeat/${token}`;
}

// ─── DTOs ───────────────────────────────────────────────────────────────────

export interface WikiMonitorHistoryPoint {
  status: MonitorStatus;
  latencyMs: number | null;
  checkedAt: string;
}

export interface WikiMonitorDTO {
  id: string;
  name: string;
  type: WikiMonitorType;
  target: string;
  method: string;
  expectedStatus: number | null;
  keyword: string | null;
  degradedMs: number | null;
  enabled: boolean;
  intervalMinutes: number;
  /** Which environment it watches. The client only ever sees production. */
  environment: MonitorEnvironment;
  /** Current denormalised status + last probe details. */
  status: MonitorStatus;
  checkedAt: string | null;
  latencyMs: number | null;
  statusCode: number | null;
  error: string | null;
  /** Uptime % over 24h / 7d / 30d (null when no data in the window). */
  uptime: { d1: number | null; d7: number | null; d30: number | null };
  /** Mean latency (ms) over the last 24h. */
  avgLatencyMs: number | null;
  /** Recent checks oldest→newest, for the status bar strip. */
  history: WikiMonitorHistoryPoint[];
  /**
   * Not checked recently enough to trust `status`. Shown as "Not checked since …" rather than
   * the last result — a monitor whose checker stopped kept showing UP for 2½ months (Aug–Oct 2026).
   */
  stale: boolean;
  /** HEARTBEAT monitors only. `pingUrl` is null in the client's copy — it is the credential. */
  heartbeat: { pingUrl: string | null; lastPingAt: string | null; lastPingOk: boolean | null; graceMinutes: number | null } | null;
  /** Alerts paused until this time (null = not in maintenance). */
  maintenance: { until: string; note: string | null } | null;
  /** HTTPS certificate, read daily. Null until first read, or for non-HTTPS monitors. */
  ssl: { expiresAt: string | null; issuer: string | null; error: string | null; checkedAt: string } | null;
  /** Domain registration, from RDAP. */
  domain: { name: string; expiresAt: string | null; error: string | null; checkedAt: string } | null;
  /** Names of the extra request headers (never their values). Empty in the client's copy. */
  headerNames: string[];
  /** A request body is set (POST checks). */
  hasBody: boolean;
  /** When the last failure was checked from the second location, what it found. */
  remoteNote: string | null;
}

/** Retention window for check history + the widest uptime window. */
const RETENTION_DAYS = 30;
const HISTORY_POINTS = 45;

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000);
}

// ─── Uptime + DTO ─────────────────────────────────────────────────────────────

/** Uptime % from a window's counts: (checks that were reachable) / (total). DEGRADED counts
 *  as up (the service answered); UNKNOWN is ignored. Null when the window is empty. */
function uptimePercent(counts: { total: number; down: number } | undefined): number | null {
  if (!counts || counts.total === 0) return null;
  return Math.round(((counts.total - counts.down) / counts.total) * 1000) / 10; // one decimal place
}

/**
 * Each monitor's non-UNKNOWN and DOWN check counts since `since`, in one groupBy for every
 * monitor (§430) — the same two counts `uptimeForWindow` used to run per monitor.
 */
async function uptimeCounts(monitorIds: string[], since: Date): Promise<Map<string, { total: number; down: number }>> {
  const rows = await prisma.wikiMonitorCheck.groupBy({
    by: ["monitorId", "status"],
    where: { monitorId: { in: monitorIds }, checkedAt: { gte: since }, status: { not: "UNKNOWN" } },
    _count: { _all: true },
  });
  const out = new Map<string, { total: number; down: number }>();
  for (const row of rows) {
    const u = out.get(row.monitorId) ?? { total: 0, down: 0 };
    u.total += row._count._all;
    if (row.status === "DOWN") u.down += row._count._all;
    out.set(row.monitorId, u);
  }
  return out;
}

/**
 * Monitors as the wiki shows them, in the order given (§430).
 *
 * The uptime windows and the 24h average latency are read for every monitor at once — one
 * groupBy per window, like the monitor board (wiki-monitor-board.ts) — where each monitor
 * used to run six counts and an aggregate of its own. The last HISTORY_POINTS checks are
 * still read per monitor: a "latest N per monitor" has no Prisma equivalent.
 */
async function buildMonitorDTOs(monitors: WikiMonitor[]): Promise<WikiMonitorDTO[]> {
  if (monitors.length === 0) return [];
  const ids = monitors.map((m) => m.id);
  const day = daysAgo(1);
  const [w1, w7, w30, latency, recents] = await Promise.all([
    uptimeCounts(ids, day),
    uptimeCounts(ids, daysAgo(7)),
    uptimeCounts(ids, daysAgo(RETENTION_DAYS)),
    prisma.wikiMonitorCheck.groupBy({
      by: ["monitorId"],
      where: { monitorId: { in: ids }, checkedAt: { gte: day }, latencyMs: { not: null } },
      _avg: { latencyMs: true },
    }),
    Promise.all(
      monitors.map((m) =>
        prisma.wikiMonitorCheck.findMany({
          where: { monitorId: m.id },
          orderBy: { checkedAt: "desc" },
          take: HISTORY_POINTS,
          select: { status: true, latencyMs: true, checkedAt: true },
        }),
      ),
    ),
  ]);
  const avgLatency = new Map(latency.map((row) => [row.monitorId, row._avg.latencyMs ?? null] as const));
  return monitors.map((m, i) =>
    toMonitorDTO(m, {
      uptime: { d1: uptimePercent(w1.get(m.id)), d7: uptimePercent(w7.get(m.id)), d30: uptimePercent(w30.get(m.id)) },
      avgLatency: avgLatency.get(m.id) ?? null,
      recent: recents[i],
    }),
  );
}

async function buildMonitorDTO(m: WikiMonitor): Promise<WikiMonitorDTO> {
  const [dto] = await buildMonitorDTOs([m]);
  return dto;
}

function toMonitorDTO(
  m: WikiMonitor,
  {
    uptime,
    avgLatency,
    recent,
  }: {
    uptime: WikiMonitorDTO["uptime"];
    avgLatency: number | null;
    recent: Array<{ status: string; latencyMs: number | null; checkedAt: Date }>;
  },
): WikiMonitorDTO {
  return {
    id: m.id,
    name: m.name,
    type: m.type,
    target: m.target,
    method: m.method,
    expectedStatus: m.expectedStatus,
    keyword: m.keyword,
    degradedMs: m.degradedMs,
    enabled: m.enabled,
    intervalMinutes: m.intervalMinutes,
    // An unrecognised stored value is reported as-is, so `isClientVisibleEnvironment` keeps it internal.
    environment: m.environment as MonitorEnvironment,
    status: m.lastStatus as MonitorStatus,
    checkedAt: m.lastCheckedAt ? m.lastCheckedAt.toISOString() : null,
    latencyMs: m.lastLatencyMs,
    statusCode: m.lastStatusCode,
    error: m.lastError,
    uptime,
    avgLatencyMs: avgLatency != null ? Math.round(avgLatency) : null,
    stale: isStale(m, new Date()),
    heartbeat:
      m.type === "HEARTBEAT"
        ? {
            pingUrl: m.heartbeatToken ? heartbeatPingUrl(m.heartbeatToken) : null,
            lastPingAt: m.lastPingAt?.toISOString() ?? null,
            lastPingOk: m.lastPingOk,
            graceMinutes: m.graceMinutes,
          }
        : null,
    maintenance:
      m.maintenanceUntil && inMaintenance(m, new Date())
        ? { until: m.maintenanceUntil.toISOString(), note: m.maintenanceNote }
        : null,
    ssl: m.sslCheckedAt
      ? { expiresAt: m.sslExpiresAt?.toISOString() ?? null, issuer: m.sslIssuer, error: m.sslError, checkedAt: m.sslCheckedAt.toISOString() }
      : null,
    domain:
      m.domain && m.domainCheckedAt
        ? { name: m.domain, expiresAt: m.domainExpiresAt?.toISOString() ?? null, error: m.domainError, checkedAt: m.domainCheckedAt.toISOString() }
        : null,
    headerNames: Object.keys(monitorHeaders(m.requestHeaders)),
    hasBody: !!m.requestBody,
    remoteNote: m.lastRemoteNote,
    history: recent
      .reverse()
      .map((c) => ({
        status: c.status as MonitorStatus,
        latencyMs: c.latencyMs,
        checkedAt: c.checkedAt.toISOString(),
      })),
  };
}

/** Section payload for the wiki DTO: whether Monitors is on + the monitors. */
export interface WikiMonitorsSection {
  enabled: boolean;
  monitors: WikiMonitorDTO[];
  /** Open incidents, then those resolved in the last 30 days (max 20). */
  incidents: IncidentDTO[];
}

const INCIDENT_WINDOW_DAYS = 30;

const INCIDENT_INCLUDE = {
  monitor: { select: { name: true } },
  updates: { orderBy: { createdAt: "asc" } },
} as const satisfies Prisma.WikiMonitorIncidentInclude;

type IncidentRow = Prisma.WikiMonitorIncidentGetPayload<{ include: typeof INCIDENT_INCLUDE }>;

export function serializeIncident(i: IncidentRow): IncidentDTO {
  const updates = i.updates.map((u) => ({
    id: u.id,
    status: (isIncidentStatus(u.status) ? u.status : "investigating") as IncidentStatus,
    message: u.message,
    isPublic: u.isPublic,
    automatic: u.automatic,
    authorName: u.authorName,
    createdAt: u.createdAt.toISOString(),
  }));
  return {
    id: i.id,
    monitorId: i.monitorId,
    monitorName: i.monitor.name,
    kind: i.kind === "flaky" ? "flaky" : "down",
    title: i.title,
    startedAt: i.startedAt.toISOString(),
    resolvedAt: i.resolvedAt?.toISOString() ?? null,
    acknowledgedAt: i.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByName: i.acknowledgedByName,
    status: i.resolvedAt ? "resolved" : (updates[updates.length - 1]?.status ?? "investigating"),
    updates,
  };
}

/** A wiki's incidents for its Monitors section: every open one, then recent resolved ones. */
export async function loadWikiIncidents(wikiIds: string[]): Promise<IncidentDTO[]> {
  if (wikiIds.length === 0) return [];
  const rows = await prisma.wikiMonitorIncident.findMany({
    where: {
      wikiId: { in: wikiIds },
      OR: [{ resolvedAt: null }, { resolvedAt: { gte: daysAgo(INCIDENT_WINDOW_DAYS) } }],
    },
    orderBy: { startedAt: "desc" },
    take: 20 * wikiIds.length,
    include: INCIDENT_INCLUDE,
  });
  return sortIncidents(rows.map(serializeIncident));
}

export async function loadWikiMonitors(clientId: string): Promise<WikiMonitorsSection> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId },
    select: {
      id: true,
      monitorsEnabled: true,
      monitors: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
    },
  });
  if (!wiki) return { enabled: false, monitors: [], incidents: [] };
  const [monitors, incidents] = await Promise.all([
    buildMonitorDTOs(wiki.monitors),
    loadWikiIncidents([wiki.id]),
  ]);
  return { enabled: wiki.monitorsEnabled, monitors, incidents: incidents.slice(0, 20) };
}

// ─── CRUD ─────────────────────────────────────────────────────────────────────

async function ensureWiki(clientId: string): Promise<string> {
  const wiki = await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId },
    update: {},
    select: { id: true },
  });
  return wiki.id;
}

export interface MonitorInput {
  name: string;
  type: WikiMonitorType;
  target: string;
  method?: string;
  expectedStatus?: number | null;
  keyword?: string | null;
  degradedMs?: number | null;
  intervalMinutes?: number;
  enabled?: boolean;
  /** Which environment it watches (default production). */
  environment?: MonitorEnvironment;
  /** HEARTBEAT: minutes after the expected ping before it counts as missed. */
  graceMinutes?: number | null;
  /** Pause alerts until this time (null ends maintenance). */
  maintenanceUntil?: Date | null;
  maintenanceNote?: string | null;
  /** HTTP: extra headers. Undefined keeps what's saved; null or {} clears them. */
  requestHeaders?: Record<string, string> | null;
  /** HTTP: a request body for POST checks. Undefined keeps; null or "" clears. */
  requestBody?: string | null;
}

/**
 * What the browser and API callers send. Headers travel as "Name: value" text, which the route
 * parses (headersField) before it becomes MonitorInput.
 */
export type MonitorWireInput = Omit<MonitorInput, "requestHeaders" | "maintenanceUntil"> & {
  requestHeaders?: string | null;
  maintenanceUntil?: Date | string | null;
};

function storedHeaders(h: Record<string, string> | null | undefined): string | null {
  return h && Object.keys(h).length > 0 ? storeSecret(JSON.stringify(h)) : null;
}
function storedBody(b: string | null | undefined): string | null {
  return b && b.trim() ? storeSecret(b) : null;
}

/** Enable/disable the Monitors section for a wiki (the sidebar add/remove). */
export async function setWikiMonitorsEnabled(clientId: string, enabled: boolean): Promise<void> {
  const id = await ensureWiki(clientId);
  await prisma.clientWiki.update({ where: { id }, data: { monitorsEnabled: enabled } });
}

export async function createMonitor(clientId: string, input: MonitorInput): Promise<WikiMonitorDTO> {
  const wikiId = await ensureWiki(clientId);
  const max = await prisma.wikiMonitor.aggregate({ where: { wikiId }, _max: { sortOrder: true } });
  // A heartbeat has no target to fetch — its "target" is the URL the job calls.
  const token = input.type === "HEARTBEAT" ? randomBytes(18).toString("base64url") : null;
  const monitor = await prisma.wikiMonitor.create({
    data: {
      wikiId,
      name: input.name.trim(),
      type: input.type,
      target: token ? heartbeatPingUrl(token) : input.target.trim(),
      heartbeatToken: token,
      graceMinutes: input.graceMinutes ?? null,
      requestHeaders: input.type === "HTTP" ? storedHeaders(input.requestHeaders) : null,
      requestBody: input.type === "HTTP" ? storedBody(input.requestBody) : null,
      method: input.method?.trim() || "GET",
      expectedStatus: input.expectedStatus ?? null,
      keyword: input.keyword?.trim() || null,
      degradedMs: input.degradedMs ?? null,
      intervalMinutes: input.intervalMinutes ?? 5,
      enabled: input.enabled ?? true,
      environment: input.environment && isMonitorEnvironment(input.environment) ? input.environment : DEFAULT_MONITOR_ENVIRONMENT,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
    },
  });
  // Adding a monitor implies the section is on.
  await prisma.clientWiki.update({ where: { id: wikiId }, data: { monitorsEnabled: true } });
  // Best-effort immediate probe so the operator sees a status right away.
  await runMonitorCheck(monitor, { confirm: false }).catch(() => {});
  const fresh = await prisma.wikiMonitor.findUnique({ where: { id: monitor.id } });
  return buildMonitorDTO(fresh ?? monitor);
}

export async function updateMonitor(
  clientId: string,
  monitorId: string,
  input: Partial<MonitorInput>,
): Promise<WikiMonitorDTO | null> {
  const existing = await prisma.wikiMonitor.findFirst({
    where: { id: monitorId, wiki: { clientId } },
    select: { id: true, type: true },
  });
  if (!existing) return null;
  const updated = await prisma.wikiMonitor.update({
    where: { id: monitorId },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      // A heartbeat's type and ping URL are fixed — changing either would orphan the job's URL.
      ...(input.type !== undefined && existing.type !== "HEARTBEAT" && input.type !== "HEARTBEAT" ? { type: input.type } : {}),
      // A blank target is "leave it": a heartbeat's form sends one, and its URL is fixed anyway.
      ...(input.target !== undefined && input.target.trim() && existing.type !== "HEARTBEAT" ? { target: input.target.trim() } : {}),
      ...(input.method !== undefined ? { method: input.method.trim() || "GET" } : {}),
      ...(input.expectedStatus !== undefined ? { expectedStatus: input.expectedStatus } : {}),
      ...(input.keyword !== undefined ? { keyword: input.keyword?.trim() || null } : {}),
      ...(input.degradedMs !== undefined ? { degradedMs: input.degradedMs } : {}),
      ...(input.intervalMinutes !== undefined ? { intervalMinutes: input.intervalMinutes } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.environment !== undefined && isMonitorEnvironment(input.environment) ? { environment: input.environment } : {}),
      ...(input.graceMinutes !== undefined ? { graceMinutes: input.graceMinutes } : {}),
      ...(input.maintenanceUntil !== undefined ? { maintenanceUntil: input.maintenanceUntil } : {}),
      ...(input.maintenanceNote !== undefined ? { maintenanceNote: input.maintenanceNote?.trim() || null } : {}),
      ...(input.requestHeaders !== undefined ? { requestHeaders: storedHeaders(input.requestHeaders) } : {}),
      ...(input.requestBody !== undefined ? { requestBody: storedBody(input.requestBody) } : {}),
    },
  });
  return buildMonitorDTO(updated);
}

export async function deleteMonitor(clientId: string, monitorId: string): Promise<boolean> {
  const res = await prisma.wikiMonitor.deleteMany({
    where: { id: monitorId, wiki: { clientId } },
  });
  return res.count > 0;
}

/** Run a monitor now (manual "Check now"), scoped to the client. */
export async function checkMonitorNow(clientId: string, monitorId: string): Promise<WikiMonitorDTO | null> {
  const monitor = await prisma.wikiMonitor.findFirst({ where: { id: monitorId, wiki: { clientId } } });
  if (!monitor) return null;
  await runMonitorCheck(monitor, { confirm: false });
  const fresh = await prisma.wikiMonitor.findUnique({ where: { id: monitorId } });
  return fresh ? buildMonitorDTO(fresh) : null;
}

/** Monitors worth adding — the client's Platform URLs that nothing is watching yet. */
export async function loadMonitorSuggestions(clientId: string): Promise<MonitorSuggestion[]> {
  const [platforms, wiki] = await Promise.all([
    prisma.clientPlatform.findMany({
      where: { clientId },
      orderBy: { createdAt: "asc" },
      // URL and name only — never logins or notes.
      select: { name: true, url: true },
    }),
    prisma.clientWiki.findUnique({
      where: { clientId },
      select: { monitors: { select: { target: true } } },
    }),
  ]);
  return suggestMonitors(platforms, wiki?.monitors.map((m) => m.target) ?? []);
}

// ─── Probing ────────────────────────────────────────────────────────────────

/**
 * Probe one monitor, persist the check, update its state, and alert on an outage or recovery.
 *
 * `confirm` (on for scheduled checks): a FIRST failure is re-checked after CONFIRM_AFTER_MS in
 * the same run, so an outage is confirmed — and alerted — in seconds, not on the next run.
 * Off for "Check now" and a just-added monitor, which a person is waiting on.
 */
export async function runMonitorCheck(monitor: WikiMonitor, opts: { confirm?: boolean } = { confirm: true }): Promise<void> {
  const local = await runProbe(monitor);
  // A failure from Foundry's own server is checked again from a second location before it
  // counts: only-we-can't-reach-it is a network problem, not an outage (combineLocations).
  const remote = local.status === "DOWN" ? await remoteProbe(monitor) : null;
  const result = combineLocations(local, remote);
  const now = new Date();
  // The checks before this one, since the last alert cleared — the "3 of the last 6" window.
  // Filtered by alertClearedAt so an outage already reported and recovered isn't re-counted.
  const recent = await prisma.wikiMonitorCheck.findMany({
    where: {
      monitorId: monitor.id,
      ...(monitor.alertClearedAt ? { checkedAt: { gt: monitor.alertClearedAt } } : {}),
    },
    orderBy: { checkedAt: "desc" },
    take: WINDOW - 1,
    select: { status: true },
  });
  const decision = nextAlertState(
    {
      failStreak: monitor.failStreak,
      downSince: monitor.downSince,
      alertedDownAt: monitor.alertedDownAt,
      alertKind: monitor.alertKind === "down" || monitor.alertKind === "flaky" ? monitor.alertKind : null,
      alertClearedAt: monitor.alertClearedAt,
      streakSince: monitor.streakSince,
    },
    result.status as ProbeStatus,
    now,
    recent.reverse().map((c) => c.status as ProbeStatus),
  );
  // Planned work: checks still run and are recorded, but nothing is announced and no outage
  // builds up — the alert state stays as it was, and the streak starts again when it ends.
  const maintenance = inMaintenance(monitor, now);
  const state = maintenance
    ? {
        failStreak: 0,
        downSince: null,
        alertedDownAt: monitor.alertedDownAt,
        alertKind: monitor.alertKind,
        alertClearedAt: monitor.alertClearedAt,
        streakSince: null,
      }
    : decision.state;
  const alert = maintenance ? null : decision.alert;
  await prisma.$transaction([
    prisma.wikiMonitorCheck.create({
      data: {
        monitorId: monitor.id,
        status: result.status as WikiMonitorStatus,
        latencyMs: result.latencyMs,
        statusCode: result.statusCode,
        error: result.error,
      },
    }),
    prisma.wikiMonitor.update({
      where: { id: monitor.id },
      data: {
        lastStatus: result.status as WikiMonitorStatus,
        lastCheckedAt: now,
        lastLatencyMs: result.latencyMs,
        lastStatusCode: result.statusCode,
        lastError: result.error,
        failStreak: state.failStreak,
        downSince: state.downSince,
        alertedDownAt: state.alertedDownAt,
        alertKind: state.alertKind,
        alertClearedAt: state.alertClearedAt,
        streakSince: state.streakSince ?? null,
        // Checked again, so the watchdog may speak up again if checks ever stop.
        staleAlertedAt: null,
        lastRemoteNote: result.note,
      },
    }),
  ]);
  if (alert) {
    await recordIncident(monitor, alert, result.error, now).catch((err) =>
      console.error("[wiki-monitors] could not record incident", err),
    );
    await sendMonitorAlert(monitor, alert, { statusCode: result.statusCode, error: result.error }, now);
  }

  if (!maintenance && opts.confirm && shouldConfirm(result.status as ProbeStatus, decision.state)) {
    await new Promise((r) => setTimeout(r, CONFIRM_AFTER_MS));
    const fresh = await prisma.wikiMonitor.findUnique({ where: { id: monitor.id } });
    if (fresh?.enabled) await runMonitorCheck(fresh, { confirm: false });
  }
}

/** Who and where to tell: the monitor's client, for the message and the link back. */
async function monitorOwner(wikiId: string) {
  const wiki = await prisma.clientWiki.findUnique({
    where: { id: wikiId },
    select: { client: { select: { name: true, slug: true, workspaceId: true } } },
  });
  return wiki?.client ?? null;
}

function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");
}

/** Every alert's button — GitHub Status's "View all updates" — opens the all-clients board. */
async function allMonitorsButton(workspaceId: string) {
  return { label: "View all monitors", url: `${appBaseUrl()}${await allMonitorsPath(workspaceId)}` };
}

/** Every monitor on the wiki with its status as of now — the post's services list. */
async function serviceRows(wikiId: string): Promise<ServiceRow[]> {
  const now = new Date();
  const monitors = await prisma.wikiMonitor.findMany({
    where: { wikiId, enabled: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { name: true, environment: true, lastStatus: true, alertKind: true, enabled: true, lastCheckedAt: true, createdAt: true, intervalMinutes: true },
  });
  return monitors.map((m) => ({
    name: nameWithEnvironment(m.name, m.environment),
    state: isStale(m, now)
      ? "stale"
      : m.lastStatus === "DOWN"
        ? "down"
        : m.alertKind === "flaky"
          ? "flaky"
          : m.lastStatus === "DEGRADED"
            ? "slow"
            : "up",
  }));
}

async function sendMonitorAlert(
  monitor: WikiMonitor,
  alert: NonNullable<ReturnType<typeof nextAlertState>["alert"]>,
  detail: { statusCode: number | null; error: string | null },
  /** When this check was made: the time stored as its `alertedDownAt`. */
  at: Date,
): Promise<void> {
  try {
    const client = await monitorOwner(monitor.wikiId);
    if (!client) return;
    // One post per client, not per service: a second service going down minutes after the first
    // is already in that post's list, and "back" is said once, when the whole client is back.
    // Grouped within the same environment: a staging box that went down first must not carry
    // production's outage under its headline.
    const siblings = await prisma.wikiMonitor.findMany({
      where: { wikiId: monitor.wikiId, enabled: true, environment: monitor.environment, id: { not: monitor.id } },
      select: { id: true, alertKind: true, alertedDownAt: true },
    });
    if (!shouldPostAlert(alert.kind, siblings, at, monitor.id)) return;
    const { title, body } = alertMessage(
      { clientName: client.name, monitorName: nameWithEnvironment(monitor.name, monitor.environment), target: monitor.target },
      alert,
      { ...detail, now: new Date() },
    );
    const actionUrl = `/app/portal/${client.slug}/wiki#monitors`;
    dispatchNotification({
      event: "clients.monitor_alert",
      workspaceId: client.workspaceId,
      title,
      body,
      actionUrl,
      target: { kind: "admins" },
      groupKey: `clients.monitor_alert:${monitor.id}`,
      count: 1,
      // For you only when production is down or degraded; staging and "back" go to Monitoring (§285).
      metadata: { urgent: (alert.kind === "down" || alert.kind === "flaky") && isClientVisibleEnvironment(monitor.environment) },
      // Only production is on fire for someone. Staging and the rest still record the incident
      // and tell admins in Foundry, but never post to the channel (Dan, Nov 2026).
      skipSlack: !isClientVisibleEnvironment(monitor.environment),
      slackBlocks: alertBlocks({
        heading: incidentHeading(alert.kind),
        // The emoji leads the plain-text title (notifications, push); the post has its own
        // status line, so the linked title drops it — as GitHub Status's does.
        title: title.replace(/^\S+\s+/, ""),
        url: `${appBaseUrl()}${actionUrl}`,
        description: body,
        services: await serviceRows(monitor.wikiId),
        footer: `Foundry uptime monitoring · posted after ${ALERT_AFTER_MINUTES} minutes down · production only`,
        button: await allMonitorsButton(client.workspaceId),
      }),
    });
  } catch (err) {
    // An alert that fails to send must never break the check that found the outage.
    console.error("[wiki-monitors] could not send alert", err);
  }
}

/**
 * The watchdog for the failure a check can never report: checks not running at all. Called
 * from the every-minute `jobs` worker — a different cron from the one it watches, so the two
 * cannot stop together. Says so ONCE per stale monitor (`staleAlertedAt`), grouped per
 * workspace; the next successful check clears the latch.
 */
export async function checkMonitorsWatchdog(now: Date = new Date()): Promise<{ stale: number }> {
  const candidates = await prisma.wikiMonitor.findMany({
    // §368: a suspended business's monitors are not checked (runDueMonitors), so they would
    // all look stale — and the watchdog must not tell that business its checks have stopped.
    where: { enabled: true, staleAlertedAt: null, wiki: { client: { workspace: ACTIVE_WORKSPACE } } },
    select: {
      id: true,
      name: true,
      environment: true,
      enabled: true,
      lastCheckedAt: true,
      createdAt: true,
      intervalMinutes: true,
      wiki: { select: { client: { select: { name: true, slug: true, workspaceId: true } } } },
    },
  });
  const stale = candidates.filter((m) => isStale(m, now));
  if (stale.length === 0) return { stale: 0 };

  const byWorkspace = new Map<string, typeof stale>();
  for (const m of stale) {
    const ws = m.wiki.client.workspaceId;
    byWorkspace.set(ws, [...(byWorkspace.get(ws) ?? []), m]);
  }
  for (const [workspaceId, list] of byWorkspace) {
    const { title, body } = staleMessage(
      list.map((m) => ({ clientName: m.wiki.client.name, monitorName: nameWithEnvironment(m.name, m.environment), lastCheckedAt: m.lastCheckedAt })),
      now,
    );
    const actionUrl = `/app/portal/${list[0].wiki.client.slug}/wiki#monitors`;
    try {
      dispatchNotification({
        event: "clients.monitor_alert",
        workspaceId,
        title,
        body,
        actionUrl,
        // Checks that stopped are the platform's problem, not a site down: Monitoring (§285).
        metadata: { urgent: false },
        slackBlocks: alertBlocks({
          heading: incidentHeading("stalled"),
          title: title.replace(/^\S+\s+/, ""),
          url: `${appBaseUrl()}${actionUrl}`,
          description:
            "These monitors have not been checked recently, so their status can't be trusted. The wiki-monitors job may have stopped.",
          services: list.map((m) => ({ name: `${m.wiki.client.name} — ${nameWithEnvironment(m.name, m.environment)}`, state: "stale" as const })),
          footer: "Foundry uptime monitoring · watchdog",
          button: await allMonitorsButton(workspaceId),
        }),
        target: { kind: "admins" },
        groupKey: "clients.monitor_alert:stale",
        count: list.length,
      });
    } catch (err) {
      console.error("[wiki-monitors] could not send watchdog alert", err);
    }
  }
  await prisma.wikiMonitor.updateMany({
    where: { id: { in: stale.map((m) => m.id) } },
    data: { staleAlertedAt: now },
  });
  return { stale: stale.length };
}

/**
 * Cron entry point: probe every enabled monitor that's due (interval elapsed
 * since its last check), in small concurrent batches, then prune old history.
 */
/**
 * Pruning old checks used to run on every call, and the cron calls every minute. The delete
 * filters on `checkedAt` alone, which the `[monitorId, checkedAt]` index can't serve, so every
 * minute it read all 30 days of rows (§430; `@@index([checkedAt])` now serves it too). Once an
 * hour per process is plenty for a 30-day retention.
 */
const PRUNE_EVERY_MS = 60 * 60 * 1000;
let lastPrunedAt = 0;

export function pruneDue(now: number): boolean {
  return now - lastPrunedAt >= PRUNE_EVERY_MS;
}

/** Tests only: forget the last prune. */
export function resetPruneClockForTest(): void {
  lastPrunedAt = 0;
}

export async function runDueMonitors(
  opts: { workspaceId?: string; prune?: boolean } = {},
): Promise<{ checked: number; pruned: number }> {
  const now = Date.now();
  const due = (
    await prisma.wikiMonitor.findMany({
      // `workspaceId`: the Monitors page's Refresh runs only its own workspace's checks.
      // §368: a suspended business's monitors are not checked.
      where: {
        enabled: true,
        wiki: { client: { workspace: ACTIVE_WORKSPACE, ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}) } },
      },
      orderBy: { lastCheckedAt: "asc" },
    })
  ).filter(
    // Every minute while failing, its own interval otherwise (checkEveryMs). The cron runs
    // every minute so a failing monitor is actually picked up that often.
    (m) =>
      m.type === "HEARTBEAT"
        ? // No network — checked on its interval and again the minute a ping is overdue.
          heartbeatCheckDue(m, new Date(now)) || (m.failStreak > 0 && now - (m.lastCheckedAt?.getTime() ?? 0) >= checkEveryMs(m) - CHECK_SLACK_MS)
        : !m.lastCheckedAt || now - m.lastCheckedAt.getTime() >= checkEveryMs(m) - CHECK_SLACK_MS,
  );

  const BATCH = 5;
  let checked = 0;
  for (let i = 0; i < due.length; i += BATCH) {
    await Promise.all(
      due.slice(i, i + BATCH).map(async (m) => {
        if (!(await claimMonitor(m))) return;
        checked += 1;
        await runMonitorCheck(m).catch(async (err) => {
          console.error("[wiki-monitors] check failed", m.id, err);
          await releaseMonitorClaim(m);
        });
      }),
    );
  }

  if (opts.prune === false || !pruneDue(now)) return { checked, pruned: 0 };
  lastPrunedAt = now;
  const pruned = await prisma.wikiMonitorCheck.deleteMany({
    where: { checkedAt: { lt: daysAgo(RETENTION_DAYS) } },
  });

  return { checked, pruned: pruned.count };
}

/**
 * The cron runs every minute and nothing stops a slow run overlapping the next one. Two runs
 * holding the same monitor would each probe it with the same stale failStreak/alertedDownAt,
 * writing two check rows and sending the "down" alert (and opening the incident) twice.
 *
 * So each run claims a monitor before probing it: a conditional write of lastCheckedAt, matched
 * on the value this run read. Only one run's write can match; the other sees count 0 and skips.
 * lastCheckedAt is the right column because it is exactly what makes a monitor "due" — once
 * claimed, the other run would not have picked it anyway — and runMonitorCheck overwrites it
 * with the real check time moments later, so its meaning ("when last checked") is unchanged.
 */
const claimedAt = new WeakMap<WikiMonitor, Date>();

async function claimMonitor(m: WikiMonitor): Promise<boolean> {
  const at = new Date();
  const { count } = await prisma.wikiMonitor.updateMany({
    where: { id: m.id, lastCheckedAt: m.lastCheckedAt },
    data: { lastCheckedAt: at },
  });
  if (count === 1) claimedAt.set(m, at);
  return count === 1;
}

/**
 * A check that threw wrote no result, so put lastCheckedAt back to what it was. Otherwise the
 * claim would make a monitor whose checks keep failing look freshly checked, and the watchdog
 * (checkMonitorsWatchdog) would never say its checks have stopped. Only if it is still our claim.
 */
async function releaseMonitorClaim(m: WikiMonitor): Promise<void> {
  const at = claimedAt.get(m);
  if (!at) return;
  await prisma.wikiMonitor
    .updateMany({ where: { id: m.id, lastCheckedAt: at }, data: { lastCheckedAt: m.lastCheckedAt } })
    .catch((err) => console.error("[wiki-monitors] could not release claim", m.id, err));
}

/**
 * A job pinged its heartbeat URL. Records the ping, then checks the monitor straight away so
 * a recovery (or a reported failure) is announced now, not on the next scheduled run.
 * Returns false for an unknown token or a paused monitor.
 */
export async function recordHeartbeatPing(token: string, ok: boolean): Promise<boolean> {
  if (!token || token.length > 64) return false;
  const monitor = await prisma.wikiMonitor.findFirst({ where: { heartbeatToken: token } });
  if (!monitor || monitor.type !== "HEARTBEAT" || !monitor.enabled) return false;
  const fresh = await prisma.wikiMonitor.update({
    where: { id: monitor.id },
    data: { lastPingAt: new Date(), lastPingOk: ok },
  });
  await runMonitorCheck(fresh, { confirm: false });
  return true;
}


// ─── Incidents ───────────────────────────────────────────────────────────────

/** Open an incident when an alert fires, or resolve the open one when it recovers. */
async function recordIncident(
  monitor: WikiMonitor,
  alert: NonNullable<ReturnType<typeof nextAlertState>["alert"]>,
  error: string | null,
  now: Date,
): Promise<void> {
  const change = incidentChangeFor(alert, nameWithEnvironment(monitor.name, monitor.environment), error);
  if (!change) return;
  const open = await prisma.wikiMonitorIncident.findFirst({
    where: { monitorId: monitor.id, resolvedAt: null },
    orderBy: { startedAt: "desc" },
  });
  if ("open" in change) {
    if (!open) {
      await prisma.wikiMonitorIncident.create({
        data: {
          wikiId: monitor.wikiId,
          monitorId: monitor.id,
          kind: change.open.kind,
          title: change.open.title,
          startedAt: "since" in alert ? alert.since : now,
          updates: { create: { status: "investigating", message: change.open.message, automatic: true } },
        },
      });
    } else if (open.kind === "flaky" && change.open.kind === "down") {
      // Unstable became down: the same outage, worse.
      await prisma.wikiMonitorIncident.update({
        where: { id: open.id },
        data: {
          kind: "down",
          title: change.open.title,
          updates: { create: { status: "investigating", message: change.open.message, automatic: true } },
        },
      });
    }
    return;
  }
  if (open) {
    await prisma.wikiMonitorIncident.update({
      where: { id: open.id },
      data: {
        resolvedAt: now,
        updates: { create: { status: "resolved", message: change.resolve.message, automatic: true } },
      },
    });
  }
}

async function incidentForClient(clientId: string, incidentId: string) {
  return prisma.wikiMonitorIncident.findFirst({
    where: { id: incidentId, monitor: { wiki: { clientId } } },
    include: INCIDENT_INCLUDE,
  });
}

/** Someone has picked it up. Idempotent: the first person to acknowledge is the one recorded. */
export async function acknowledgeIncident(
  clientId: string,
  incidentId: string,
  by: { userId: string; name: string },
): Promise<IncidentDTO | null> {
  const found = await incidentForClient(clientId, incidentId);
  if (!found) return null;
  if (!found.acknowledgedAt) {
    await prisma.wikiMonitorIncident.updateMany({
      where: { id: incidentId, acknowledgedAt: null },
      data: { acknowledgedAt: new Date(), acknowledgedById: by.userId, acknowledgedByName: by.name },
    });
  }
  const fresh = await incidentForClient(clientId, incidentId);
  return fresh ? serializeIncident(fresh) : null;
}

/**
 * A person's update. "resolved" closes the incident; any other status on a closed incident
 * reopens it. Posting also acknowledges, since someone is clearly on it.
 */
export async function addIncidentUpdate(
  clientId: string,
  incidentId: string,
  input: { status: IncidentStatus; message: string; isPublic: boolean },
  by: { userId: string; name: string },
): Promise<IncidentDTO | null> {
  const found = await incidentForClient(clientId, incidentId);
  if (!found) return null;
  const now = new Date();
  await prisma.wikiMonitorIncident.update({
    where: { id: incidentId },
    data: {
      resolvedAt: input.status === "resolved" ? (found.resolvedAt ?? now) : null,
      ...(found.acknowledgedAt ? {} : { acknowledgedAt: now, acknowledgedById: by.userId, acknowledgedByName: by.name }),
      updates: {
        create: { status: input.status, message: input.message.trim(), isPublic: input.isPublic, authorName: by.name },
      },
    },
  });
  const fresh = await incidentForClient(clientId, incidentId);
  return fresh ? serializeIncident(fresh) : null;
}
