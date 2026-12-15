/**
 * Tune Dispatch's draft, published versions and test questions (§305). Pure rules are in
 * src/lib/dispatch/tuning-config.ts. Every function is scoped by the caller's workspace.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import type { EffectiveUser } from "@/server/auth/effective-user";
import {
  checkTestAnswer,
  changeList,
  configChanges,
  readConfig,
  tuningConfigSchema,
  TEST_MAX,
  type ChangeItem,
  type ConfigChanges,
  type TuningConfig,
} from "@/lib/dispatch/tuning-config";

const json = (v: unknown) => v as Prisma.InputJsonValue;

async function latestPublished(workspaceId: string) {
  return prisma.dispatchTuningVersion.findFirst({
    where: { workspaceId, status: "published" },
    orderBy: { version: "desc" },
    select: { id: true, version: true, config: true, note: true, publishedById: true, createdAt: true },
  });
}

/** What live Dispatch uses: the latest published config, or the empty one. */
export async function liveTuning(workspaceId: string): Promise<TuningConfig> {
  const row = await latestPublished(workspaceId);
  return readConfig(row?.config);
}

/** The draft, made from what's live the first time it's asked for. */
async function draftRow(workspaceId: string) {
  const found = await prisma.dispatchTuningVersion.findFirst({
    where: { workspaceId, status: "draft" },
    orderBy: { updatedAt: "desc" },
    select: { id: true, config: true, updatedAt: true },
  });
  if (found) return found;
  const live = await latestPublished(workspaceId);
  return prisma.dispatchTuningVersion.create({
    data: { workspaceId, status: "draft", version: 0, config: json(readConfig(live?.config)) },
    select: { id: true, config: true, updatedAt: true },
  });
}

export async function draftTuning(workspaceId: string): Promise<TuningConfig> {
  return readConfig((await draftRow(workspaceId)).config);
}

export interface TuningState {
  draft: TuningConfig;
  live: { version: number; publishedAt: string; by: string | null; note: string | null } | null;
  changes: ConfigChanges;
  /** The same changes, item by item (§312). */
  changeList: ChangeItem[];
  /** Each published version, newest first, with what it changed from the one before (§317). */
  history: { version: number; publishedAt: string; by: string | null; note: string | null; changes: ChangeItem[] }[];
  tests: { total: number; passedOnDraft: number; ranOnDraft: number };
  /** Approved answer id → how often Dispatch was handed it in the last 90 days (§307). */
  approvedUse: Record<string, { count: number; lastAt: string }>;
  /** Approved answer ids in the published version: only those can be used. */
  liveApprovedIds: string[];
}

/** How many published versions History lists. */
const HISTORY_SHOWN = 20;

/** How far back "used N times" looks (§307); the rows are purged at the same age. */
export const APPROVED_USE_DAYS = 90;

export async function tuningState(workspaceId: string): Promise<TuningState> {
  const [draft, published, tests, uses] = await Promise.all([
    draftRow(workspaceId),
    prisma.dispatchTuningVersion.findMany({
      where: { workspaceId, status: "published" },
      orderBy: { version: "desc" },
      // One more than is listed, so the oldest listed version can say what it changed (§317).
      take: HISTORY_SHOWN + 1,
      select: { version: true, config: true, note: true, publishedById: true, createdAt: true },
    }),
    prisma.dispatchTestQuestion.findMany({ where: { workspaceId }, select: { lastRanOn: true, lastPassed: true, lastRunAt: true } }),
    prisma.dispatchApprovedUse.groupBy({
      by: ["approvedId"],
      where: { workspaceId, createdAt: { gte: new Date(Date.now() - APPROVED_USE_DAYS * 86_400_000) } },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
  ]);
  const ids = [...new Set(published.flatMap((p) => (p.publishedById ? [p.publishedById] : [])))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.name || u.email]));
  // The very first version is compared with an empty config, so it lists everything it added.
  const history = published.slice(0, HISTORY_SHOWN).map((p, i) => ({
    version: p.version,
    publishedAt: p.createdAt.toISOString(),
    by: p.publishedById ? (name.get(p.publishedById) ?? null) : null,
    note: p.note,
    changes: changeList(readConfig(p.config), readConfig(published[i + 1]?.config)),
  }));
  const draftConfig = readConfig(draft.config);
  const liveConfig = readConfig(published[0]?.config);
  // A run counts for the draft only if it happened after the draft last changed.
  const onDraft = tests.filter((t) => t.lastRanOn === "draft" && t.lastRunAt && t.lastRunAt >= draft.updatedAt);
  return {
    draft: draftConfig,
    live: history[0] ? { version: history[0].version, publishedAt: history[0].publishedAt, by: history[0].by, note: history[0].note } : null,
    changes: configChanges(draftConfig, liveConfig),
    changeList: changeList(draftConfig, liveConfig),
    history,
    tests: { total: tests.length, ranOnDraft: onDraft.length, passedOnDraft: onDraft.filter((t) => t.lastPassed).length },
    liveApprovedIds: published[0] ? liveConfig.approved.map((a) => a.id) : [],
    approvedUse: Object.fromEntries(uses.flatMap((u) => (u._max.createdAt ? [[u.approvedId, { count: u._count._all, lastAt: u._max.createdAt.toISOString() }]] : []))),
  };
}

