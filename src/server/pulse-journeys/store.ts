/**
 * Journeys and their runs in the database: who may see one, what is saved, and running it.
 *
 * Who may see a journey is the scan rule exactly (canViewPulseScan): everyone's, if you see every
 * client; otherwise your clients', or one you made. Anything else reads as not found.
 */
import { Prisma, type PulseJourney } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/encryption";
import { decodeTargetKey, targetKey } from "@/lib/pulse-projects";
import { detectStoreTarget } from "@/lib/pulse-store-url";
import {
  KEEP_RUNS, MAX_JOURNEYS_PER_PROJECT, MAX_SECRETS, journeyProblems,
  type JourneyRecord, type JourneyRunDetail, type JourneyRunSummary, type JourneyStep, type JourneyStepResult, type RunStatus, type RunTrigger,
} from "@/lib/pulse-journeys/steps";
import { suggestJourneys, type JourneyDraft } from "@/lib/pulse-journeys/templates";
import { canSeeAllClients, type EffectiveUser } from "@/server/auth/effective-user";
import { getProjectScans, requireScanAccess } from "@/server/pulse";
import { assertScannableUrl } from "@/server/pulse-lite/url-guard";
import { assignedClientIds } from "@/server/tasks";
import { requestWorkspaceId } from "@/server/workspaces/scope";
import { withBrowserSlot } from "./browser-slot";
import { NO_TURN } from "./due";
import { sameSite } from "./origins";
import { lookAround, runJourney, type JourneyOutcome } from "./runner";
import type { CreateJourneyInput, UpdateJourneyInput } from "./schema";

/** An error whose message is written for the person, with the status the route answers. */
export class JourneyError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
const notFound = () => new JourneyError("Journey not found.", 404);

// ── Who is asking ────────────────────────────────────────────────────────────

export interface JourneyScope {
  workspaceId: string;
  userId: string | null;
  /** Null: every client. */
  clientIds: string[] | null;
}

/** What this caller may see. Every function below takes it, so none can be called without asking. */
export async function journeyScope(user: EffectiveUser | null): Promise<JourneyScope> {
  return {
    workspaceId: await requestWorkspaceId(user),
    userId: user?.id ?? null,
    clientIds: user && !canSeeAllClients(user) ? await assignedClientIds(user) : null,
  };
}

function visible(scope: JourneyScope): Prisma.PulseJourneyWhereInput {
  if (scope.clientIds === null) return { workspaceId: scope.workspaceId };
  return { workspaceId: scope.workspaceId, OR: [{ clientId: { in: scope.clientIds } }, ...(scope.userId ? [{ createdById: scope.userId }] : [])] };
}

async function requireJourney(scope: JourneyScope, id: string): Promise<PulseJourney> {
  const row = await prisma.pulseJourney.findFirst({ where: { ...visible(scope), id } });
  if (!row) throw notFound();
  return row;
}

/** The project the caller can see, and the website address its journeys start from (null for a repo or an app). */
async function requireProject(scope: JourneyScope, slug: string): Promise<{ key: string; clientId: string | null; baseUrl: string | null; homePath: string }> {
  const key = decodeTargetKey(slug);
  const found = key ? await getProjectScans(scope.workspaceId, key, { clientIds: scope.clientIds, triggeredByUserId: scope.clientIds ? scope.userId : null }) : null;
  if (!key || !found) throw new JourneyError("Project not found.", 404);
  const raw = found.scans.find((s) => s.inputUrl)?.inputUrl ?? null;
  let base: URL | null = null;
  try {
    base = raw && !detectStoreTarget(raw) ? new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : null;
  } catch {
    base = null;
  }
  return { key, clientId: found.project.clientId, baseUrl: base?.origin ?? null, homePath: base ? `${base.pathname}${base.search}` : "/" };
}

async function resolveBaseUrl(given: string | undefined, project: { baseUrl: string | null }): Promise<string> {
  const raw = given || project.baseUrl;
  if (!raw) throw new JourneyError("Add the website address to walk through. This project was scanned from its code, so Pulse doesn't know it.");
  const { url } = await assertScannableUrl(raw);
  if (project.baseUrl && !sameSite(project.baseUrl, url)) throw new JourneyError(`The address has to be on ${new URL(project.baseUrl).host}, the site this project is about.`);
  return new URL(url).origin;
}

// ── Secrets ──────────────────────────────────────────────────────────────────

/** Can this server encrypt? Without its key, nothing secret is ever saved. */
export function secretsAvailable(): boolean {
  try {
    encrypt("check");
    return true;
  } catch {
    return false;
  }
}

