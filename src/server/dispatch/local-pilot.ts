import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { resolveEffectiveUserById } from "@/server/mcp/auth";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { openScope } from "@/server/dispatch/assistant/scope";
import { redactMoney, redactSecrets } from "@/server/dispatch/assistant/redact";
import { findInKnowledge } from "@/server/knowledge/ask";

export function pilotConfig() {
  const { DISPATCH_PILOT_USER: userId, DISPATCH_PILOT_WORKSPACE: workspaceId,
    DISPATCH_PILOT_CLIENT: clientId, DISPATCH_PILOT_PAGES: pages,
    DISPATCH_PILOT_WORKER_SHA256: worker, DISPATCH_PILOT_ORIGIN: origin } = process.env;
  if (!userId || !workspaceId || !clientId || !pages || !worker || !/^[0-9a-f]{64}$/.test(worker) ||
      !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || !process.env.ENCRYPTION_KEY) return null;
  const ids = pages.split(",").map(s => s.trim());
  if (ids.length > 12 || ids.some(s => !/^[a-zA-Z0-9_-]{5,80}$/.test(s))) return null;
  return { userId, workspaceId, clientId, ids, worker, origin };
}

export const json = (value: unknown, status = 200) =>
  Response.json(value, {status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }});
export const denied = () => json({ error: "Local pilot unavailable." }, 403);
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const tidy = (s: string) => redactMoney(redactSecrets(s)).replace(/\s+/g, " ").trim();

export async function scopeFor(req: Request, slug: string) {
  const cfg = pilotConfig();
  if (!cfg || req.headers.get("origin") !== cfg.origin || req.headers.has("authorization") ||
      req.headers.get("sec-fetch-site") !== "same-origin") throw Error();
  const user = await requireAuthedUser(req);
  if (user.previewedBy || user.id !== cfg.userId || user.workspaceId !== cfg.workspaceId) throw Error();
  await assertAssistantAvailable(user);
  const scope = await openScope(user, {slug}, "web");
  if (scope.company || scope.client.id !== cfg.clientId) throw Error();
  return { scope, cfg };
}

export async function recheckForWorker(cfg: NonNullable<ReturnType<typeof pilotConfig>>) {
  const user = await resolveEffectiveUserById(cfg.userId, cfg.workspaceId, {onlyThisWorkspace:true});
  if (!user || user.previewedBy || user.workspaceId!==cfg.workspaceId || user.id!==cfg.userId) throw Error();
  await assertAssistantAvailable(user);
  const scope = await openScope(user, {id:cfg.clientId}, "web");
  if(scope.company || scope.client.id!==cfg.clientId) throw Error();
  return {scope,cfg};
}

// One reviewed set of Pages. Read the current text to reject obsolete index entries.
// Re-run all checks before returning the evidence, including after a worker result.
export async function evidence(ctx: Awaited<ReturnType<typeof scopeFor>>, question: string) {
  const {scope,cfg} = ctx;
  const result = await findInKnowledge({...scope, canSeeMoney:false}, {
    query:question, types:["page"], clients:new Map([[scope.client.id,scope.client.name]]),
    wordsOnly:true, sourceIds:cfg.ids, limit:20,
  });
  const rows = await prisma.wikiTextPage.findMany({
    where:{ id:{in:cfg.ids}, archivedAt:null, teamOnly:false,
      wiki:{clientId:cfg.clientId, client:{workspaceId:cfg.workspaceId}} },
    select:{id:true, title:true, content:true, updatedAt:true}
  });
  return result.hits.flatMap(h=>{
    const row = rows.find(r=>r.id===h.sourceId);
    if (!row || h.teamOnly || h.clientId!==cfg.clientId || h.sourceType!=="page" ||
        row.updatedAt.toISOString().slice(0,10)!==h.date) return [];
    const text=tidy(h.snippet).slice(0,480);
    const quote=text.replace(/^…|…$/g,"").trim();
    if (!quote || !tidy(row.content).includes(quote)) return [];
    return [{type:"page" as const, text, date:h.date, title:tidy(row.title).slice(0,130),
      revision:row.updatedAt.toISOString(), id:row.id}];
  }).slice(0,6);
}
