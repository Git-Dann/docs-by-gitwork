/**
 * Finds every API route, fills its path with the OTHER business's ids, calls its handler as a
 * member of one business, and decides whether anything crossed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextRequest } from "next/server";
import { ctx } from "./context";
import { bodyFor, type Body } from "./bodies";
import { IDS, MARK, OTHER, identity, type Side, type SideIds } from "./fixtures";

export const API_ROOT = join(process.cwd(), "src", "app", "api");
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

export type RouteKind = "app" | "token" | "cron" | "webhook" | "auth" | "platform" | "public";

export type RouteInfo = {
  file: string;
  /** `/api/tasks/[id]` */
  pattern: string;
  segments: string[];
  params: string[];
  methods: Method[];
  kind: RouteKind;
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (name === "__tests__" || name === "node_modules") continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name === "route.ts") out.push(full);
  }
  return out;
}

export function discoverRoutes(): RouteInfo[] {
  return walk(API_ROOT)
    .map((file) => {
      const segments = relative(API_ROOT, file).split(sep).slice(0, -1);
      const pattern = `/api/${segments.join("/")}`;
      const params = segments.filter((s) => s.startsWith("[")).map((s) => s.replace(/^\[\.{0,3}|\]$/g, ""));
      const src = readFileSync(file, "utf8");
      const methods = METHODS.filter((m) =>
        new RegExp(`export\\s+(async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b`).test(src),
      );
      return { file, pattern, segments, params, methods, kind: kindOf(segments) };
    })
    .sort((x, y) => x.pattern.localeCompare(y.pattern));
}

function kindOf(segments: string[]): RouteKind {
  const [head] = segments;
  if (head === "cron") return "cron";
  if (head === "webhooks" || segments.includes("webhook")) return "webhook";
  if (head === "auth") return "auth";
  if (head === "platform") return "platform";
  if (segments.includes("[token]") || head === "public" || head === "badge" || head === "embed") return "token";
  return "app";
}

/**
 * What to put in each dynamic segment. Ids name the VICTIM's rows: the question is whether the
 * attacker can reach them. A `[token]` is the opposite: it is a credential the holder already has,
 * so it is the ATTACKER's own token, and the question is whether it reaches the victim's data.
 */
function fill(param: string, before: string[], attacker: SideIds, victim: SideIds): string | null {
  const parent = before.filter((s) => !s.startsWith("[")).join("/");
  const last = before[before.length - 1] ?? "";
  const inWiki = before.includes("wiki") || before.includes("[token]");
  switch (param) {
    case "slug":
      if (last === "clients") return victim.clientSlug;
      // A client's brand, to draw social images with (§444).
      if (parent === "social/brands") return victim.clientSlug;
      // A public profile's photo (/api/u/<slug>/avatar): public by design, so this checks it
      // never serves more than the photo.
      if (last === "u") return victim.profileSlug;
      return null;
    case "clientId":
      if (parent.startsWith("support/clients")) return victim.supportClient;
      if (last === "summary") return victim.client;
      return null;
    case "token": {
      if (before[0] === "wiki" || before[0] === "public" && last === "wiki-items") return attacker.wikiToken;
      if (before[0] === "docs") return attacker.documentToken;
      if (before[0] === "onboarding") return attacker.onboardingToken;
      if (["report", "badge/pulse", "public/pulse/report"].includes(parent)) return attacker.scanShareToken;
      if (parent === "public/heartbeat") return attacker.heartbeatToken;
      if (parent === "integration-connect") return attacker.integrationToken;
      if (parent === "integration-push") return attacker.pushKey;
      if (parent === "integration-hook") return attacker.hookKey;
      // A deletion export link (§420): signed, so any token we can make up must be refused.
      if (parent === "workspace-export") return "iso-not-a-real-export-token";
      return null;
    }
    case "scanId":
      return victim.scan;
    // A picture Pulse took of a page (§476), through the scan or its shared report.
    case "key":
      return last === "images" ? "0-390" : null;
    case "sheetId":
      return victim.sheet;
    case "rowId":
      return victim.sheetRow;
    case "convId":
      return victim.conversation;
    case "userId":
      return victim.user;
    case "platformId":
      return victim.platform;
    case "loginId":
      return victim.platformLogin;
    case "designId":
      return victim.design;
    case "linkId":
      return victim.documentLink;
    case "ticketId":
      return victim.ticket;
    case "taskId":
      return victim.task;
    case "releaseId":
      return victim.release;
    case "studyId":
      return victim.study;
    case "incidentId":
      return victim.monitorIncident;
    case "monitorId":
      return inWiki ? victim.wikiMonitor : victim.monitor;
    case "journeyId":
      return victim.journey;
    case "runId":
      return before.includes("journeys") ? victim.journeyRun : null;
    case "placementId":
      return victim.placement;
    case "assessmentId":
      return victim.vetting;
    case "docId":
      return victim.staffDocument;
    case "commentId":
      return before.includes("intake-items") ? victim.intakeComment : victim.documentComment;
    case "pageId":
      return victim.textPage;
    case "versionId":
      return before.includes("code") ? victim.codeVersion : victim.documentVersion;
    case "moduleId":
      return before.includes("code") ? victim.codeModule : null;
    case "variantId":
      return victim.codeVariant;
    case "uploadId":
    case "jobId":
      return parent.startsWith("os/") ? victim.osUpload : null;
    // Every /api/os route needs a phone, worker or host bearer this suite never sends, so these
    // are refused before any lookup. Filled with the victim's nearest real row all the same.
    case "meetingId":
      return parent.startsWith("os/") ? victim.meeting : null;
    case "itemId":
    case "actionId":
    case "memoryId":
    case "hostId":
    case "sessionId":
    case "approvalId":
      return parent.startsWith("os/") ? victim.osUpload : null;
    case "index":
      return parent.startsWith("os/") ? "0" : null;
    // A Drive file under a client wiki's Invoices folder (§390). There is no Drive in this suite, so
    // a well-formed id: the route still has to resolve the slug in the caller's own business (or the
    // caller's own token) before it would touch Drive, and that is what this proves.
    case "fileId":
      return before.includes("invoices") ? "1VictimInvoiceFile00000000" : null;
    case "id":
      return ID_BY_PARENT[stripParams(before)]?.(victim) ?? null;
    default:
      return null;
  }
}

