import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/encryption";
import { getRequestUser } from "@/server/auth/request-user";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { briefEnabled, clientBrief, denied, digest, evidence, factsEnabled, json, pilotConfig, scopeFor, tidy } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";

// Mobile only. Use the same per-user middleware and server-side allow-list as Foundry.
// The original browser and worker routes retain their existing independent checks.
export async function POST(req: Request) {
  try {
    const cfg = pilotConfig();
    if (!cfg || req.headers.has("cookie") || req.headers.has("origin") ||
        !req.headers.get("authorization")?.startsWith("Bearer ") ||
        req.headers.get("content-type") !== "application/json" ||
        Number(req.headers.get("content-length")) > 4096) return denied();
    const mobile = getRequestUser(req);
    if (!mobile?.workspaceId) return denied();
    const user = await requireAuthedUser(req);
    if (user.previewedBy || mobile.id !== user.id || mobile.workspaceId !== user.workspaceId ||
        user.id !== cfg.userId || user.workspaceId !== cfg.workspaceId) return denied();
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["question", "id", "client", "action"].includes(k))) return denied();
    const b = body as { question?: unknown; id?: unknown; client?: unknown; action?: unknown };
    if (typeof b.client !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(b.client)) return denied();
    const ctx = await scopeFor(user, cfg, b.client);
    if (ctx.scope.client.slug !== b.client) return denied();
    if (b.action === "access" && Object.keys(body).length === 2) return json({facts: await factsEnabled(ctx), brief: briefEnabled()});
    if (b.action === "brief" && Object.keys(body).length === 2) {
      const brief = await clientBrief(ctx);
      return json({...brief, lines: brief.lines.map(({href,...line}) => ({
        ...line, url: new URL(href, cfg.origin).href,
      }))});
    }
    if (b.action !== undefined) return denied();
    if (typeof b.question !== "string" || b.question.length > 400) return denied();
    const question = tidy(b.question);
    if (question.length < 3 || question.length > 400) return denied();
    const {workspaceId,userId,clientId,worker} = ctx.cfg;
    const owner = {workspaceId,userId,clientId,worker};
    const slots = prisma.dispatchPilotSlot;
    const render = (items: Awaited<ReturnType<typeof evidence>>) => {
      const checkedAt = new Date().toISOString().slice(0,19) + "Z";
      return json({
        matched: items.length > 0,
        answer: items.length ? items.map(x => x.text).join("\n\n") : "No matching evidence for this question.",
        sources: items.map(x => ({ label: x.title + " · " + x.date, url: new URL(x.href,cfg.origin).href, checkedAt, excerpt:x.text })),
        partial: true,
      });
    };
    if (b.id === undefined) {
      const hits = await evidence(ctx, question);
      if (!hits.length) return render([]);
      await slots.deleteMany({where:{...owner,expiresAt:{lte:new Date()}}});
      const id = randomUUID();
      try {
        await slots.create({ data: {
          ...owner,id,sealed:encrypt(question),stamp:digest(JSON.stringify([id,question,hits])),
          expiresAt:new Date(Date.now()+105000),
        }});
      } catch { return json({error:"Assistant busy."},503) }
      return json({id},202);
    }
    if (typeof b.id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(b.id)) return denied();
    const where = {...owner,id:b.id,expiresAt:{gt:new Date()}};
    const job = await slots.findFirst({where});
    if (!job) return denied();
    if (job.phase === "waiting" && job.expiresAt.getTime() <= Date.now() + 70000) {
      await slots.deleteMany({where:{...where, phase:"waiting"}});
      return json({error:"Worker unavailable."},503);
    }
    if (job.phase === "waiting" || job.phase === "claimed") return json({id:b.id},202);
    if (job.phase !== "complete") {
      await slots.deleteMany({where:{...where,phase:job.phase}});
      return json({error:"Assistant unavailable."},503);
    }
    const hits = await evidence(ctx, question);
    if (job.stamp !== digest(JSON.stringify([b.id,question,hits])) || job.expiresAt.getTime() <= Date.now()) {
      await slots.deleteMany({where:{...where,phase:job.phase}});
      return denied();
    }
    const removed = await slots.deleteMany({where:{...where,phase:job.phase}});
    if (removed.count !== 1) return json({error:"Assistant unavailable."},503);
    const ids = job.selected;
    if (ids.length>3 || new Set(ids).size!==ids.length || ids.some(n=>!Number.isInteger(n)||n<1||n>hits.length)) return denied();
    return render(ids.map(n=>hits[n-1]));
  } catch { return denied() }
}