/** Replace the draft. Throws a ZodError (400) on a config that breaks the limits. */
export async function saveDraft(workspaceId: string, config: unknown): Promise<TuningConfig> {
  const parsed = tuningConfigSchema.parse(config);
  const row = await draftRow(workspaceId);
  await prisma.dispatchTuningVersion.update({ where: { id: row.id }, data: { config: json(parsed) } });
  return parsed;
}

export class NothingToPublishError extends Error {
  readonly status = 409;
}

/** Make the draft live as the next version. */
export async function publishDraft(user: EffectiveUser, note: string | null): Promise<{ version: number }> {
  const draft = await draftRow(user.workspaceId);
  // One publish at a time per business: two Super Admins pressing Publish together would both
  // read v3 and write v4. A transaction-scoped advisory lock (no unique constraint: a new
  // @unique is refused by the deploy's db push, CLAUDE.md §2) makes the second wait and read v4.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dispatch-tuning-publish:${user.workspaceId}`}))`;
    const live = await tx.dispatchTuningVersion.findFirst({
      where: { workspaceId: user.workspaceId, status: "published" },
      orderBy: { version: "desc" },
      select: { version: true, config: true },
    });
    const current = await tx.dispatchTuningVersion.findUnique({ where: { id: draft.id }, select: { config: true } });
    const config = readConfig(current?.config ?? draft.config);
    if (configChanges(config, readConfig(live?.config)).total === 0) throw new NothingToPublishError("Nothing has changed since the last publish.");
    const version = (live?.version ?? 0) + 1;
    await tx.dispatchTuningVersion.create({
      data: { workspaceId: user.workspaceId, status: "published", version, config: json(config), note: note?.trim().slice(0, 300) || null, createdById: user.id, publishedById: user.id },
    });
    return { version };
  });
}

/** Put an earlier version back in the draft (it isn't live until it's published). */
export async function restoreVersion(workspaceId: string, version: number): Promise<TuningConfig | null> {
  const row = await prisma.dispatchTuningVersion.findFirst({ where: { workspaceId, status: "published", version }, select: { config: true } });
  if (!row) return null;
  return saveDraft(workspaceId, readConfig(row.config));
}

/** Throw the draft away: it goes back to what's live (empty if nothing is). §311 */
export async function discardDraft(workspaceId: string): Promise<TuningConfig> {
  return saveDraft(workspaceId, await liveTuning(workspaceId));
}

// ─── Test questions ──────────────────────────────────────────────────────────

export interface TestQuestionRow {
  id: string;
  question: string;
  client: { id: string; name: string } | null;
  mustInclude: string[];
  mustNotInclude: string[];
  lastRunAt: string | null;
  lastRanOn: string | null;
  lastPassed: boolean | null;
  lastAnswer: string | null;
  lastDetail: { missing: string[]; unwanted: string[] } | null;
}

const TEST_SELECT = {
  id: true,
  question: true,
  clientId: true,
  mustInclude: true,
  mustNotInclude: true,
  lastRunAt: true,
  lastRanOn: true,
  lastPassed: true,
  lastAnswer: true,
  lastDetail: true,
} as const satisfies Prisma.DispatchTestQuestionSelect;

type TestRow = Prisma.DispatchTestQuestionGetPayload<{ select: typeof TEST_SELECT }>;

function detailOf(v: unknown): TestQuestionRow["lastDetail"] {
  if (!v || typeof v !== "object") return null;
  const d = v as { missing?: unknown; unwanted?: unknown };
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return { missing: list(d.missing), unwanted: list(d.unwanted) };
}