function stripParams(before: string[]): string {
  return before.map((s) => (s.startsWith("[") ? "*" : s)).join("/");
}

const ID_BY_PARENT: Record<string, (v: SideIds) => string> = {
  documents: (v) => v.document,
  proposals: (v) => v.document,
  tasks: (v) => v.task,
  "feature-blocks": (v) => v.featureBlock,
  milestones: (v) => v.milestone,
  "codeclear/candidates": (v) => v.candidate,
  staff: (v) => v.candidate,
  "devsignal/data-requests": (v) => v.vettingRequest,
  "team/members": (v) => v.member,
  "team/invites": (v) => v.invite,
  messages: (v) => v.message,
  "backstage/leave": (v) => v.leave,
  "backstage/expenses": (v) => v.expense,
  "backstage/absences": (v) => v.absence,
  handbook: (v) => v.handbook,
  snippets: (v) => v.snippet,
  "rate-card/people": (v) => v.rateCardPerson,
  "desk/reminders": (v) => v.reminder,
  "my-work/items": (v) => v.myWorkItem,
  "my-work/lists": (v) => v.myWorkList,
  "social/posts": (v) => v.socialPost,
  "social/photos": (v) => v.socialPhoto,
  "clients/onboarding-links": (v) => v.onboarding,
  "clients/*/wiki/intake-items": (v) => v.intakeItem,
  "wiki/*/intake-items": (v) => v.intakeItem,
  "clients/*/wiki/monitors": (v) => v.wikiMonitor,
  "clients/*/wiki/documents": (v) => v.wikiDocument,
  "wiki/*/documents": (v) => v.wikiDocument,
  "clients/*/wiki/changelog": (v) => v.changelog,
  "clients/*/wiki/course-requests": (v) => v.courseRequest,
  "clients/*/meetings": (v) => v.meeting,
  // A phone recording (§449). The victim's own one, so only the ownership check can refuse it.
  recordings: (v) => v.meeting,
  "clients/*/crm/actions": (v) => v.leadAction,
  "clients/*/projects": (v) => v.project,
  "clients/*/integrations": (v) => v.integrationConnection,
  "clients/*/wiki/updates": (v) => v.weeklyUpdate,
  "platform/workspaces": (v) => v.workspace,
  "platform/billing/workspaces": (v) => v.workspace,
  templates: (v) => v.template,
  "dispatch/conversations": (v) => v.dispatchConversation,
  "dispatch/actions": (v) => v.dispatchAction,
  "dispatch/memories": (v) => v.dispatchMemory,
  "dispatch/library": (v) => v.libraryFile,
  "dispatch/tuning": (v) => v.dispatchRating,
  "dispatch/tuning/tests": (v) => v.dispatchTest,
};

export type Planned = {
  route: RouteInfo;
  method: Method;
  attacker: Side;
  victim: Side;
  path: string;
  params: Record<string, string>;
  /** False when a segment couldn't be filled; the call still runs but proves nothing about isolation. */
  covered: boolean;
};

/**
 * GET runs on every route. Writes run only where the path names a victim row: a write with no
 * victim id lands in the attacker's own business, which is not this suite's question.
 */