function readSecrets(stored: string | null): Record<string, string> {
  if (!stored) return {};
  const parsed: unknown = JSON.parse(decrypt(stored));
  return Object.fromEntries(Object.entries((parsed ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

function writeSecrets(current: string | null, change: Record<string, string | null> | undefined): { secretsEncrypted: string | null; secretNames: string[] } | null {
  if (!change || Object.keys(change).length === 0) return null;
  if (!secretsAvailable()) throw new JourneyError("Secrets can't be saved yet: this server has no encryption key, so Pulse would have to store them readable. Ask whoever runs Foundry to set ENCRYPTION_KEY.", 409);
  let all: Record<string, string>;
  try {
    all = readSecrets(current);
  } catch {
    all = {}; // saved under a key this server no longer has: unreadable, so replaced
  }
  for (const [name, value] of Object.entries(change)) {
    if (value === null) delete all[name];
    else all[name] = value;
  }
  const names = Object.keys(all);
  if (names.length > MAX_SECRETS) throw new JourneyError(`Up to ${MAX_SECRETS} saved secrets.`);
  return { secretsEncrypted: names.length ? encrypt(JSON.stringify(all)) : null, secretNames: names };
}

// ── Reading ──────────────────────────────────────────────────────────────────

const RUN_SUMMARY = { id: true, status: true, trigger: true, startedAt: true, durationMs: true, failedStep: true, message: true } as const satisfies Prisma.PulseJourneyRunSelect;
type RunSummaryRow = Prisma.PulseJourneyRunGetPayload<{ select: typeof RUN_SUMMARY }>;

/** A run still "running" after this long lost its server (a deploy, a crash). */
const LOST_AFTER_MS = 10 * 60_000;
const LOST = "Pulse restarted while this was running, so it wasn't checked.";

function runSummary(r: RunSummaryRow): JourneyRunSummary {
  const lost = r.status === "RUNNING" && Date.now() - r.startedAt.getTime() > LOST_AFTER_MS;
  return {
    id: r.id, status: lost ? "COULD_NOT_RUN" : (r.status as RunStatus), trigger: r.trigger as RunTrigger, startedAt: r.startedAt.toISOString(),
    durationMs: r.durationMs, failedStep: r.failedStep, message: lost ? LOST : r.message,
  };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const listOf = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

function record(j: PulseJourney & { runs?: RunSummaryRow[] }): JourneyRecord {
  return {
    id: j.id, name: j.name, baseUrl: j.baseUrl, targetKey: j.targetKey, steps: listOf<JourneyStep>(j.steps),
    viewport: j.viewport === "PHONE" ? "PHONE" : "DESKTOP", frequency: j.frequency as JourneyRecord["frequency"], isActive: j.isActive,
    notifyOnBreak: j.notifyOnBreak, notifyOnRecovery: j.notifyOnRecovery, secretNames: strings(j.secretNames),
    lastStatus: j.lastStatus as RunStatus | null, lastRunAt: j.lastRunAt?.toISOString() ?? null, lastPassedAt: j.lastPassedAt?.toISOString() ?? null, alertedAt: j.alertedAt?.toISOString() ?? null,
    runs: (j.runs ?? []).map(runSummary),
  };
}

const withRuns = { runs: { select: RUN_SUMMARY, orderBy: { startedAt: "desc" as const }, take: KEEP_RUNS } } satisfies Prisma.PulseJourneyInclude;

async function listByKey(scope: JourneyScope, key: string): Promise<JourneyRecord[]> {
  const rows = await prisma.pulseJourney.findMany({ where: { ...visible(scope), targetKey: key }, include: withRuns, orderBy: { createdAt: "asc" } });
  return rows.map(record);
}

export async function listJourneys(scope: JourneyScope, slug: string): Promise<{ journeys: JourneyRecord[]; baseUrl: string | null; secretsAvailable: boolean }> {
  const project = await requireProject(scope, slug);
  return { journeys: await listByKey(scope, project.key), baseUrl: project.baseUrl, secretsAvailable: secretsAvailable() };
}

/** The journeys of the project one scan belongs to, for the scan page. */
export async function listJourneysForScan(request: Request, scope: JourneyScope, scanId: string): Promise<{ journeys: JourneyRecord[] }> {
  await requireScanAccess(request, scanId);
  const scan = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId: scope.workspaceId }, select: { inputUrl: true, inputGithubRepo: true, inputType: true, projectName: true } });
  if (!scan) throw new JourneyError("Scan not found.", 404);
  return { journeys: await listByKey(scope, targetKey(scan)) };
}

export async function getJourney(scope: JourneyScope, id: string): Promise<JourneyRecord> {
  const row = await prisma.pulseJourney.findFirst({ where: { ...visible(scope), id }, include: withRuns });
  if (!row) throw notFound();
  return record(row);
}

export async function getRun(scope: JourneyScope, journeyId: string, runId: string): Promise<JourneyRunDetail> {
  await requireJourney(scope, journeyId);
  const [r, shots] = await Promise.all([
    prisma.pulseJourneyRun.findFirst({ where: { id: runId, journeyId }, omit: { failureShot: true, endShot: true } }),
    prisma.$queryRaw<{ failure: boolean; ended: boolean }[]>`SELECT "failureShot" IS NOT NULL AS failure, "endShot" IS NOT NULL AS ended FROM "PulseJourneyRun" WHERE id = ${runId} AND "journeyId" = ${journeyId}`,
  ]);
  if (!r) throw new JourneyError("Run not found.", 404);
  return {
    ...runSummary(r), journeyId, viewport: r.viewport === "PHONE" ? "PHONE" : "DESKTOP", steps: listOf(r.stepResults), consoleErrors: listOf(r.consoleErrors), failedRequests: listOf(r.failedRequests),
    finalUrl: r.finalUrl, hasFailureShot: shots[0]?.failure ?? false, hasEndShot: shots[0]?.ended ?? false,
  };
}

export async function getShot(scope: JourneyScope, journeyId: string, runId: string, which: "failure" | "end"): Promise<Uint8Array> {
  await requireJourney(scope, journeyId);
  const r = await prisma.pulseJourneyRun.findFirst({ where: { id: runId, journeyId }, select: { failureShot: which === "failure", endShot: which === "end" } });
  const bytes = which === "failure" ? r?.failureShot : r?.endShot;
  if (!bytes) throw new JourneyError("There is no screenshot for this run.", 404);
  return bytes;
}

// ── Writing ──────────────────────────────────────────────────────────────────

function assertSteps(steps: readonly JourneyStep[], names: readonly string[]): void {
  // A step may name a secret not saved yet: the journey is kept, and the editor and the run say what is missing.
  const wanted = steps.flatMap((s) => (s.kind === "secret" && s.secret ? [s.secret] : []));
  const problem = journeyProblems(steps, [...names, ...wanted])[0];
  if (problem) throw new JourneyError(problem.step ? `Step ${problem.step}: ${problem.problem}` : problem.problem);
}

export async function createJourney(scope: JourneyScope, input: CreateJourneyInput): Promise<JourneyRecord> {
  const project = await requireProject(scope, input.project);
  const baseUrl = await resolveBaseUrl(input.baseUrl, project);
  if ((await prisma.pulseJourney.count({ where: { workspaceId: scope.workspaceId, targetKey: project.key } })) >= MAX_JOURNEYS_PER_PROJECT) throw new JourneyError(`A project can have up to ${MAX_JOURNEYS_PER_PROJECT} journeys.`);
  const secrets = writeSecrets(null, input.secrets);
  assertSteps(input.steps, secrets?.secretNames ?? []);
  const row = await prisma.pulseJourney.create({
    data: {
      workspaceId: scope.workspaceId, clientId: project.clientId, createdById: scope.userId, targetKey: project.key, baseUrl, name: input.name,
      steps: input.steps as unknown as Prisma.InputJsonValue, viewport: input.viewport ?? "DESKTOP", frequency: input.frequency ?? "OFF",
      notifyOnBreak: input.notifyOnBreak ?? true, notifyOnRecovery: input.notifyOnRecovery ?? true, ...(secrets ?? {}),
    },
  });
  return record(row);
}

export async function updateJourney(scope: JourneyScope, id: string, input: UpdateJourneyInput): Promise<JourneyRecord> {
  const row = await requireJourney(scope, id);
  const data: Prisma.PulseJourneyUpdateInput = {};
  let stored = row.secretsEncrypted;
  let names = strings(row.secretNames);
  if (input.baseUrl && input.baseUrl !== row.baseUrl) {
    const site = /^url:/.test(row.targetKey) ? row.baseUrl : null;
    data.baseUrl = await resolveBaseUrl(input.baseUrl, { baseUrl: site });
    // A secret was saved for one site. Pointing the journey at another must not carry it there.
    if (!sameSite(row.baseUrl, data.baseUrl)) { stored = null; names = []; data.secretsEncrypted = null; data.secretNames = []; }
  }
  const secrets = writeSecrets(stored, input.secrets);
  if (secrets) { data.secretsEncrypted = secrets.secretsEncrypted; data.secretNames = secrets.secretNames; names = secrets.secretNames; }
  if (input.steps) {
    assertSteps(input.steps, names);
    data.steps = input.steps as unknown as Prisma.InputJsonValue;
  }
  // Changed steps are a new journey as far as "it was working" goes: it has to pass again before it can break.
  if ((input.steps && JSON.stringify(input.steps) !== JSON.stringify(row.steps)) || data.baseUrl || (input.viewport && input.viewport !== row.viewport)) { data.lastPassedAt = null; data.alertedAt = null; data.lastStatus = null; }
  for (const k of ["name", "viewport", "frequency", "isActive", "notifyOnBreak", "notifyOnRecovery"] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  await prisma.pulseJourney.update({ where: { id: row.id }, data });
  return getJourney(scope, id);
}

export async function deleteJourney(scope: JourneyScope, id: string): Promise<void> {
  const row = await requireJourney(scope, id);
  await prisma.pulseJourney.deleteMany({ where: { id: row.id, workspaceId: scope.workspaceId } });
}

export async function suggestForProject(scope: JourneyScope, slug: string, givenUrl?: string): Promise<{ suggestions: JourneyDraft[]; problem: string | null; baseUrl: string }> {
  const project = await requireProject(scope, slug);
  const baseUrl = await resolveBaseUrl(givenUrl, project);
  const seen = await withBrowserSlot(() => lookAround(baseUrl, project.baseUrl ? project.homePath : "/"), 45_000);
  if (!seen) throw new JourneyError("Pulse's browser is busy with other journeys. Try again in a minute.", 503);
  if ("problem" in seen) return { suggestions: [], problem: seen.problem, baseUrl };
  return { suggestions: suggestJourneys(seen.input), problem: null, baseUrl };
}

// ── Running ──────────────────────────────────────────────────────────────────

/** Makes the run row. A second press while one is under way joins it rather than starting another. */
export async function beginRun(scope: JourneyScope, journeyId: string, scanId?: string | null): Promise<{ runId: string; started: boolean }> {
  const journey = await requireJourney(scope, journeyId);
  const running = await prisma.pulseJourneyRun.findFirst({ where: { journeyId, status: "RUNNING", startedAt: { gt: new Date(Date.now() - LOST_AFTER_MS) } }, select: { id: true } });
  if (running) return { runId: running.id, started: false };
  return { runId: await createRun(journey, "MANUAL", scope.userId, scanId ?? null), started: true };
}

export async function createRun(journey: Pick<PulseJourney, "id" | "workspaceId" | "viewport">, trigger: RunTrigger, userId: string | null = null, scanId: string | null = null): Promise<string> {
  const run = await prisma.pulseJourneyRun.create({ data: { journeyId: journey.id, workspaceId: journey.workspaceId, viewport: journey.viewport, trigger, triggeredById: userId, scanId } });
  return run.id;
}

/** Walks the journey for a run row and saves what happened. Never throws: a run always ends with an answer. */
export async function executeRun(runId: string, run: typeof runJourney = runJourney, maxWaitMs = 180_000): Promise<RunStatus> {
  const row = await prisma.pulseJourneyRun.findUnique({ where: { id: runId }, include: { journey: true }, omit: { failureShot: true, endShot: true } });
  if (!row) return "COULD_NOT_RUN";
  const { journey } = row;
  const steps = listOf<JourneyStep>(journey.steps);
  let outcome: JourneyOutcome | null = null;
  let message = "";
  try {
    const secrets = readSecrets(journey.secretsEncrypted);
    outcome = await withBrowserSlot(
      () => run(
        { baseUrl: journey.baseUrl, steps, viewport: journey.viewport === "PHONE" ? "PHONE" : "DESKTOP", secrets },
        { onProgress: async (results: JourneyStepResult[]) => { await prisma.pulseJourneyRun.updateMany({ where: { id: runId }, data: { stepResults: results as unknown as Prisma.InputJsonValue } }); } },
      ),
      maxWaitMs,
    );
    if (!outcome) message = NO_TURN;
  } catch (e) {
    // The message may hold anything, so it is neither stored nor logged whole.
    console.warn(`[pulse-journeys] run ${runId} did not finish: ${(e as Error).name}`);
    message = /ENCRYPTION_KEY|cipher|authenticate/i.test((e as Error).message) ? "The saved secrets can't be read with this server's encryption key. Save them again." : "Something went wrong inside Pulse, so this wasn't checked.";
  }
  const status: RunStatus = outcome?.status ?? "COULD_NOT_RUN";
  const now = new Date();
  await prisma.pulseJourneyRun.updateMany({
    where: { id: runId },
    data: {
      status, finishedAt: now, durationMs: outcome?.durationMs ?? null, failedStep: outcome?.failedStep ?? null, message: outcome ? outcome.message : message,
      ...(outcome
        ? {
            stepResults: outcome.steps as unknown as Prisma.InputJsonValue, consoleErrors: outcome.consoleErrors as unknown as Prisma.InputJsonValue, failedRequests: outcome.failedRequests as unknown as Prisma.InputJsonValue,
            finalUrl: outcome.finalUrl, failureShot: outcome.failureShot ? new Uint8Array(outcome.failureShot) : null, endShot: outcome.endShot ? new Uint8Array(outcome.endShot) : null,
          }
        : {}),
    },
  });
  // Only if it is still the same journey: someone may have edited it while this ran.
  const latest = await prisma.pulseJourney.findUnique({ where: { id: journey.id }, select: { steps: true, baseUrl: true } });
  if (latest && latest.baseUrl === journey.baseUrl && JSON.stringify(latest.steps) === JSON.stringify(journey.steps)) {
    await prisma.pulseJourney.updateMany({ where: { id: journey.id }, data: { lastStatus: status, lastRunAt: now, ...(status === "PASSED" ? { lastPassedAt: now } : {}) } });
  }
  await prune(journey.id).catch(() => undefined);
  if ((outcome?.message ?? message) === NO_TURN && row.trigger !== "MANUAL") await giveTurnBack(row);
  // It ran, whatever it found, so the next time it keeps not running is worth saying again.
  if (status !== "COULD_NOT_RUN") await prisma.pulseJourney.updateMany({ where: { id: journey.id, stuckAlertedAt: { not: null } }, data: { stuckAlertedAt: null } });
  if (status === "PASSED") {
    const { announceRecovery } = await import("./alerts");
    await announceRecovery(journey.id, runId);
  }
  return status;
}

/** Keep the newest 50 runs, and a picture of a pass only for the newest ten: failures are what get looked back at. */
async function prune(journeyId: string): Promise<void> {
  const rows = await prisma.pulseJourneyRun.findMany({ where: { journeyId }, orderBy: { startedAt: "desc" }, select: { id: true } });
  const ids = rows.map((r) => r.id);
  if (ids.length > KEEP_RUNS) await prisma.pulseJourneyRun.deleteMany({ where: { id: { in: ids.slice(KEEP_RUNS) } } });
  if (ids.length > 10) await prisma.pulseJourneyRun.updateMany({ where: { id: { in: ids.slice(10, KEEP_RUNS) }, endShot: { not: null } }, data: { endShot: null } });
}

/**
 * A scheduled run that never happened doesn't use up the journey's turn: without this, a restart at
 * nine in the morning meant a daily journey wasn't checked until the next day. Given back once: if
 * the run before it was lost too, the usual wait stands, so a journey that brings the server down
 * can't be started again every few minutes.
 */
async function giveTurnBack(run: { id: string; journeyId: string; startedAt: Date }): Promise<void> {
  const before = await prisma.pulseJourneyRun.findFirst({ where: { journeyId: run.journeyId, startedAt: { lt: run.startedAt } }, orderBy: { startedAt: "desc" }, select: { message: true } });
  if (before?.message === LOST || before?.message === NO_TURN) return;
  // Only the claim this run was made under: a later tick may have taken the next turn already.
  await prisma.pulseJourney.updateMany({ where: { id: run.journeyId, claimedAt: { lte: run.startedAt } }, data: { claimedAt: null } });
}

/** Close runs whose server went away. The scheduler calls this each time. */
export async function closeLostRuns(now = Date.now()): Promise<number> {
  const rows = await prisma.pulseJourneyRun.findMany({ where: { status: "RUNNING", startedAt: { lt: new Date(now - LOST_AFTER_MS) } }, select: { id: true, journeyId: true, startedAt: true, trigger: true } });
  let lost = 0;
  for (const run of rows) {
    const { count } = await prisma.pulseJourneyRun.updateMany({ where: { id: run.id, status: "RUNNING" }, data: { status: "COULD_NOT_RUN", message: LOST, finishedAt: new Date(now) } });
    if (count !== 1) continue;
    lost += 1;
    if (run.trigger === "MANUAL") continue;
    await giveTurnBack(run);
    const { announceStuck } = await import("./alerts");
    await announceStuck(run.journeyId);
  }
  return lost;
}