async function toRows(workspaceId: string, rows: TestRow[]): Promise<TestQuestionRow[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.clientId ? [r.clientId] : [])))];
  const clients = ids.length ? await prisma.workspaceClient.findMany({ where: { id: { in: ids }, workspaceId }, select: { id: true, name: true } }) : [];
  const name = new Map(clients.map((c) => [c.id, c.name]));
  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    client: r.clientId && name.has(r.clientId) ? { id: r.clientId, name: name.get(r.clientId) as string } : null,
    mustInclude: r.mustInclude,
    mustNotInclude: r.mustNotInclude,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    lastRanOn: r.lastRanOn,
    lastPassed: r.lastPassed,
    lastAnswer: r.lastAnswer,
    lastDetail: detailOf(r.lastDetail),
  }));
}

export async function listTests(workspaceId: string): Promise<TestQuestionRow[]> {
  const rows = await prisma.dispatchTestQuestion.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: TEST_SELECT });
  return toRows(workspaceId, rows);
}

export class TestLimitError extends Error {
  readonly status = 409;
}

export interface TestInput {
  question: string;
  clientId?: string | null;
  mustInclude?: string[];
  mustNotInclude?: string[];
}

async function checkClient(workspaceId: string, clientId: string | null | undefined): Promise<string | null> {
  if (!clientId) return null;
  const c = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId }, select: { id: true } });
  if (!c) throw new TestLimitError("That client isn't in this workspace.");
  return c.id;
}

const tidy = (list: string[] | undefined) => [...new Set((list ?? []).map((s) => s.trim()).filter(Boolean))].slice(0, 10);

export async function createTest(user: EffectiveUser, input: TestInput): Promise<TestQuestionRow> {
  const count = await prisma.dispatchTestQuestion.count({ where: { workspaceId: user.workspaceId } });
  if (count >= TEST_MAX) throw new TestLimitError(`Up to ${TEST_MAX} test questions. Delete one to add another.`);
  const row = await prisma.dispatchTestQuestion.create({
    data: {
      workspaceId: user.workspaceId,
      question: input.question.trim(),
      clientId: await checkClient(user.workspaceId, input.clientId),
      mustInclude: tidy(input.mustInclude),
      mustNotInclude: tidy(input.mustNotInclude),
      createdById: user.id,
    },
    select: TEST_SELECT,
  });
  return (await toRows(user.workspaceId, [row]))[0];
}

export async function updateTest(workspaceId: string, id: string, input: Partial<TestInput>): Promise<TestQuestionRow | null> {
  const found = await prisma.dispatchTestQuestion.findFirst({ where: { id, workspaceId }, select: { id: true } });
  if (!found) return null;
  const row = await prisma.dispatchTestQuestion.update({
    where: { id },
    data: {
      ...(input.question !== undefined ? { question: input.question.trim() } : {}),
      ...(input.clientId !== undefined ? { clientId: await checkClient(workspaceId, input.clientId) } : {}),
      ...(input.mustInclude !== undefined ? { mustInclude: tidy(input.mustInclude) } : {}),
      ...(input.mustNotInclude !== undefined ? { mustNotInclude: tidy(input.mustNotInclude) } : {}),
      // What it must say may have changed, so the last result no longer counts, on any version.
      lastPassed: null,
      lastRanOn: null,
      lastRunAt: null,
    },
    select: TEST_SELECT,
  });
  return (await toRows(workspaceId, [row]))[0];
}

export async function deleteTest(workspaceId: string, id: string): Promise<boolean> {
  const out = await prisma.dispatchTestQuestion.deleteMany({ where: { id, workspaceId } });
  return out.count > 0;
}

/**
 * Ask Dispatch one test question as the Super Admin running it, against the draft or what's
 * live, then delete the chat it made: a test leaves nothing behind but its result.
 */
