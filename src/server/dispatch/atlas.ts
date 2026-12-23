import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { SESSION_VERSION } from "@/auth.config";
import { directory, folder, workFlow } from "./atlas-work";
import { prisma } from "@/lib/prisma";
import { encrypt, decrypt } from "@/lib/encryption";
import { workspaceHasModule, resolveWorkspaceModules } from "@/lib/workspace-modules";
import { disabledSources } from "@/lib/dispatch/sources";
import { searchableTypes } from "@/lib/knowledge";
import { getRequestUser } from "@/server/auth/request-user";
import { verifyMobileToken } from "@/server/auth/mobile-jwt";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { resolveEffectiveUserById } from "@/server/mcp/auth";
import { openScope } from "@/server/dispatch/assistant/scope";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { findInKnowledge } from "@/server/knowledge/ask";
import { json, digest, tidy, canProcessPilot } from "@/server/dispatch/local-pilot";
import {
  check,
  object,
  exact,
  jobId,
  kind,
  slug,
  period,
  figures,
  year,
  selected,
  type Dict,
} from "./atlas-contract";
import { markSystem, readSystemMarkers } from "@/server/system-markers";
import { assertWithinRateLimit, RateLimitedError } from "@/server/rate-limit";
import { COMPANY_SLUG } from "@/lib/dispatch/company";
import { nativeConfig, pairedConfig, pairedMode } from "./atlas-pair";
import { columns, project } from "./atlas-sources";

