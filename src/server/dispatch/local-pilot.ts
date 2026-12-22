import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { resolveEffectiveUserById } from "@/server/mcp/auth";
import { assertAssistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { openScope } from "@/server/dispatch/assistant/scope";
import { redactMoney, redactSecrets } from "@/server/dispatch/assistant/redact";
import { resolveWorkspaceModules, workspaceHasModule } from "@/lib/workspace-modules";
import { disabledSources } from "@/lib/dispatch/sources";
import { deliveryDates, summariseBrief, type BriefCandidate, type ClientBrief } from "@/lib/dispatch/pilot-brief";
import { factSourceHref, looksPriced } from "@/lib/client-facts";
import { isExternalRole } from "@/types/auth";
import { listClientFacts } from "@/server/client-facts/read";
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

type PilotConfiguration = NonNullable<ReturnType<typeof pilotConfig>>;

/** The browser must have its own same-origin session, never an API key or a preview identity. */
export function canAskPilot(req: Request, user: EffectiveUser, cfg: PilotConfiguration) {
  return req.headers.get("origin") === cfg.origin &&
    req.headers.get("sec-fetch-site") === "same-origin" &&
    !req.headers.has("authorization") &&
    !user.previewedBy && user.id === cfg.userId && user.workspaceId === cfg.workspaceId;
}

/** The dedicated worker credential has no access to browser or regular Dispatch actions. */
export function canProcessPilot(req: Request, cfg: PilotConfiguration) {
  if (req.headers.has("origin") || req.headers.has("cookie")) return false;
  const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  return !!key && timingSafeEqual(Buffer.from(digest(key)), Buffer.from(cfg.worker));
}

/** Check both the current role and the current client assignment for each side of the relay. */
export async function scopeFor(user: EffectiveUser, cfg: PilotConfiguration, slug?: string) {
  if (isExternalRole(user.role) || user.previewedBy || user.supportGrantId ||
      user.id !== cfg.userId || user.workspaceId !== cfg.workspaceId) throw Error();
  // The phone route and the worker don't inherit the browser's Portal path check.
  // Resolve both the current plan and the workspace's own switches on every request.
  const workspace = await prisma.workspace.findUnique({
    where: { id: cfg.workspaceId },
    select: { modulesRestricted: true, enabledModules: true, disabledModules: true },
  });
  if (!workspace || !workspaceHasModule("clients", resolveWorkspaceModules(workspace))) throw Error();
  await assertAssistantAvailable(user);
  const scope = await openScope(user, slug === undefined ? { id: cfg.clientId } : { slug }, "web");
  if (scope.company || scope.client.id !== cfg.clientId || !/^[A-Za-z0-9_-]{1,120}$/.test(scope.client.slug) ||
      (slug !== undefined && scope.client.slug !== slug)) throw Error();
  return { scope, cfg };
}

export async function recheckForWorker(cfg: PilotConfiguration) {
  const user = await resolveEffectiveUserById(cfg.userId, cfg.workspaceId, { onlyThisWorkspace: true });
  if (!user) throw Error();
  return scopeFor(user, cfg);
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
  const pages = result.hits.flatMap(h=>{
    const row = rows.find(r=>r.id===h.sourceId);
    if (!row || h.teamOnly || h.clientId!==cfg.clientId || h.sourceType!=="page" ||
        row.updatedAt.toISOString().slice(0,10)!==h.date) return [];
    const text=tidy(h.snippet).slice(0,480);
    const quote=text.replace(/^…|…$/g,"").trim();
    if (!quote || !tidy(row.content).includes(quote)) return [];
    return [{type:"page" as const, text, date:h.date, title:tidy(row.title).slice(0,130),
      revision:row.updatedAt.toISOString(), id:row.id, href:"/app/portal/"+encodeURIComponent(scope.client.slug)+"/wiki"}];
  }).slice(0,6);

  // An additional opt-in on the server. Leave this off for the original Pages-only pilot.
  const facts = await currentFacts(ctx, question);
  if (!facts.length) return pages;
  const chosen = Math.min(facts.length, Math.max(3,6-pages.length));
  return [...facts.slice(0,chosen),...pages.slice(0,6-chosen)];
}

type PilotContext = Awaited<ReturnType<typeof scopeFor>>;
export async function factsEnabled(ctx: PilotContext) {
  if (process.env.DISPATCH_PILOT_FACTS !== "enabled" || isExternalRole(ctx.scope.user.role)) return false;
  const ws = await prisma.workspace.findUnique({
    where: { id:ctx.cfg.workspaceId }, select: { dispatchConfig:true },
  });
  if (!ws) throw Error();
  const obj=ws.dispatchConfig;
  const off=disabledSources(obj && typeof obj==="object" && !Array.isArray(obj) ? obj.disabledSources : undefined);
  return !off.includes("meetings") && !off.includes("foundry");
}

// Independent opt-in. Only aggregates leave the board, never titles or people.
export const briefEnabled = () => process.env.DISPATCH_PILOT_BRIEF === "enabled";

async function safeFacts(ctx: PilotContext, now: Date): Promise<BriefCandidate[]> {
  const { cfg, scope } = ctx;
  const { facts } = await listClientFacts(cfg.workspaceId, cfg.clientId, { canSeePrices: false, includeEarlier: false });
  const rows: BriefCandidate[] = [];
  for (const f of facts) {
    const instant = Date.parse(f.sourceDate);
    if (f.hiddenAt || f.supersededById || f.price || !["fact", "decision"].includes(f.kind) ||
        (f.sourceType !== "meeting" && f.sourceType !== "request") ||
        !/^[A-Za-z0-9_-]{1,120}$/.test(f.sourceId) || !Number.isFinite(instant) || instant > now.getTime() ||
        !/^\d{4}-\d{2}-\d{2}T/.test(f.sourceDate) || looksPriced(f.text) || looksPriced(f.sourceTitle)) continue;
    const text = tidy(f.text), title = tidy(f.sourceTitle).slice(0, 120);
    if (!text || text.length > 450 || !title ||
        /[\u202a-\u202e\u2066-\u2069]/.test(text + title) ||
        Array.from(text + title).some(char => char.charCodeAt(0) < 32)) continue;
    rows.push({ id: f.id, text, title, decision: f.kind === "decision", date: f.sourceDate.slice(0, 10),
      source: f.sourceType, sourceId: f.sourceId, revision: f.sourceDate,
      href: factSourceHref(scope.client.slug, f.sourceType, f.sourceId) });
  }
  return rows;
}

async function delivery(ctx: PilotContext, now: Date) {
  const base = { workspaceId: ctx.cfg.workspaceId, clientId: ctx.cfg.clientId, parentId: null, archivedAt: null };
  const active = { ...base, status: { not: "DONE" as const } };
  const closed = { ...base, status: "DONE" as const };
  const d = deliveryDates(now);
  // No task text is selected. Match Foundry's "waiting on client" rule after a reply.
  const [open, waiting, overdue, undated, dueThisMonth, dueNextMonth, doneThisWeek, donePreviousWeek, unedited14Days] =
    await prisma.$transaction([
      prisma.task.count({ where: active }),
      prisma.task.count({ where: { ...active, blockedReason: { not: null }, blockedResponse: null } }),
      prisma.task.count({ where: { ...active, dueDate: { lt: d.today } } }),
      prisma.task.count({ where: { ...active, dueDate: null } }),
      prisma.task.count({ where: { ...active, dueDate: { gte: d.month, lt: d.next } } }),
      prisma.task.count({ where: { ...active, dueDate: { gte: d.next, lt: d.afterNext } } }),
      prisma.task.count({ where: { ...closed, completedAt: { gte: d.last7, lt: now } } }),
      prisma.task.count({ where: { ...closed, completedAt: { gte: d.last14, lt: d.last7 } } }),
      // An edit can be a rename, and a comment needn't update the task itself.
      // This measures age of open task records, never a complete history of board moves.
      prisma.task.count({ where: { ...active, updatedAt: { lt: d.last14 } } }),
    ], { isolationLevel: "RepeatableRead" });
  return { open, waiting, overdue, undated, dueThisMonth, dueNextMonth, doneThisWeek, donePreviousWeek, unedited14Days };
}

export async function clientBrief(ctx: PilotContext): Promise<ClientBrief> {
  if (!briefEnabled()) throw Error();
  const now = new Date();
  const allowed = await factsEnabled(ctx);
  const [counts, rows] = await Promise.all([
    delivery(ctx, now).catch(() => null),
    allowed ? safeFacts(ctx, now).catch(() => null) : null,
  ]);
  // Repeat the client and source checks before returning any data.
  const live = await recheckForWorker(ctx.cfg);
  if (!briefEnabled() || live.scope.client.slug !== ctx.scope.client.slug ||
      (allowed && !(await factsEnabled(live)))) throw Error();
  return {
    client: ctx.scope.client.slug, checkedAt: now.toISOString().slice(0,19) + "Z",
    delivery: counts, notes: !allowed ? "off" : rows ? "ready" : "unavailable",
    ...summariseBrief(rows ?? []),
  };
}

// Match the language people use in a review with the terms in the source.
const aliases = new Map<string, string>([
  ["testing", "test"], ["tested", "test"], ["retest", "test"], ["tests", "test"],
  ["retesting", "test"], ["qa", "test"], ["retested", "test"],
  ["approved", "approval"], ["approvals", "approval"], ["signoff", "approval"],
  ["approve", "approval"], ["signedoff", "approval"],
  ["released", "release"], ["releases", "release"], ["launching", "launch"],
  ["blocked", "block"], ["blocking", "block"], ["blockers", "block"], ["blocker", "block"],
  ["licences", "licence"], ["licenses", "licence"], ["license", "licence"],
  ["forms", "form"], ["reviews", "review"], ["reviewed", "review"], ["requirements", "requirement"],
  ["colours", "colour"], ["colors", "colour"], ["color", "colour"], ["assets", "asset"],
  ["delays", "delay"], ["delayed", "delay"], ["designs", "design"],
]);
const tokens = (s: string) =>
  (s.toLowerCase().replace(/\bsign(?:ed)?[ -]off\b/g, "signoff").match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(t => aliases.get(t) ?? t);
const ignored = new Set(("a also an and at be been before by go into many need needs next now or should still that there they will yet about agree agreed are any can change changes client could decide decided decision decisions did do does fact facts find for from give have has how i in is it last latest me my of on our please recent required requirement show tell the their this to us was we were what when which who with would you").split(" "));

async function currentFacts(ctx:PilotContext, question:string) {
  if (!(await factsEnabled(ctx))) return [];
  const clientWords = new Set(tokens(ctx.scope.client.name));
  const terms=[...new Set(tokens(question).filter(t=>t.length>1&&!ignored.has(t)&&!clientWords.has(t)))];
  const decisions=/\b(?:agree|agreed|decide|decided|decisions?)\b/i.test(question);
  const latest = decisions || /\b(?:latest|recent|last|facts?)\b/i.test(question);
  if (!terms.length && !latest) return [];
  const facts = await safeFacts(ctx, new Date());
  const candidates = facts.flatMap(f => {
    if (decisions && !f.decision) return [];
    const words = new Set(tokens(f.title + " " + f.text));
    const score = terms.filter(t => words.has(t)).length;
    // A lone generic match like “review” in “pilot security review” gives
    // the model the wrong subject. Require a second signal for longer queries.
    if (terms.length && score < (terms.length >= 3 ? 2 : 1)) return [];
    return [{ score, type: "document" as const, id: f.id, date: f.date,
      title: (f.decision ? "Decision" : "Fact") + " · " + f.title, text: f.text,
      revision: f.revision, href: f.href }];
  }).sort((a,b) => b.score - a.score || b.revision.localeCompare(a.revision) ||
    a.id.localeCompare(b.id) || a.text.localeCompare(b.text));
  // A dated workshop must not displace a review when both mention the
  // same design. Keep complete subject matches for scheduling if available.
  const dated = /\b(?:when|what time|what date|which day)\b/i.test(question);
  const exactTopic = dated && terms.length >= 2 && candidates[0]?.score === terms.length;
  const byText = new Set<string>();
  const unique = candidates.filter(item => {
    if (exactTopic && item.score !== terms.length) return false;
    const key = item.text.toLowerCase();
    if (byText.has(key)) return false;
    byText.add(key);
    return true;
  });
  return unique.slice(0, !terms.length && /\b(?:last|latest) decision\b/i.test(question) ? 1 : 6);
}