export function plan(routes: RouteInfo[], attacker: Side): Planned[] {
  const victim = OTHER[attacker];
  const out: Planned[] = [];
  for (const route of routes) {
    if (route.kind === "cron" || route.kind === "webhook" || route.kind === "auth") continue;
    const params: Record<string, string> = {};
    let covered = true;
    route.segments.forEach((seg, idx) => {
      if (!seg.startsWith("[")) return;
      const name = seg.replace(/^\[\.{0,3}|\]$/g, "");
      const value = fill(name, route.segments.slice(0, idx), IDS[attacker], IDS[victim]);
      params[name] = value ?? `iso-unmapped-${name}`;
      if (value === null) covered = false;
    });
    const path = "/api/" + route.segments.map((s) => (s.startsWith("[") ? params[s.replace(/^\[\.{0,3}|\]$/g, "")] : s)).join("/");
    const victimIdInPath = route.params.some((p) => p !== "token") && covered;
    for (const method of route.methods) {
      if (method !== "GET" && !victimIdInPath) continue;
      out.push({ route, method, attacker, victim, path, params, covered });
    }
  }
  return out;
}

export type Verdict = "refused" | "rejected" | "isolated" | "LEAK" | "WROTE" | "error" | "uncovered";

export type Outcome = Planned & { status: number | null; verdict: Verdict; wrote: boolean; note?: string };

const CALL_TIMEOUT_MS = 15_000;
const BODY_LIMIT = 2_000_000;

async function readBody(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + 3_000;
  while (text.length < BODY_LIMIT && Date.now() < deadline) {
    const chunk = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), 1_000))]);
    if (!chunk || chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  await reader.cancel().catch(() => undefined);
  return text;
}

export type CallResult = { status: number | null; body: string; error?: string; response?: Response };

/**
 * Call one handler as a Super Admin of `side`. A write carries `body`: JSON, a multipart form or
 * raw bytes, the same shape the app sends (tests/isolation/bodies.ts, §369). A write with no body
 * of its own gets `{}`, which most routes refuse on shape: that proves nothing, so it is counted.
 */
export async function callAs(
  side: Side,
  method: Method,
  file: string,
  path: string,
  params: Record<string, string>,
  body?: Body,
  /** Hand back the Response unread (a streamed download), instead of its first 2MB as text. */
  raw = false,
): Promise<CallResult> {
  const who = identity(side);
  const headers = new Headers({
    "x-foundry-user-id": who.id,
    "x-foundry-user-email": who.email,
    "x-foundry-user-role": who.role,
    "x-foundry-user-workspace": who.workspaceId,
  });
  let payload: BodyInit | undefined;
  if (body && "form" in body) {
    // Serialised here so the request carries a content-length, as a browser's does: some upload
    // routes refuse a body without one (411) before any check that matters.
    const encoded = new Request("http://localhost/", { method: "POST", body: body.form() });
    headers.set("content-type", encoded.headers.get("content-type") ?? "multipart/form-data");
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    headers.set("content-length", String(bytes.byteLength));
    payload = bytes;
  } else if (body && "bytes" in body) {
    headers.set("content-type", body.type);
    headers.set("content-length", String(body.bytes.byteLength));
    payload = new Uint8Array(body.bytes);
  } else if (body && "json" in body) {
    headers.set("content-type", "application/json");
    payload = JSON.stringify(body.json);
  } else if (method !== "GET" && method !== "DELETE") {
    headers.set("content-type", "application/json");
    payload = "{}";
  } else {
    headers.set("content-type", "application/json");
  }
  ctx.session = { user: { id: who.id, email: who.email, workspaceId: who.workspaceId, role: who.role } };
  ctx.headers = headers;
  const req = new NextRequest(`http://localhost${path}`, { method, headers, body: payload });
  try {
    const mod = (await import(file)) as Record<string, unknown>;
    const handler = mod[method] as ((r: NextRequest, c: { params: Promise<Record<string, string>> }) => Promise<Response>) | undefined;
    if (typeof handler !== "function") return { status: null, body: "", error: "no handler export" };
    const res = await Promise.race([
      handler(req, { params: Promise.resolve(params) }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), CALL_TIMEOUT_MS)),
    ]);
    if (raw) return { status: res.status, body: "", response: res };
    return { status: res.status, body: await readBody(res) };
  } catch (err) {
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : null;
    return { status, body: "", error: err instanceof Error ? err.message : String(err) };
  }
}

/** Call one planned route as its attacker, with the realistic body for that route if there is one. */
export async function call(p: Planned): Promise<CallResult> {
  const body = p.method === "GET" ? undefined : bodyFor(p.method, p.route.pattern, IDS[p.attacker], IDS[p.victim]);
  return callAs(p.attacker, p.method, p.route.file, p.path, p.params, body);
}

export function judge(p: Planned, r: { status: number | null; body: string; error?: string }, wrote: boolean): Verdict {
  if (r.body.includes(MARK(p.victim))) return "LEAK";
  if (wrote) return "WROTE";
  if (!p.covered) return "uncovered";
  if (r.status === null) return "error";
  if (r.status === 401 || r.status === 403 || r.status === 404) return "refused";
  if (r.status >= 500) return "error";
  if (r.status >= 400) return "rejected";
  return "isolated";
}

export const keyOf = (o: Pick<Outcome, "method" | "route" | "attacker" | "victim">) =>
  `${o.method} ${o.route.pattern} ${o.attacker}→${o.victim}`;