export async function runTest(user: EffectiveUser, id: string, on: "draft" | "live"): Promise<TestQuestionRow | null> {
  const test = await prisma.dispatchTestQuestion.findFirst({ where: { id, workspaceId: user.workspaceId }, select: TEST_SELECT });
  if (!test) return null;
  const { openScope } = await import("./assistant/scope");
  const { ownClients, activeOnly } = await import("./assistant/own-clients");
  const { runTurn } = await import("./assistant/loop");
  const clientId = test.clientId ?? activeOnly(await ownClients(user))[0]?.id;
  const got = { answer: "", problem: null as string | null, conversationId: null as string | null };
  // When the config was read, not when the run ended: a draft saved mid-run (it can take two
  // minutes) is newer than this result, so the result mustn't count for it.
  const startedAt = new Date();
  const [config, live] = on === "draft" ? [await draftTuning(user.workspaceId), null] : [null, await latestPublished(user.workspaceId)];
  try {
    if (!clientId) throw new Error("There's no client to ask about. Pick one for this test.");
    const scope = await openScope(user, { id: clientId }, "web");
    const out = await runTurn({
      scope,
      question: test.question,
      tuning: config ?? readConfig(live?.config),
      dryRun: true,
      emit: {
        conversation: (cid) => {
          got.conversationId = cid;
        },
        text: (d) => {
          got.answer += d;
        },
        status: () => undefined,
        action: () => undefined,
        sources: () => undefined,
        notice: (n) => {
          got.problem = n;
        },
      },
    });
    got.conversationId = out.conversationId;
  } catch (err) {
    got.problem = err instanceof Error ? err.message : "Dispatch couldn't answer.";
  } finally {
    const cid = got.conversationId;
    if (cid) {
      await prisma.$transaction([
        prisma.dispatchAction.deleteMany({ where: { conversationId: cid, userId: user.id } }),
        prisma.dispatchMessage.deleteMany({ where: { conversationId: cid } }),
        prisma.dispatchConversation.deleteMany({ where: { id: cid, userId: user.id } }),
      ]);
    }
  }
  const answer = got.answer;
  const problem = got.problem;
  const check = checkTestAnswer(answer, test.mustInclude, test.mustNotInclude);
  const shown = answer.trim() || (problem ? `Dispatch didn't answer: ${problem}` : "Dispatch didn't answer.");
  const row = await prisma.dispatchTestQuestion.update({
    where: { id: test.id },
    data: {
      lastRunAt: startedAt,
      lastRanOn: on === "draft" ? "draft" : `v${live?.version ?? 0}`,
      lastPassed: answer.trim() ? check.passed : false,
      lastAnswer: shown.slice(0, 8000),
      lastDetail: json({ missing: check.missing, unwanted: check.unwanted }),
    },
    select: TEST_SELECT,
  });
  return (await toRows(user.workspaceId, [row]))[0];
}

/**
 * The nightly run (§359): every test question of a workspace, on what's live, so a change that
 * breaks an answer is noticed the next morning (Needs you) rather than the next time someone
 * thinks to click Run. Run as a Super Admin of that workspace: the test's author while they still
 * are one, else the longest-standing active Super Admin. Nothing runs while the Dispatch budget's
 * hard stop is in force (§357): each answer costs AI.
 */
export async function runNightlyTests(workspaceId: string): Promise<{ ran: number; passed: number; failed: number; skipped: string | null }> {
  const tests = await prisma.dispatchTestQuestion.findMany({
    where: { workspaceId },
    select: { id: true, createdById: true },
    orderBy: { createdAt: "asc" },
    take: TEST_MAX,
  });
  if (!tests.length) return { ran: 0, passed: 0, failed: 0, skipped: "No test questions." };
  const { budgetStopReason } = await import("./assistant/budget");
  if (await budgetStopReason(workspaceId)) return { ran: 0, passed: 0, failed: 0, skipped: "The Dispatch budget is used up and its hard stop is on." };

  const { resolveEffectiveUserById } = await import("@/server/mcp/auth");
  const { isSuperAdmin } = await import("@/types/auth");
  const admins = await prisma.workspaceMember.findMany({
    where: { workspaceId, role: "SUPER_ADMIN", ...ACTIVE_MEMBER },
    select: { userId: true },
    orderBy: { createdAt: "asc" },
  });
  const adminIds = new Set(admins.map((a) => a.userId));
  const runners = new Map<string, EffectiveUser | null>();
  const runnerFor = async (createdById: string | null): Promise<EffectiveUser | null> => {
    const ids = [...(createdById && adminIds.has(createdById) ? [createdById] : []), ...admins.map((a) => a.userId)];
    for (const id of ids) {
      if (!runners.has(id)) {
        const u = await resolveEffectiveUserById(id, workspaceId, { onlyThisWorkspace: true });
        runners.set(id, u && isSuperAdmin(u.role) ? u : null);
      }
      const u = runners.get(id);
      if (u) return u;
    }
    return null;
  };

  let ran = 0;
  let passed = 0;
  for (const t of tests) {
    const user = await runnerFor(t.createdById);
    if (!user) return { ran, passed, failed: ran - passed, skipped: "No active Super Admin to run the tests as." };
    const row = await runTest(user, t.id, "live");
    if (!row) continue;
    ran += 1;
    if (row.lastPassed) passed += 1;
  }
  return { ran, passed, failed: ran - passed, skipped: null };
}