export function envConfig() {
  const {
    ATLAS_OWNER: userId,
    ATLAS_WORKSPACE: workspaceId,
    ATLAS_WORKER_SHA256: worker,
    ATLAS_ORIGIN: origin,
  } = process.env;
  check(
    process.env.ATLAS_ENABLED === "1" &&
      process.env.ENCRYPTION_KEY &&
      userId &&
      workspaceId &&
      origin &&
      /^https:\/\/[a-z0-9.-]+$/.test(origin),
  );
  check(
    worker && /^[a-f0-9]{64}$/.test(worker) && worker !== process.env.DISPATCH_PILOT_WORKER_SHA256,
  );
  slug(userId);
  slug(workspaceId);
  return {
    userId,
    workspaceId,
    worker,
    origin,
    subject: digest(JSON.stringify(["atlas-v1", digest(workspaceId), userId])),
  };
}
type Config = ReturnType<typeof envConfig>;
export async function body(req: Request) {
  check(
    req.method === "POST" &&
      req.headers.get("content-type")?.split(";")[0] === "application/json" &&
      req.body,
  );
  const reader = req.body.getReader(),
    parts: Uint8Array[] = [];
  let n = 0;
  while (true) {
    const r = await reader.read();
    if (r.done) break;
    n += r.value.length;
    if (n > 24000) {
      await reader.cancel();
      throw Error();
    }
    parts.push(r.value);
  }
  const raw: unknown = JSON.parse(Buffer.concat(parts).toString());
  object(raw);
  return raw;
}
async function staff(id: string, c: Config) {
  const u = await resolveEffectiveUserById(id, c.workspaceId, { onlyThisWorkspace: true });
  check(
    u &&
      u.workspaceId === c.workspaceId &&
      u.id === id &&
      !u.previewedBy &&
      !u.supportGrantId &&
      ["SUPER_ADMIN", "ADMIN", "STAFF", "DEVELOPER"].includes(u.role),
  );
  return u;
}
async function member(id: string, c: Config) {
  const u = await staff(id, c);
  await assertAssistantAvailable(u);
  const ws = await prisma.workspace.findUnique({
    where: { id: c.workspaceId },
    select: {
      dispatchConfig: true,
      modulesRestricted: true,
      enabledModules: true,
      disabledModules: true,
    },
  });
  check(ws && workspaceHasModule("clients", resolveWorkspaceModules(ws)));
  const off = disabledSources((ws.dispatchConfig as Dict | null)?.disabledSources);
  const allowed = searchableTypes(off).filter((x) => x !== "meeting" || !off.includes("meetings"));
  return { u, allowed };
}
async function caller(req: Request, c: Config, u: EffectiveUser) {
  check(!req.headers.has("x-view-as-user"));
  const bearer = req.headers.get("authorization");
  let id, workspace;
  if (bearer !== null) {
    check(!req.headers.has("origin") && !req.headers.has("cookie") && /^Bearer \S+$/.test(bearer));
    const mobile = getRequestUser(req),
      signed = await verifyMobileToken(bearer.slice(7));
    check(mobile && mobile.id === signed.sub && mobile.workspaceId === signed.workspaceId);
    id = signed.sub;
    workspace = signed.workspaceId;
  } else {
    check(
      req.headers.get("origin") === c.origin &&
        req.headers.get("sec-fetch-site") === "same-origin" &&
        !getRequestUser(req),
    );
    const session = await auth();
    check(session?.user?.sessionVersion === SESSION_VERSION);
    id = session.user.id;
    workspace = session.user.workspaceId;
  }
  check(id && workspace === c.workspaceId);
  check(u.id === id && u.workspaceId === workspace && !u.previewedBy && !u.supportGrantId);
  const live = await staff(id, c);
  check(live.membershipId === u.membershipId);
  return live;
}
async function authorisedClient(user: EffectiveUser, id: string) {
  const scope = await openScope(user, { id }, "web");
  check(!scope.company && scope.client.id === id);
  await active(user.workspaceId, id);
  return scope;
}
async function active(workspaceId: string, id: string) {
  check(
    await prisma.workspaceClient.findFirst({
      where: { workspaceId, id, status: { not: "ARCHIVED" } },
      select: { id: true },
    }),
  );
}
async function ownerPage(c: Config, b: Dict) {
  const { u, allowed } = await member(c.userId, c),
    subject = c.subject;
  const workspaceId = c.workspaceId;
  if (b.action === "manifest") {
    exact(b, "action");
    const clients = [];
    for (const x of await prisma.workspaceClient.findMany({
      where: { workspaceId },
      select: { id: true },
      orderBy: { id: "asc" },
    })) {
      try {
        await authorisedClient(u, x.id);
        clients.push(x.id);
      } catch {
        /* omit denied rows */
      }
    }
    return json({ subject, clients });
  }
  slug(b.client);
  const client = b.client,
    scope = await authorisedClient(u, client);
  if (b.action === "verify") {
    exact(b, "action client ids");
    check(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.length <= 10);
    const ids = b.ids.map((x) => {
      jobId(x);
      return x;
    });
    const rows = await prisma.knowledgeChunk.findMany({
      where: { workspaceId, clientId: client, id: { in: ids } },
      select: columns,
    });
    const live = await project(scope, rows, allowed);
    await stillCurrent(c, u, client, allowed);
    return json({ subject, client, rows: live });
  }
  exact(b, "action client kind cursor");
  check(b.action === "page");
  kind(b.kind);
  const type = b.kind;
  if (b.cursor !== "") jobId(b.cursor);
  const take = type === "slack" ? 4 : type === "drive" ? 8 : 48;
  const rows = allowed.includes(type)
    ? await prisma.knowledgeChunk.findMany({
        where: {
          workspaceId,
          clientId: client,
          sourceType: type,
          ...(b.cursor ? { id: { gt: b.cursor } } : {}),
        },
        orderBy: { id: "asc" },
        select: columns,
        take: take + 1,
      })
    : [];
  const page = rows.slice(0, take),
    live = await project(scope, page, allowed);
  await stillCurrent(c, u, client, allowed);
  return json({
    subject,
    client,
    kind: type,
    rows: live,
    next: rows.length > take ? page[page.length - 1].id : null,
    held: page.length - live.length,
  });
}
async function stillCurrent(c: Config, u: EffectiveUser, id: string, allowed: string[]) {
  const a = await member(u.id, c);
  await authorisedClient(a.u, id);
  check(
    JSON.stringify([a.u.membershipId, a.u.permissions, a.u.role, a.allowed]) ===
      JSON.stringify([u.membershipId, u.permissions, u.role, allowed]),
  );
}
function parse(b: Dict) {
  if (b.action === "year") {
    exact(b, "action");
    return { action: b.action } as const;
  }
  if (b.action === "figures") {
    exact(b, "action period daily");
    period(b.period);
    check(typeof b.daily === "boolean");
    return { action: b.action, period: b.period, daily: b.daily } as const;
  }
  exact(b, "action client question");
  check(b.action === "ask");
  slug(b.client);
  check(typeof b.question === "string" && b.question.length <= 400);
  const question = tidy(b.question);
  check(question.length >= 3 && question.length <= 400);
  return { action: b.action, client: b.client, question } as const;
}
type Job = ReturnType<typeof parse>;
async function current(userId: string, c: Config, job: Job) {
  // Staff can see the aggregate report without gaining access to Dispatch or Portal records.
  if (job.action === "year") {
    const u = await staff(userId, c);
    return {
      authority: digest(JSON.stringify([u.membershipId, u.role, u.permissions])),
      clientId: "",
      hits: [],
    };
  }
  const { u, allowed } = await member(userId, c);
  const authority = digest(JSON.stringify([u.membershipId, u.role, u.permissions, allowed]));
  if (job.action === "figures") {
    check(userId === c.userId);
    const scope = await openScope(u, { company: true }, "web");
    check(scope.company);
    return { authority, clientId: scope.client.id, hits: [] };
  }
  const scope = await openScope(u, { slug: job.client }, "web");
  check(!scope.company && scope.client.slug === job.client);
  const clientId = scope.client.id;
  await active(c.workspaceId, clientId);
  check(allowed.length);
  const result = await findInKnowledge(
    { ...scope, canSeeMoney: false },
    {
      query: job.question,
      types: allowed,
      wordsOnly: true,
      clients: new Map([[clientId, scope.client.name]]),
      limit: 14,
    },
  );
  const sources = result.hits
    .filter((h) => h.clientId === clientId && !h.teamOnly && allowed.includes(h.sourceType))
    .slice(0, 6);
  const hits = [];
  for (const h of sources) {
    const candidates = await prisma.knowledgeChunk.findMany({
      where: {
        workspaceId: c.workspaceId,
        clientId,
        sourceId: h.sourceId,
        sourceType: h.sourceType,
      },
      select: { ...columns, text: true },
      take: 300,
      orderBy: { position: "asc" },
    });
    const quote = tidy(h.snippet).replace(/^…|…$/g, "").trim();
    if (!quote || !candidates.length) continue;
    const matching = candidates.filter((x) => tidy(x.text).includes(quote)).slice(0, 4);
    if (!matching.length) continue;
    const rows = await project({ ...scope, canSeeMoney: false }, matching, allowed);
    const row = rows.find((x) => tidy(x.body).includes(quote));
    if (!row || !tidy(row.title)) continue;
    hits.push({
      id: row.id,
      type: row.kind,
      date: row.date,
      title: tidy(row.title).slice(0, 130),
      revision: row.revision,
      text: quote.slice(0, 480),
    });
  }
  await stillCurrent(c, u, clientId, allowed);
  return { authority, clientId, hits };
}
const slots = prisma.dispatchPilotSlot;
const binding = (id: string, userId: string, job: Job, ctx: Awaited<ReturnType<typeof current>>) =>
  digest(JSON.stringify([id, userId, job, ctx]));
type Slot = NonNullable<Awaited<ReturnType<typeof loadSlot>>>;
async function loadSlot(c: Config, id: string) {
  return slots.findFirst({
    where: { id, worker: c.worker, workspaceId: c.workspaceId, expiresAt: { gt: new Date() } },
  });
}
async function checkSlot(c: Config, s: Slot) {
  check(s.sealed);
  const box = JSON.parse(decrypt(s.sealed));
  object(box);
  object(box.job);
  const job = parse(box.job),
    ctx = await current(s.userId, c, job);
  check(
    ctx.clientId === s.clientId &&
      s.stamp === binding(s.id, s.userId, job, ctx) &&
      s.expiresAt.getTime() > Date.now(),
  );
  return { job, ctx, result: box.result };
}
const match = (s: Slot) => ({
  id: s.id,
  userId: s.userId,
  workspaceId: s.workspaceId,
  worker: s.worker,
  stamp: s.stamp,
  phase: s.phase,
  expiresAt: { gt: new Date() },
});
const marker = (c: Config) => "atlas-" + digest(c.subject + c.worker);
async function online(c: Config) {
  if (!c.worker) return false;
  const k = marker(c),
    at = (await readSystemMarkers([k]))[k]?.getTime() ?? 0;
  return at <= Date.now() + 5000 && at > Date.now() - 75000;
}
const offline = () => json({ error: "offline" }, 503);
export async function application(req: Request, b: Dict, user: EffectiveUser) {
  const paired = pairedMode();
  const local = paired ? await nativeConfig(user.workspaceId) : envConfig();
  const u = await caller(req, local, user),
    workspaceId = local.workspaceId;
  const c = paired ? await pairedConfig(workspaceId).catch(() => local) : local;
  // This path never reads a worker queue or previously cached Work answers.
  if (b.action === "flow" || (b.action === "year" && !(await online(c)))) {
    exact(b, "action");
    await assertWithinRateLimit({
      bucket: "atlas-flow:" + digest(workspaceId + "|" + u.id),
      max: 12,
      windowMs: 60000,
    });
    const report = await workFlow(workspaceId);
    const live = await staff(u.id, c);
    check(live.membershipId === u.membershipId);
    return json({ state: "ready", year: year(report), origin: "foundry" });
  }
  if (b.action === "directory") {
    exact(b, "action");
    const access = await member(u.id, c).catch(() => null);
    if (!access) {
      const live = await staff(u.id, c);
      check(live.membershipId === u.membershipId);
      return json({
        state: "directory",
        through: new Date().toISOString(),
        limited: false,
        clients: [],
        sources: [],
        online: await online(c),
        business: true,
      });
    }
    const { allowed } = access;
    const result = await directory(access.u, allowed.includes("drive"));
    const fresh = await member(u.id, c);
    check(
      fresh.u.membershipId === u.membershipId &&
        fresh.u.role === u.role &&
        JSON.stringify([fresh.u.permissions, fresh.allowed]) ===
          JSON.stringify([u.permissions, allowed]),
    );
    return json({ ...result, online: await online(c), sources: allowed, business: true });
  }
  if (b.action === "folder") {
    exact(b, "action client folder");
    slug(b.client);
    const { allowed } = await member(u.id, c);
    check(typeof b.folder === "string" && allowed.includes("drive"));
    const scope = await openScope(u, { slug: b.client }, "web");
    check(!scope.company && scope.client.slug === b.client);
    await active(workspaceId, scope.client.id);
    const data = await folder(u, scope.client.id, b.folder);
    await stillCurrent(c, u, scope.client.id, allowed);
    return json(data);
  }
  if (b.action === "access" || b.action === "probe") {
    exact(b, "action client");
    slug(b.client);
    if (b.client !== COMPANY_SLUG) {
      await member(u.id, c);
      const scope = await openScope(u, { slug: b.client }, "web");
      check(!scope.company && scope.client.slug === b.client);
      await active(workspaceId, scope.client.id);
    }
    return json({ state: "access", business: true, online: await online(c) });
  }
  if (!c.worker) return offline();
  if (b.action === "cancel") {
    exact(b, "action id");
    jobId(b.id);
    await slots.deleteMany({ where: { id: b.id, userId: u.id, workspaceId, worker: c.worker } });
    return json({ state: "cancelled" });
  }
  if (b.action === "result") {
    exact(b, "action id");
    jobId(b.id);
    const slot = await loadSlot(c, b.id);
    check(slot && slot.userId === u.id);
    if (slot.phase === "atlas-failed") {
      await slots.deleteMany({ where: match(slot) });
      return offline();
    }
    if (slot.phase !== "atlas-ready") {
      if (!(await online(c))) return offline();
      return json({ state: "waiting" }, 202);
    }
    const { job, ctx, result } = await checkSlot(c, slot).catch(async () => {
      await slots.deleteMany({ where: match(slot) });
      throw Error();
    });
    const removed = await slots.deleteMany({ where: match(slot) });
    check(removed.count === 1);
    if (job.action === "year") {
      const report = year(result);
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { dispatchConfig: true },
      });
      check(ws);
      const off = disabledSources((ws.dispatchConfig as Dict | null)?.disabledSources);
      // Always count task flow at the source. The connector can have capped board history.
      const flow = await workFlow(workspaceId);
      check(Array.isArray(report.months) && flow.months.length === report.months.length);
      const mailByDate = new Map(report.months.map((m) => [m.start, m.mail]));
      for (const m of flow.months) {
        const count = mailByDate.get(m.start);
        check(count === null || typeof count === "number");
        m.mail = off.includes("gmail") ? null : count;
      }
      const live = await staff(u.id, c);
      check(live.membershipId === u.membershipId);
      return json({ state: "ready", year: year(flow), origin: "foundry" });
    }
    if (job.action === "figures")
      return json({ state: "ready", figures: figures(result, job.period, job.daily) });
    selected(result, ctx.hits.length);
    return json({
      state: "ready",
      sources: result.map((n) => {
        const { type, date, title, text } = ctx.hits[n - 1];
        return { type, date, title, text };
      }),
    });
  }
  const job = parse(b);
  if (job.action === "figures") check(u.id === c.userId);
  if (!(await online(c))) return offline();
  try {
    await assertWithinRateLimit({
      bucket: "atlas:" + digest(workspaceId + "|" + u.id),
      max: 12,
      windowMs: 60000,
    });
  } catch (err) {
    if (err instanceof RateLimitedError) return json({ error: "busy" }, 429);
    throw err;
  }
  const ctx = await current(u.id, c, job);
  if (job.action === "ask" && !ctx.hits.length) return json({ state: "ready", sources: [] });
  const id = randomUUID();
  await slots.deleteMany({ where: { workspaceId, userId: u.id, expiresAt: { lte: new Date() } } });
  try {
    await slots.create({
      data: {
        id,
        workspaceId,
        userId: u.id,
        clientId: ctx.clientId,
        worker: c.worker,
        phase: "atlas-wait",
        sealed: encrypt(JSON.stringify({ job })),
        stamp: binding(id, u.id, job, ctx),
        expiresAt: new Date(Date.now() + 105000),
      },
    });
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "P2002")
      return json({ error: "busy" }, 409);
    throw e;
  }
  return json({ state: "waiting", id }, 202);
}
export async function worker(req: Request, c: Config) {
  check(canProcessPilot(req, { ...c, clientId: "unused", ids: [] }));
  const b = await body(req);
  if (b.action === "heartbeat") {
    exact(b, "action subject");
    check(b.subject === c.subject);
    await staff(c.userId, c);
    await markSystem(marker(c));
    return json({ ok: true });
  }
  if (["manifest", "page", "verify"].includes(String(b.action))) {
    check(process.env.ATLAS_MIRROR === "1");
    return ownerPage(c, b);
  }
  if (b.action === "failed") {
    exact(b, "action id");
    jobId(b.id);
    await slots.updateMany({
      where: { id: b.id, worker: c.worker, workspaceId: c.workspaceId, phase: "atlas-run" },
      data: { phase: "atlas-failed", sealed: null },
    });
    return json({ ok: true });
  }
  if (b.action === "claim") {
    exact(b, "action");
    await slots.deleteMany({
      where: { workspaceId: c.workspaceId, worker: c.worker, expiresAt: { lte: new Date() } },
    });
    const s = await slots.findFirst({
      where: {
        workspaceId: c.workspaceId,
        worker: c.worker,
        phase: "atlas-wait",
        expiresAt: { gt: new Date() },
      },
      orderBy: { expiresAt: "asc" },
    });
    if (!s) return json({ job: null });
    try {
      const { job, ctx } = await checkSlot(c, s);
      const claim = await slots.updateMany({ where: match(s), data: { phase: "atlas-run" } });
      check(claim.count === 1);
      return json({
        job:
          job.action !== "ask"
            ? { id: s.id, ...job }
            : {
                id: s.id,
                action: "ask",
                question: job.question,
                passages: ctx.hits.map(({ type, text, date }) => ({ type, text, date })),
              },
      });
    } catch {
      await slots.deleteMany({ where: match(s) });
      throw Error();
    }
  }
  exact(b, "action id result");
  check(b.action === "finish");
  jobId(b.id);
  const s = await loadSlot(c, b.id);
  check(s?.phase === "atlas-run");
  const { job, ctx } = await checkSlot(c, s);
  if (job.action === "year") year(b.result);
  else if (job.action === "figures") figures(b.result, job.period, job.daily);
  else selected(b.result, ctx.hits.length);
  const updated = await slots.updateMany({
    where: match(s),
    data: { phase: "atlas-ready", sealed: encrypt(JSON.stringify({ job, result: b.result })) },
  });
  check(updated.count === 1);
  return json({ ok: true });
}
