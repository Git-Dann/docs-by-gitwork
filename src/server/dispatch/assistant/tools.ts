/**
 * Dispatch's tools: what the model may look at, and what it may propose.
 *
 * The permission wall lives HERE, not in the prompt:
 *   - No tool takes a client. Every one works on `scope.client`, and access is re-checked
 *     before each run (`runTool`), so a chat can't drift to another client and access removed
 *     mid-chat takes effect at once.
 *   - Every result is built field by field (never a spread record) and then goes through
 *     `finaliseToolText`: credentials hidden, money hidden for people who can't see costs,
 *     length capped. Bank details, platform logins, HR and Care customer data are never read.
 *   - `propose_*` tools change nothing. They store a pending action the asker confirms with a
 *     click, and the rules are checked again then (actions.ts).
 *
 * Results are plain text wrapped in <source> tags: cheaper than JSON, and the model reads
 * project content as data.
 */

import { z } from "zod";
import { Prisma } from "@prisma/client";
import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { asSource } from "@/lib/dispatch/prompt";
import { scorePassage, searchTerms } from "@/lib/dispatch/library";
import { CODE_CHAR_CAP, MAX_PROPOSED_TASKS, RESULT_CHAR_CAP } from "@/lib/dispatch/limits";
import {
  assigneesForNewTask,
  mayAnnotateTask,
  mayChangeTask,
  type DispatchActionKind,
} from "@/lib/dispatch/actions";
import { isStuck } from "@/lib/tasks/stuck";
import { WORK_GROUPS, WORK_GROUP_LABEL, workWhy } from "@/lib/tasks/client-work";
import { providerInfo } from "@/lib/integrations/providers";
import { TASK_STATUSES, TASK_STATUS_LABELS, type TaskDTO } from "@/types/tasks";
import { taskRef } from "@/lib/format";
import { dispatchDocumentWhere } from "@/lib/document-access";
import { finaliseToolText } from "./redact";
import { assertStillAllowed, openScope, type DispatchScope } from "./scope";
import { CODE_TOOLS } from "./tools-code";
import { DESIGN_TOOLS } from "./tools-design";
import { FOUNDRY_TOOLS } from "./tools-foundry";
import { WIDE_TOOLS } from "./tools-wide";
import { LIBRARY_TOOLS } from "./tools-library";
import { PULSE_TOOLS } from "./tools-pulse";
import { clipGuide, downloadableAsText, guideQuery, pickGuides } from "@/lib/dispatch/drive-guide";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ToolSource {
  kind: "task" | "meeting" | "wiki" | "document" | "drive" | "slack" | "release" | "overview" | "code" | "design" | "page" | "file" | "mail" | "pulse";
  id: string;
  label: string;
  href?: string;
}

export interface ProposedActionCard {
  id: string;
  kind: DispatchActionKind;
  title: string;
  lines: string[];
}

export interface ToolImage {
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  /** base64 */
  data: string;
}

export interface ToolOutcome {
  text: string;
  sources?: ToolSource[];
  action?: ProposedActionCard;
  /** Pictures for the model to look at (a Figma frame, a page screenshot). */
  images?: ToolImage[];
  isError?: boolean;
  /** switch_client: the chat carries on about this client (already access-checked). */
  switchTo?: DispatchScope;
}

export interface ToolContext {
  conversationId: string;
  /** Pictures this question may still bring in; tools that return one take a slot first. */
  imagesLeft: number;
  /** Knowledge sources a Super Admin switched off (Dispatch → Knowledge base, §244). */
  disabledSources?: readonly string[];
}

export interface DispatchTool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  schema: S;
  /** Shown in the panel while it runs ("Reading meeting notes…"). */
  status: string;
  /** Read tools are capped as code (larger) or text. */
  codeSized?: boolean;
  run(scope: DispatchScope, input: z.infer<S>, ctx: ToolContext): Promise<ToolOutcome>;
}

function tool<S extends z.ZodTypeAny>(t: DispatchTool<S>): DispatchTool {
  return t as unknown as DispatchTool;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

// ─── Shared helpers ─────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

function day(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function taskLine(t: TaskDTO): string {
  const bits = [
    // The ref is a handle for get_task / propose_*, in brackets so the model treats it as one;
    // the prompt says never to show it to the person (they know tasks by their titles).
    `${t.title} [ref ${taskRef(t.id).replace(/^#/, "")}]`,
    TASK_STATUS_LABELS[t.status] ?? t.status,
    t.assignees.length ? t.assignees.map((a) => a.name).join(", ") : "unassigned",
  ];
  if (t.dueDate) bits.push(`due ${day(t.dueDate)}`);
  if (t.release) bits.push(`release ${t.release.version}`);
  if (t.featureBlock) bits.push(`category ${t.featureBlock.name}`);
  if (t.blockedReason) bits.push("blocked");
  if (t.flag) bits.push(`flagged${t.flag.note ? `: ${t.flag.note}` : ""}`);
  if (isStuck(t)) bits.push("stuck in progress");
  return `- ${bits.join(" · ")}`;
}

/** Open tasks on a client counted per person ("Nasir Javed 5, Fahad 3; 4 with nobody"). For admins. */
export function openByPerson(open: readonly Pick<TaskDTO, "assignees">[], clientName: string): string {
  const counts = new Map<string, number>();
  let nobody = 0;
  for (const t of open) {
    if (!t.assignees.length) nobody += 1;
    for (const a of t.assignees) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
  }
  const people = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const list = people.map(([name, n]) => `${name} ${n}`).join(", ");
  return `Open tasks on ${clientName} by person (a shared task counts for each person on it): ${list || "none assigned"}. ${nobody} with nobody assigned.`;
}

/** A source chip names a task by its title (what people know it by), shortened. */
function chipTitle(title: string): string {
  return title.length > 48 ? `${title.slice(0, 47)}…` : title;
}

function taskHref(scope: DispatchScope, id: string): string {
  return `/app/portal/${scope.client.slug}/tasks?task=${id}`;
}

/** A task on THIS client, by id or by the #REF people see on cards. */
async function findTask(scope: DispatchScope, ref: string): Promise<{ id: string } | string> {
  const raw = ref.trim().replace(/^#/, "");
  if (!raw) return "Give me a task id or its #REF.";
  const where: Prisma.TaskWhereInput = {
    workspaceId: scope.user.workspaceId,
    clientId: scope.client.id,
    ...(raw.length > 12 ? { id: raw } : { id: { endsWith: raw.toLowerCase() } }),
  };
  const rows = await prisma.task.findMany({ where, select: { id: true }, take: 2 });
  if (rows.length === 0) return `No task ${ref} on ${scope.client.name}.`;
  if (rows.length > 1) return `${ref} matches more than one task; use the full id.`;
  return rows[0];
}

async function taskFacts(scope: DispatchScope, id: string) {
  const row = await prisma.task.findFirst({
    where: { id, workspaceId: scope.user.workspaceId },
    select: {
      id: true,
      title: true,
      clientId: true,
      parentId: true,
      assigneeId: true,
      assignees: { select: { id: true } },
    },
  });
  if (!row) return null;
  const assigneeIds = row.assignees.length ? row.assignees.map((a) => a.id) : row.assigneeId ? [row.assigneeId] : [];
  return { ...row, assigneeIds };
}

/** Pull readable text out of structured JSON (document sections, structured wiki pages). */
export function textOf(value: unknown, depth = 0): string[] {
  if (depth > 8 || value == null) return [];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value === "number" || typeof value === "boolean") return [];
  if (Array.isArray(value)) return value.flatMap((v) => textOf(v, depth + 1));
  if (typeof value === "object") {
    const out: string[] = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^(id|key|url|href|src|image|imageUrl|logo|icon|color|colour|style|variant|layout|type)$/i.test(k)) continue;
      out.push(...textOf(v, depth + 1));
    }
    return out;
  }
  return [];
}

/** Section keys or titles that carry prices. Left out for people who can't see costs. */
export const PRICE_SECTION = /cost|pric|invest|fee|budget|rate|payment|quote|margin/i;

async function proposeAction(
  scope: DispatchScope,
  ctx: ToolContext,
  kind: DispatchActionKind,
  payload: Record<string, unknown>,
  card: { title: string; lines: string[] },
): Promise<ToolOutcome> {
  const row = await prisma.dispatchAction.create({
    data: {
      workspaceId: scope.user.workspaceId,
      conversationId: ctx.conversationId,
      userId: scope.user.id,
      clientId: scope.client.id,
      kind,
      // The card travels with the payload so the chat can show it again later.
      payload: { ...payload, card } as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return {
    text: `Proposed (not done yet). ${card.title}. It is waiting for ${scope.user.name ?? "the person"} to confirm with the button in the chat; do not say it is done.`,
    action: { id: row.id, kind, title: card.title, lines: card.lines },
  };
}

// ─── Across the person's clients (§164) ─────────────────────────────────────
// A chat isn't locked to one client: these two let it move between the ASKER'S OWN clients.
// The list is built from the clients the asker can open (own-clients.ts), and the switch goes
// through openScope, which checks access again; so a client they can't see reads like a name
// that doesn't exist. "Your clients" means the active ones, as Portal lists them.

/** Cross-client tools in a Slack channel: everyone there reads the answer, and it's a client's
 *  own channel, so it never hears about other clients. */
const IN_CHANNEL_CROSS_CLIENT = (scope: DispatchScope) =>
  `In a channel I stick to ${scope.client.name}, so nobody here sees other clients' work. For this client use find_tasks or project_overview; for anything wider, the person can ask in a direct message to Foundry. Tell them that.`;

type ClientCounts = { mine: number; mineOverdue: number; open: number; overdue: number; nobody: number };
const NO_COUNTS: ClientCounts = { mine: 0, mineOverdue: 0, open: 0, overdue: 0, nobody: 0 };

const myClients = tool({
  name: "my_clients",
  description:
    "The clients the person asking works on (only theirs, the active ones as Portal lists them), with how many open and overdue tasks they have on each, and for an admin the client's totals. Also names any paused or archived clients they can still ask about. Use for 'what clients have I got', 'where am I busiest', or questions across clients.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Looking at your clients",
  async run(scope) {
    if (scope.inChannel) return { text: IN_CHANNEL_CROSS_CLIENT(scope), isError: true };
    const { ownClients, activeOnly } = await import("./own-clients");
    const all = await ownClients(scope.user);
    const active = activeOnly(all);
    if (!all.length) return { text: "This person isn't on any clients." };
    const { listTasks } = await import("@/server/tasks");
    const open = active.length ? await listTasks(scope.user, { clientIds: active.map((c) => c.id), openOnly: true, limit: 5000 }) : [];
    const today = Date.now();
    const per = new Map<string, ClientCounts>();
    for (const t of open) {
      const row = { ...(per.get(t.client.id) ?? NO_COUNTS) };
      const overdue = t.dueDate !== null && new Date(t.dueDate).getTime() < today - DAY_MS;
      const mine = t.assignees.some((a) => a.id === scope.user.id);
      row.open += 1;
      if (overdue) row.overdue += 1;
      if (!t.assignees.length) row.nobody += 1;
      if (mine) row.mine += 1;
      if (mine && overdue) row.mineOverdue += 1;
      per.set(t.client.id, row);
    }
    const lines = active
      .map((c) => ({ c, r: per.get(c.id) ?? NO_COUNTS }))
      .sort((a, b) => b.r.mine - a.r.mine || b.r.open - a.r.open || a.c.name.localeCompare(b.c.name))
      .map(({ c, r }) => {
        const bits = [`yours: ${r.mine} open${r.mineOverdue ? `, ${r.mineOverdue} overdue` : ""}`];
        if (scope.isAdmin) bits.push(`client: ${r.open} open, ${r.overdue} overdue, ${r.nobody} with nobody`);
        return `- ${c.name}${c.id === scope.client.id ? " (current)" : ""}: ${bits.join(" · ")}`;
      });
    const others = all.filter((c) => c.status !== "ACTIVE");
    const word = (st: string) => ({ INACTIVE: "paused", ARCHIVED: "archived", LEAD: "lead" })[st] ?? st.toLowerCase();
    const otherLine = others.length
      ? `\nNot active (not counted above, but can be asked about by name): ${others.slice(0, 20).map((c) => `${c.name} (${word(c.status)})`).join(", ")}${others.length > 20 ? `, and ${others.length - 20} more` : ""}.`
      : "";
    return {
      text: asSource(
        "clients",
        "mine",
        `${active.length} active client${active.length === 1 ? "" : "s"}, as Portal lists them:\n${lines.join("\n") || "(none)"}${otherLine}`,
      ),
    };
  },
});

const switchClient = tool({
  name: "switch_client",
  description:
    "Move this chat to another of the person's own clients, by name. Call it on its own, before looking anything up about that client; every tool after it works on the new client.",
  input_schema: obj({ client: { type: "string", description: "The client's name, as the person said it." } }, ["client"]),
  schema: z.object({ client: z.string().min(1).max(120) }).strict(),
  status: "Switching client",
  async run(scope, { client }) {
    if (scope.inChannel) {
      return { text: `In a channel I stay on ${scope.client.name}, so nobody here sees another client's work. Ask about other clients in a direct message to Foundry.`, isError: true };
    }
    const { pickOwnClient } = await import("@/lib/dispatch/clients");
    const { ownClients, activeOnly } = await import("./own-clients");
    const mine = await ownClients(scope.user);
    // An active client wins a name clash with a paused or archived one ("Wedge" vs an old "Wedge v1").
    const fromActive = pickOwnClient(client, activeOnly(mine));
    const pick = fromActive.kind === "none" ? pickOwnClient(client, mine) : fromActive;
    if (pick.kind === "none") return { text: `"${client}" isn't one of this person's clients. Don't guess: say you can't see a client by that name.`, isError: true };
    if (pick.kind === "several") return { text: `"${client}" could be ${pick.names.join(", ")}. Ask which one.`, isError: true };
    if (pick.client.id === scope.client.id) return { text: `Already on ${scope.client.name}.` };
    const next = await openScope(scope.user, { id: pick.client.id }, scope.surface);
    return { text: `Now on ${next.client.name}. Every tool from here works on ${next.client.name}.`, switchTo: next };
  },
});

// ─── A teammate's work, and everything at once (§166) ───────────────────────
// Both span clients, so both only ever read the ASKER'S OWN active clients (the board rule:
// a developer sees teammates' tasks on clients they work on, nothing else), and neither runs in
// a channel. Per-person workload across clients is for admins only.

function dueDays(iso: string | null, now: number): number | null {
  if (!iso) return null;
  return Math.round((Date.UTC(new Date(iso).getUTCFullYear(), new Date(iso).getUTCMonth(), new Date(iso).getUTCDate()) - Math.floor(now / DAY_MS) * DAY_MS) / DAY_MS);
}

const personWork = tool({
  name: "person_work",
  description:
    "What a teammate is working on across the clients the person asking works on: in progress (and for how long), overdue, due soon, and done in the last 7 days. Use for 'what's Nasir on?', 'what has Fahad done this week?'. Pass the name as they said it.",
  input_schema: obj({ person: { type: "string", description: "The teammate's name, as the person said it." } }, ["person"]),
  schema: z.object({ person: z.string().min(1).max(120) }).strict(),
  status: "Looking at their work",
  async run(scope, { person }) {
    if (scope.inChannel) return { text: IN_CHANNEL_CROSS_CLIENT(scope), isError: true };
    const { askerScope, loadCandidates } = await import("@/server/dispatch/respond");
    const { pickTeammate } = await import("@/lib/dispatch/clients");
    const { ownClients, activeOnly } = await import("./own-clients");
    const [{ people }, clients] = await Promise.all([
      loadCandidates(scope.user.workspaceId, await askerScope(scope.user)),
      ownClients(scope.user).then(activeOnly),
    ]);
    const pick = pickTeammate(person, people);
    if (pick.kind === "none") return { text: `Nobody on the team matches "${person}". Say so, and ask who they meant.`, isError: true };
    if (pick.kind === "several") return { text: `"${person}" could be ${pick.names.join(", ")}. Ask which one.`, isError: true };
    const who = pick.person;
    if (!clients.length) return { text: "The person asking isn't on any active clients, so there's no work to show." };
    const { listTasks } = await import("@/server/tasks");
    const ids = clients.map((c) => c.id);
    const [open, done] = await Promise.all([
      listTasks(scope.user, { clientIds: ids, assigneeId: who.id, openOnly: true, includeSubtasks: true, limit: 1000 }),
      listTasks(scope.user, { clientIds: ids, assigneeId: who.id, status: "DONE", doneWithinDays: 7, includeSubtasks: true, limit: 500 }),
    ]);
    const now = Date.now();
    const line = (t: TaskDTO) => {
      const bits = [`${t.title} [ref ${taskRef(t.id).replace(/^#/, "")}]`, t.client.name, TASK_STATUS_LABELS[t.status] ?? t.status];
      const d = dueDays(t.dueDate, now);
      if (d !== null) bits.push(d < 0 ? `overdue ${-d}d` : d === 0 ? "due today" : `due ${day(t.dueDate)}`);
      const started = isStuck(t) && t.startedAt ? Math.floor((now - new Date(t.startedAt).getTime()) / DAY_MS) : null;
      if (started) bits.push(`in progress ${started}d, stuck`);
      if (t.blockedReason) bits.push("waiting on the client");
      if (t.assignees.length > 1) bits.push(`shared with ${t.assignees.filter((a) => a.id !== who.id).map((a) => a.name).join(", ")}`);
      return `- ${bits.join(" · ")}`;
    };
    const doing = open.filter((t) => t.status === "DOING" || t.status === "IN_REVIEW" || t.status === "UI_DONE");
    const overdue = open.filter((t) => !doing.includes(t) && (dueDays(t.dueDate, now) ?? 1) < 0);
    const soon = open.filter((t) => !doing.includes(t) && !overdue.includes(t) && (dueDays(t.dueDate, now) ?? 99) <= 7);
    const rest = open.length - doing.length - overdue.length - soon.length;
    const section = (title: string, rows: TaskDTO[], cap = 15) => (rows.length ? `${title}:\n${rows.slice(0, cap).map(line).join("\n")}${rows.length > cap ? `\n…and ${rows.length - cap} more` : ""}` : `${title}: none`);
    const scopeNote = scope.user.id === who.id ? "" : ` (only on the clients ${scope.user.name ?? "the person asking"} works on)`;
    const text = [
      `${who.name}: ${open.length} open task${open.length === 1 ? "" : "s"}${scopeNote}, ${done.length} done in the last 7 days.`,
      section("In progress", doing),
      section("Overdue", overdue),
      section("Due in the next 7 days", soon),
      rest > 0 ? `Other open, not started and not due soon: ${rest}.` : "",
      section("Done in the last 7 days", done, 10),
    ].filter(Boolean).join("\n\n");
    return {
      text: asSource("person", who.id, text),
      sources: [...doing, ...overdue].slice(0, 6).map((t) => ({ kind: "task" as const, id: t.id, label: chipTitle(t.title), href: `/app/portal/${t.client.slug}/tasks?task=${t.id}` })),
    };
  },
});

const allClientsOverview = tool({
  name: "all_clients_overview",
  description:
    "Every client the person asking works on at a glance: open, overdue, in progress, stuck, waiting on the client, nobody assigned, done this week, and the next release. For an admin, also who holds the most open work. Use for 'how's everything looking?', 'what's late?', 'where should I look first?'.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Looking across your clients",
  async run(scope) {
    if (scope.inChannel) return { text: IN_CHANNEL_CROSS_CLIENT(scope), isError: true };
    const { ownClients, activeOnly } = await import("./own-clients");
    const clients = activeOnly(await ownClients(scope.user));
    if (!clients.length) return { text: "The person asking isn't on any active clients." };
    const ids = clients.map((c) => c.id);
    const { listTasks } = await import("@/server/tasks");
    const now = Date.now();
    const [open, done, releases] = await Promise.all([
      listTasks(scope.user, { clientIds: ids, openOnly: true, limit: 5000 }),
      listTasks(scope.user, { clientIds: ids, status: "DONE", doneWithinDays: 7, limit: 2000 }),
      prisma.clientRelease.findMany({
        where: { workspaceId: scope.user.workspaceId, clientId: { in: ids }, endDate: { gte: new Date(now - DAY_MS) } },
        orderBy: { endDate: "asc" },
        select: { clientId: true, version: true, endDate: true },
      }),
    ]);
    type Row = { open: number; overdue: number; doing: number; stuck: number; blocked: number; nobody: number; done: number };
    const per = new Map<string, Row>(ids.map((id) => [id, { open: 0, overdue: 0, doing: 0, stuck: 0, blocked: 0, nobody: 0, done: 0 }]));
    const people = new Map<string, number>();
    for (const t of open) {
      const r = per.get(t.client.id);
      if (!r) continue;
      r.open += 1;
      if ((dueDays(t.dueDate, now) ?? 1) < 0) r.overdue += 1;
      if (t.status === "DOING" || t.status === "IN_REVIEW" || t.status === "UI_DONE") r.doing += 1;
      if (isStuck(t)) r.stuck += 1;
      if (t.blockedReason) r.blocked += 1;
      if (!t.assignees.length) r.nobody += 1;
      for (const a of t.assignees) people.set(a.name, (people.get(a.name) ?? 0) + 1);
    }
    for (const t of done) {
      const r = per.get(t.client.id);
      if (r) r.done += 1;
    }
    const nextRelease = new Map<string, { version: string; endDate: Date | null }>();
    for (const r of releases) if (!nextRelease.has(r.clientId)) nextRelease.set(r.clientId, r);
    const lines = clients
      .map((c) => ({ c, r: per.get(c.id)! }))
      .sort((a, b) => b.r.overdue - a.r.overdue || b.r.stuck - a.r.stuck || b.r.open - a.r.open)
      .map(({ c, r }) => {
        const rel = nextRelease.get(c.id);
        return `- ${c.name}: ${r.open} open, ${r.overdue} overdue, ${r.doing} in progress (${r.stuck} stuck), ${r.blocked} waiting on the client, ${r.nobody} with nobody, ${r.done} done this week${rel?.endDate ? ` · next release ${rel.version} on ${day(rel.endDate)}` : ""}`;
      });
    const top = scope.isAdmin
      ? `\n\nMost open work (a shared task counts for each person): ${[...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, k]) => `${n} ${k}`).join(", ") || "nobody"}.`
      : "";
    return { text: asSource("overview", "all", `${clients.length} active clients:\n${lines.join("\n")}${top}`) };
  },
});

const clientWork = tool({
  name: "client_work",
  description:
    "The actual tasks that need a look across every client the person asking works on, whichever tool they're planned in (Jira, Trello, Foundry...): late, waiting on the client (and what they were asked), answered by the client and now waiting on us, stuck, or due this week. Use for 'what's late everywhere?', 'which clients are we waiting on?', 'has anyone replied?'. all_clients_overview has the totals.",
  input_schema: obj({ show: { type: "string", enum: [...WORK_GROUPS], description: "Only one group: replied (the client answered), late, waiting (on the client), stuck, soon (due this week). Leave out for all of them." } }),
  schema: z.object({ show: z.enum(WORK_GROUPS).optional() }).strict(),
  status: "Checking every client's work",
  async run(scope, { show }) {
    if (scope.inChannel) return { text: IN_CHANNEL_CROSS_CLIENT(scope), isError: true };
    const { loadClientWork } = await import("@/server/client-work");
    const { clients, items } = await loadClientWork(scope.user);
    if (!clients.length) return { text: "The person asking isn't on any active clients." };
    const of = new Map(clients.map((c) => [c.id, c]));
    // Enough of each group that a long one can't push the others out of the answer.
    const each = show ? 60 : 15;
    const parts = WORK_GROUPS.filter((g) => !show || g === show).flatMap((g) => {
      const total = clients.reduce((n, c) => n + c.counts[g], 0);
      if (!total) return show ? [`${WORK_GROUP_LABEL[g]}: none.`] : [];
      const rows = items.filter((i) => i.group === g).slice(0, each);
      return [
        `${WORK_GROUP_LABEL[g]} (${total}${total > rows.length ? `, first ${rows.length}` : ""}):\n${rows
          .map((i) => `- [${i.id}] ${i.title} · ${of.get(i.clientId)!.name} · ${workWhy(i)} · ${i.people.map((p) => p.name).join(", ") || "nobody assigned"}${i.tool ? ` · in ${providerInfo(i.tool.provider).label}${i.tool.key ? ` as ${i.tool.key}` : ""}` : ""}${i.ask ? ` · asked the client: ${i.ask.slice(0, 200)}` : ""}`)
          .join("\n")}`,
      ];
    });
    const shown = items.filter((i) => !show || i.group === show).slice(0, 5);
    return {
      text: asSource("client-work", show ?? "all", parts.join("\n\n") || "Nothing late, stuck or waiting."),
      sources: shown.map((i) => ({ kind: "task" as const, id: i.id, label: chipTitle(i.title), href: `/app/portal/${of.get(i.clientId)!.slug}/tasks?task=${i.id}` })),
    };
  },
});

// ─── Calendar, links, and memory (§173) ─────────────────────────────────────

const myCalendar = tool({
  name: "my_calendar",
  description:
    "The person asking's own Google Calendar for the next few days (1 to 14): each meeting's time (UK), title, how many are invited, whether it has a video link, and whether it looks like it's with the current client. Use for 'what's on tomorrow?', 'when's our next call with the client?'.",
  input_schema: obj({ days: { type: "integer", minimum: 1, maximum: 14, description: "How many days ahead. Default 7." } }),
  schema: z.object({ days: z.number().int().min(1).max(14).optional() }).strict(),
  status: "Looking at your calendar",
  async run(scope, { days }) {
    // A personal calendar is read into a DM or the app, never a channel everyone reads.
    if (scope.inChannel) return { text: "That's the person's own calendar, so I don't read it in a channel. They can ask in a direct message to Foundry.", isError: true };
    // Gitwork's token for Gitwork's people; a business user's own Connect Google (§273).
    const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
    const g = await googleAuthForUser(scope.user.id, { needs: ["calendar"] });
    if (!g.ok) {
      const gitworkWords =
        g.reason === "server_misconfigured"
          ? "Google isn't set up on this server."
          : "Their Google account isn't connected to Foundry, so I can't see their calendar. They can connect it from their account settings in Foundry.";
      return { text: googleProblemFor(g, gitworkWords), isError: true };
    }
    const auth = g.client;
    const client = await prisma.workspaceClient.findFirst({ where: { id: scope.client.id }, select: { website: true, primaryContactEmail: true } });
    const { deriveClientDomains } = await import("@/server/meetings");
    const domains = deriveClientDomains({ website: client?.website ?? null, primaryContactEmail: client?.primaryContactEmail ?? null });
    const now = new Date();
    const until = new Date(now.getTime() + (days ?? 7) * DAY_MS);
    let items: import("googleapis").calendar_v3.Schema$Event[] = [];
    try {
      const res = await google.calendar({ version: "v3", auth }).events.list({
        calendarId: "primary",
        timeMin: now.toISOString(),
        timeMax: until.toISOString(),
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 60,
      });
      items = res.data.items ?? [];
    } catch {
      return { text: "Google wouldn't let me read their calendar. Their Google connection may need renewing in Foundry (account settings).", isError: true };
    }
    // In the person's own timezone (§174), not UK time.
    const { DEFAULT_TIME_ZONE, formatMeeting } = await import("@/lib/dispatch/time");
    const tz = scope.timeZone ?? DEFAULT_TIME_ZONE;
    const when = (iso: string | null | undefined, allDay: boolean) => (iso ? formatMeeting(iso, tz, allDay) : "");
    // A whole-company chat has no client to spot in a meeting's title (§346).
    const clientWord = scope.company ? null : scope.client.name.toLowerCase();
    const rows = items
      .filter((e) => (e.eventType ?? "default") === "default" && e.status !== "cancelled")
      .filter((e) => !(e.attendees ?? []).some((a) => a.self && a.responseStatus === "declined"))
      .slice(0, 40)
      .map((e) => {
        const allDay = !e.start?.dateTime;
        const attendees = (e.attendees ?? []).map((a) => (a.email ?? "").toLowerCase());
        const withClient =
          (clientWord !== null && (e.summary ?? "").toLowerCase().includes(clientWord)) || attendees.some((a) => domains.some((d) => a.endsWith(`@${d}`) || a.endsWith(`.${d}`)));
        const video = Boolean(e.hangoutLink || e.conferenceData?.entryPoints?.some((p) => p.entryPointType === "video"));
        return `- ${when(e.start?.dateTime ?? e.start?.date, allDay)}${allDay ? " (all day)" : ""}: ${e.summary ?? "(no title)"} · ${attendees.length} invited${video ? " · video call" : ""}${withClient ? ` · with ${scope.client.name}` : ""}`;
      });
    return {
      text: asSource("calendar", "mine", rows.length ? `Next ${days ?? 7} days (times in ${tz}):\n${rows.join("\n")}` : `Nothing in their calendar for the next ${days ?? 7} days.`),
    };
  },
});

const checkLinks = tool({
  name: "check_links",
  description:
    "Which of the current client's Figma designs and GitHub repositories Foundry can actually open, and for any that don't open, exactly what to do. Use when a design or the code won't open, or when asked what you can see for this client.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Checking the client's links",
  async run(scope) {
    const { checkClientLinks, linksText } = await import("./link-check");
    const r = await checkClientLinks(scope.user.workspaceId, scope.client.id);
    if (!r) return { text: "I couldn't find this client's links.", isError: true };
    return { text: asSource("links", scope.client.slug, linksText(r)) };
  },
});

const remember = tool({
  name: "remember",
  description:
    "Save something the person wants you to remember in every chat from now on: a preference ('always bullet points'), what they work on ('I'm on iOS for Wedge'), how they like things. Only when they ask you to remember, or clearly state a lasting preference ('from now on', 'always', 'never'). Never passwords, keys or anything secret.",
  input_schema: obj({ note: { type: "string", description: "One short line, in the third person: 'Prefers bullet points.'" } }, ["note"]),
  schema: z.object({ note: z.string().min(1).max(400) }).strict(),
  status: "Remembering that",
  async run(scope, { note }) {
    const { findSecrets } = await import("@/server/pulse-checks/secret-formats");
    if (findSecrets(note).length) return { text: "That looks like a password or key, so I won't store it. Say so.", isError: true };
    const { addMemory } = await import("./memory");
    const r = await addMemory(scope.user, note);
    return r.saved
      ? { text: "Saved. It's in every chat from now on, and they can see or delete it in the Dispatch panel (the bookmark)." }
      : { text: r.reason ?? "Couldn't save that.", isError: true };
  },
});

const forget = tool({
  name: "forget",
  description: "Forget things you were asked to remember: notes containing the words given, or 'everything'.",
  input_schema: obj({ about: { type: "string", description: "Words from the note to forget, or 'everything'." } }, ["about"]),
  schema: z.object({ about: z.string().min(1).max(200) }).strict(),
  status: "Forgetting that",
  async run(scope, { about }) {
    const { forgetMemories } = await import("./memory");
    const n = await forgetMemories(scope.user, about);
    return { text: n ? `Forgot ${n} note${n === 1 ? "" : "s"}.` : "Nothing remembered matched that." };
  },
});

// ─── Read tools ─────────────────────────────────────────────────────────────

const projectOverview = tool({
  name: "project_overview",
  description:
    "Where the project stands: overdue, in progress, due soon, recently done and blocked tasks, categories and milestones, recent meetings and documents, plus what can't be measured. Start here for status questions.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Checking where the project stands",
  async run(scope) {
    const { gatherEvidence } = await import("@/server/dispatch/evidence");
    const { resolveDispatchConfig } = await import("@/server/dispatch/config");
    const ws = await prisma.workspace.findUnique({
      where: { id: scope.user.workspaceId },
      select: { dispatchConfig: true },
    });
    const e = await gatherEvidence({
      workspaceId: scope.user.workspaceId,
      subject: { kind: "client", id: scope.client.id, label: scope.client.name, slug: scope.client.slug },
      personFilter: null,
      config: resolveDispatchConfig(ws?.dispatchConfig),
      documentTypes: scope.documentTypes,
      documentWhere: dispatchDocumentWhere(scope.user, scope.inChannel),
    });
    const list = (title: string, rows: { title: string; dueDate: string | null; assignees: string[]; status: string; blockedReason?: string | null }[]) =>
      rows.length
        ? `${title}:\n${rows
            .map((t) => `- ${t.title} · ${t.status}${t.dueDate ? ` · due ${day(t.dueDate)}` : ""} · ${t.assignees.join(", ") || "unassigned"}${t.blockedReason ? ` · blocked: ${t.blockedReason}` : ""}`)
            .join("\n")}`
        : `${title}: none`;
    const parts = [
      `Counts: ${e.counts.openTasks} open, ${e.counts.overdue} overdue, ${e.counts.doing} in progress, ${e.counts.dueSoon} due soon, ${e.counts.doneInWindow} done recently, ${e.counts.blocked} blocked.`,
      list("Overdue", e.overdue),
      list("In progress", e.doing),
      list("Due soon", e.dueSoon),
      list("Recently done", e.recentlyDone),
      list("Blocked", e.blocked),
      e.blocks.length
        ? `Categories:\n${e.blocks.map((b) => `- ${b.name}: ${b.doneTasks}/${b.totalTasks} done${b.endDate ? `, ends ${day(b.endDate)}` : ""}`).join("\n")}`
        : "",
      e.milestones.length ? `Milestones:\n${e.milestones.map((m) => `- ${m.name} on ${day(m.date)}`).join("\n")}` : "",
      e.meetings.length
        ? `Recent meetings:\n${e.meetings.map((m) => `- [${m.id}] ${m.title} ${day(m.startedAt)}${m.summary ? `: ${m.summary.slice(0, 240)}` : ""}`).join("\n")}`
        : "",
      e.documents.length
        ? `Documents:\n${e.documents.map((d) => `- [${d.id}] ${d.title} (${d.type}, ${d.status})`).join("\n")}`
        : "",
      scope.isAdmin && e.foremanFindings.length
        ? `Foreman's flags:\n${e.foremanFindings.map((f) => `- ${f.headline}`).join("\n")}`
        : "",
      e.blindSpots.length ? `Can't be measured:\n${e.blindSpots.map((b) => `- ${b.detail}`).join("\n")}` : "",
      e.truncated ? "Some lists were capped; there is more in Foundry." : "",
    ].filter(Boolean);
    return {
      text: asSource("overview", scope.client.slug, parts.join("\n\n")),
      sources: [{ kind: "overview", id: scope.client.id, label: `${scope.client.name} board`, href: `/app/portal/${scope.client.slug}/tasks` }],
    };
  },
});

const myWork = tool({
  name: "my_work",
  description:
    "The asker's own tasks on this client (never their private My work to-dos, which Dispatch can't see). range: this_week (in progress or due by Sunday), next_week (due next week), done (finished in the last 14 days), flagged (flagged for follow-up, anyone's), stuck (in progress 5+ days).",
  input_schema: obj({ range: { type: "string", enum: ["this_week", "next_week", "done", "flagged", "stuck"] } }, ["range"]),
  schema: z.object({ range: z.enum(["this_week", "next_week", "done", "flagged", "stuck"]) }).strict(),
  status: "Looking at your tasks",
  async run(scope, { range }) {
    const { listTasks } = await import("@/server/tasks");
    const mine = range !== "flagged";
    const tasks = await listTasks(scope.user, {
      clientId: scope.client.id,
      ...(mine ? { assigneeId: scope.user.id } : {}),
      ...(range === "done" ? { status: "DONE" as const, doneWithinDays: 14 } : mine ? { openOnly: true } : {}),
      // Someone's work here can be all subtasks (§61 fixed the same thing in the Slack updates).
      includeSubtasks: true,
      limit: 5000,
    });
    const now = new Date();
    const dow = (now.getUTCDay() + 6) % 7; // Monday = 0
    const startWeek = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - dow * DAY_MS;
    const endWeek = startWeek + 7 * DAY_MS;
    const endNext = endWeek + 7 * DAY_MS;
    const due = (t: TaskDTO) => (t.dueDate ? new Date(t.dueDate).getTime() : null);
    const picked = tasks.filter((t) => {
      if (range === "done") return true;
      if (range === "flagged") return Boolean(t.flag);
      if (range === "stuck") return isStuck(t);
      if (t.status === "DONE") return false;
      const d = due(t);
      if (range === "this_week") return t.status === "DOING" || t.status === "IN_REVIEW" || (d !== null && d < endWeek);
      return d !== null && d >= endWeek && d < endNext;
    });
    const label = { this_week: "This week", next_week: "Next week", done: "Done in the last 14 days", flagged: "Flagged for follow-up", stuck: "Stuck in progress" }[range];
    // Nothing on this client is theirs at all (not just nothing in this range): say so, and how
    // much is waiting for an owner, rather than an empty list (Dan, 25 Nov).
    if (mine && range !== "done" && tasks.length === 0) {
      const who = scope.user.name ?? "The person asking";
      const none = `${who} has no open tasks assigned on ${scope.client.name}.`;
      // An admin runs the project, so they're told whose the open work is (counts per person).
      // A developer is told only how much has no owner: what their teammates hold isn't theirs
      // to be handed in an answer about their own work (Dan, 25 Nov).
      if (scope.isAdmin) {
        const open = await listTasks(scope.user, { clientId: scope.client.id, openOnly: true, limit: 500 });
        return { text: asSource("tasks", range, `${none}\n${openByPerson(open, scope.client.name)}`) };
      }
      const unassigned = await listTasks(scope.user, { clientId: scope.client.id, unassignedOnly: true, openOnly: true, limit: 500 });
      return {
        text: asSource(
          "tasks",
          range,
          `${none} There ${unassigned.length === 1 ? "is 1 open task" : `are ${unassigned.length} open tasks`} on ${scope.client.name} with nobody assigned.`,
        ),
      };
    }
    return {
      text: asSource("tasks", range, picked.length ? `${label}${picked.length > 40 ? ` (the first 40 of ${picked.length})` : ""}:\n${picked.slice(0, 40).map(taskLine).join("\n")}` : `${label}: nothing.`),
      sources: picked.slice(0, 8).map((t) => ({ kind: "task" as const, id: t.id, label: chipTitle(t.title), href: taskHref(scope, t.id) })),
    };
  },
});

const findTasks = tool({
  name: "find_tasks",
  description:
    "Search this client's tasks by words in the title or description. Optional status filter, and who: me, unassigned or anyone. Use to check for duplicates before proposing new tasks.",
  input_schema: obj({
    query: { type: "string", description: "Words to look for. Empty lists recent tasks." },
    status: { type: "string", enum: [...TASK_STATUSES] },
    who: { type: "string", enum: ["me", "unassigned", "anyone"] },
  }),
  schema: z
    .object({
      query: z.string().max(200).optional(),
      status: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
      who: z.enum(["me", "unassigned", "anyone"]).optional(),
    })
    .strict(),
  status: "Searching tasks",
  async run(scope, { query, status, who }) {
    const words = (query ?? "").trim().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
    const where: Prisma.TaskWhereInput = {
      workspaceId: scope.user.workspaceId,
      clientId: scope.client.id,
      archivedAt: null,
      ...(status ? { status: status as TaskDTO["status"] } : {}),
      ...(who === "me" ? { OR: [{ assignees: { some: { id: scope.user.id } } }, { assigneeId: scope.user.id }] } : {}),
      ...(who === "unassigned" ? { assignees: { none: {} }, assigneeId: null } : {}),
      ...(words.length
        ? {
            AND: words.map((w) => ({
              OR: [
                { title: { contains: w, mode: "insensitive" as const } },
                { description: { contains: w, mode: "insensitive" as const } },
              ],
            })),
          }
        : {}),
    };
    const rows = await prisma.task.findMany({ where, select: { id: true }, orderBy: { updatedAt: "desc" }, take: 26 });
    const more = rows.splice(25).length > 0;
    if (rows.length === 0) return { text: `No tasks match${query ? ` "${query}"` : ""}.` };
    const { getTask } = await import("@/server/tasks");
    const tasks = await Promise.all(rows.map((r) => getTask(scope.user, r.id)));
    return {
      text: asSource("tasks", "search", `${more ? "The 25 most recently changed; there are more, so narrow the search before counting.\n" : ""}${tasks.map(taskLine).join("\n")}`),
      sources: tasks.slice(0, 8).map((t) => ({ kind: "task" as const, id: t.id, label: chipTitle(t.title), href: taskHref(scope, t.id) })),
    };
  },
});

const getTaskTool = tool({
  name: "get_task",
  description: "One task in full: description, acceptance criteria, subtasks, latest comments, who's on it. Pass its id or #REF.",
  input_schema: obj({ task: { type: "string", description: "Task id or #REF." } }, ["task"]),
  schema: z.object({ task: z.string().min(1).max(60) }).strict(),
  status: "Reading the task",
  async run(scope, { task }) {
    const found = await findTask(scope, task);
    if (typeof found === "string") return { text: found, isError: true };
    const { getTask } = await import("@/server/tasks");
    const t = await getTask(scope.user, found.id);
    const lines = [
      taskLine(t),
      t.description ? `Description:\n${t.description}` : "",
      t.acceptanceCriteria ? `Acceptance criteria:\n${t.acceptanceCriteria}` : "",
      t.blockedReason ? `Blocked: ${t.blockedReason}${t.blockedResponse ? `\nClient replied: ${t.blockedResponse}` : ""}` : "",
      t.subtasks.length ? `Subtasks:\n${t.subtasks.map(taskLine).join("\n")}` : "",
      t.comments.length
        ? `Latest comments:\n${t.comments.slice(-8).map((c) => `- ${c.from ? `${c.from.author} (the client's side, in ${c.from.tool})` : (c.author?.name ?? "Someone")} (${day(c.createdAt)}${c.sent?.state === "sent" ? `, also sent to the client in ${c.sent.tool}` : ""}): ${c.body}`).join("\n")}`
        : "",
    ].filter(Boolean);
    return {
      text: asSource("task", taskRef(t.id), lines.join("\n\n")),
      sources: [{ kind: "task", id: t.id, label: chipTitle(t.title), href: taskHref(scope, t.id) }],
    };
  },
});

/**
 * This client's documents that hold the words, best first (§357). Matched on the title, the
 * summary and the text of every Blocks section, not the title alone as before. Press documents
 * are a .docx with no stored text, so only their title and summary count. Visibility is the
 * same as everywhere else in Dispatch (§279); the section text is only read for documents that
 * passed it.
 */
async function searchClientDocuments(scope: DispatchScope, terms: string[]) {
  if (!terms.length) return [];
  const visible = await prisma.document.findMany({
    where: {
      AND: [
        { workspaceId: scope.user.workspaceId, clientId: scope.client.id, documentType: { in: scope.documentTypes } },
        dispatchDocumentWhere(scope.user, scope.inChannel),
      ],
    },
    select: { id: true, title: true, documentType: true, summary: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  if (!visible.length) return [];
  // How many of the words each document's sections hold, counted in Postgres so the section
  // bodies never leave it. strpos, not LIKE: a word may hold "%".
  const hit = (w: string) => Prisma.sql`(strpos(t.body, ${w}) > 0)::int`;
  const counted = await prisma.$queryRaw<{ documentId: string; words: number }[]>(Prisma.sql`
    SELECT t."documentId", (${Prisma.join(terms.map(hit), " + ")})::int AS words FROM (
      SELECT "documentId", lower(string_agg(coalesce("title", '') || ' ' || coalesce("description", '') || ' ' || "data"::text, ' ')) AS body
      FROM "DocumentSection" WHERE "documentId" IN (${Prisma.join(visible.map((d) => d.id))}) GROUP BY "documentId"
    ) t`);
  const inBody = new Map(counted.map((r) => [r.documentId, Number(r.words)]));
  return visible
    .map((d, i) => ({ d, i, s: scorePassage(`${d.title}\n${d.title}\n${d.summary ?? ""}`, terms) + (inBody.get(d.id) ?? 0) * 10 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, 5)
    .map((x) => x.d);
}

/**
 * What `search_project` did, kept as `search_knowledge`'s fallback (§375). Retired as a tool so the
 * model has one way to search what Foundry holds; until a business's knowledge index has been
 * built (§364), search_knowledge answers with this instead, so nothing is lost in the meantime.
 * One client only (a whole-company chat has none). Matches words, not one phrase (§357).
 */
export async function searchProjectByWords(scope: DispatchScope, query: string): Promise<ToolOutcome> {
  const q = query.trim();
  // Words, not one phrase (§357): "iOS release date feedback" used to find only text holding
  // those words in that order. Each source is filtered on ANY word, then ranked by how many it
  // holds (scorePassage), so the item with every word comes first and one word still counts.
  const terms = searchTerms(q);
  const anyWord = (field: string) => terms.map((w) => ({ [field]: { contains: w, mode: "insensitive" as const } }));
  const score = (...texts: (string | null | undefined)[]) => scorePassage(texts.filter(Boolean).join("\n"), terms);
  /** Highest score first; ties keep the order the query gave (most recent first). */
  const best = <T,>(rows: T[], scoreOf: (r: T) => number, n: number) =>
    rows
      .map((r, i) => ({ r, i, s: scoreOf(r) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, n)
      .map((x) => x.r);
  const { listClientMeetings } = await import("@/server/meetings");
  const [tasks, meetings, wiki, docs, textPages] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId: scope.user.workspaceId, clientId: scope.client.id, archivedAt: null, OR: [...anyWord("title"), ...anyWord("description")] },
      select: { id: true, title: true, status: true, description: true },
      orderBy: { updatedAt: "desc" },
      take: 40,
    }),
    listClientMeetings(scope.user.workspaceId, scope.client.id, q, { match: "any" }),
    // The most recently edited pages first, so a large wiki's live pages are always read.
    prisma.clientWikiPage.findMany({
      where: { wiki: { clientId: scope.client.id } },
      select: { id: true, title: true, content: true },
      orderBy: { updatedAt: "desc" },
      take: 150,
    }),
    searchClientDocuments(scope, terms),
    // Pages (§180): the wiki's free-text pages, written by the team and the client.
    prisma.wikiTextPage.findMany({
      where: { archivedAt: null, wiki: { clientId: scope.client.id }, OR: [...anyWord("title"), ...anyWord("content")] },
      select: { id: true, title: true, content: true, teamOnly: true },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ]);
  const snippet = (text: string) => {
    const lower = text.toLowerCase();
    const at = terms.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
    const start = Math.max(0, at - 80);
    return (start > 0 ? "…" : "") + text.slice(start, start + 200).replace(/\s+/g, " ") + "…";
  };
  const topTasks = best(tasks, (t) => score(t.title, t.title, t.description), 6);
  // A meeting can match on its transcript alone, which isn't loaded here; it still counts.
  const topMeetings = best(meetings, (m) => score(m.title, m.title, m.summary) || 1, 5);
  const wikiHits = [
    ...best(
      wiki.map((p) => ({ p, text: textOf(p.content).join("\n") })),
      ({ p, text }) => score(p.title, p.title, text),
      5,
    ),
    ...best(textPages, (p) => score(p.title, p.title, p.content), 5).map((p) => ({
      p: { id: p.id, title: `${p.title} (Page${p.teamOnly ? ", team only" : ""})` },
      text: p.content,
    })),
  ];
  const sections = [
    topTasks.length ? `Tasks:\n${topTasks.map((t) => `- ${t.title} [ref ${taskRef(t.id).replace(/^#/, "")}] (${t.status})`).join("\n")}` : "",
    topMeetings.length
      ? `Meetings:\n${topMeetings.map((m) => `- [${m.id}] ${m.title} ${day(m.startedAt)}${m.summary ? `: ${snippet(m.summary)}` : ""}`).join("\n")}`
      : "",
    wikiHits.length ? `Wiki:\n${wikiHits.map(({ p, text }) => `- [${p.id}] ${p.title}${text ? `: ${snippet(text)}` : ""}`).join("\n")}` : "",
    docs.length
      ? `Documents:\n${docs.map((d) => `- [${d.id}] ${d.title} (${d.documentType})${d.summary ? `: ${snippet(d.summary)}` : ""}`).join("\n")}`
      : "",
  ].filter(Boolean);
  return { text: sections.length ? asSource("search", q, sections.join("\n\n")) : `Nothing in tasks, meetings, wiki or documents matches "${q}".` };
}

const getMeetingTool = tool({
  name: "get_meeting",
  description: "One meeting's notes: summary, decisions, action items, and the notes text. Pass the meeting id from search_knowledge or project_overview.",
  input_schema: obj({ meetingId: { type: "string" } }, ["meetingId"]),
  schema: z.object({ meetingId: z.string().min(1).max(60) }).strict(),
  status: "Reading meeting notes",
  async run(scope, { meetingId }) {
    const { getMeeting, meetingOpenTo } = await import("@/server/meetings");
    const m = await getMeeting(scope.user.workspaceId, meetingId);
    // A Foundry OS recording is read only by its owner, and never into a channel (§430).
    const open = m && meetingOpenTo(m, scope.inChannel ? null : scope.user.id);
    if (!m || !open || m.clientId !== scope.client.id) return { text: "No meeting with that id on this client.", isError: true };
    const decisions = Array.isArray(m.decisions) ? (m.decisions as unknown[]).filter((d): d is string => typeof d === "string") : [];
    const body = [
      `${m.title} · ${day(m.startedAt)}`,
      m.summary ? `Summary:\n${m.summary}` : "",
      decisions.length ? `Decisions:\n${decisions.map((d) => `- ${d}`).join("\n")}` : "",
      m.actionItems.length ? `Action items:\n${m.actionItems.map((a) => `- [${a.done ? "x" : " "}] ${a.text}`).join("\n")}` : "",
      m.transcriptText ? `Notes:\n${m.transcriptText.slice(0, 3500)}` : "",
    ].filter(Boolean);
    return {
      text: asSource("meeting", m.id, body.join("\n\n")),
      sources: [{ kind: "meeting", id: m.id, label: `${m.title} (${day(m.startedAt)})`, href: `/app/portal/${scope.client.slug}` }],
    };
  },
});

const getWikiPage = tool({
  name: "get_wiki_page",
  description:
    "One page of this client's wiki: a runbook, architecture, API docs and so on, or one of its free-text Pages (FAQs, sources of truth). Pass its id from search_knowledge.",
  input_schema: obj({ pageId: { type: "string" } }, ["pageId"]),
  schema: z.object({ pageId: z.string().min(1).max(60) }).strict(),
  status: "Reading the wiki",
  async run(scope, { pageId }) {
    const page = await prisma.clientWikiPage.findFirst({
      where: { id: pageId, wiki: { clientId: scope.client.id } },
      select: { id: true, title: true, content: true },
    });
    if (!page) {
      // A free-text Page (§180). A team-only one is never on the client's wiki: say so.
      const free = await prisma.wikiTextPage.findFirst({
        where: { id: pageId, archivedAt: null, wiki: { clientId: scope.client.id } },
        select: { id: true, title: true, content: true, teamOnly: true },
      });
      if (!free) return { text: "No wiki page with that id on this client.", isError: true };
      const note = free.teamOnly ? "(Team-only Page: not on the client's wiki. Don't quote it to the client.)\n\n" : "";
      return {
        text: asSource("wiki", free.id, `${free.title}\n\n${note}${free.content || "(empty)"}`),
        sources: [{ kind: "wiki", id: free.id, label: free.title, href: `/app/portal/${scope.client.slug}/wiki#pages` }],
      };
    }
    const text = typeof page.content === "string" ? page.content : textOf(page.content).join("\n");
    return {
      text: asSource("wiki", page.id, `${page.title}\n\n${text || "(empty)"}`),
      sources: [{ kind: "wiki", id: page.id, label: page.title, href: `/app/portal/${scope.client.slug}/wiki` }],
    };
  },
});

const getDocument = tool({
  name: "get_document",
  description: "The text of one of this client's documents (handover, brief, report, proposal if allowed). Pass its id.",
  input_schema: obj({ documentId: { type: "string" } }, ["documentId"]),
  schema: z.object({ documentId: z.string().min(1).max(60) }).strict(),
  status: "Reading the document",
  async run(scope, { documentId }) {
    const { documentScopeWhere } = await import("@/server/mcp/document-scope");
    const doc = await prisma.document.findFirst({
      where: {
        AND: [
          { id: documentId, workspaceId: scope.user.workspaceId, clientId: scope.client.id, documentType: { in: scope.documentTypes } },
          await documentScopeWhere(scope.user),
          dispatchDocumentWhere(scope.user, scope.inChannel),
        ],
      },
      select: {
        id: true,
        title: true,
        documentType: true,
        sections: { where: { isVisible: true }, orderBy: { sortOrder: "asc" }, select: { key: true, title: true, data: true } },
      },
    });
    if (!doc) return { text: "No document with that id that you can open on this client.", isError: true };
    // The scope's own money flag (§430): false in a channel answer, which others read, whatever
    // the asker may see.
    const showPrices = scope.canSeeMoney;
    let hidden = 0;
    const body = doc.sections
      .filter((s) => {
        const priced = PRICE_SECTION.test(s.key) || PRICE_SECTION.test(s.title);
        if (priced && !showPrices) hidden++;
        return showPrices || !priced;
      })
      .map((s) => `## ${s.title}\n${textOf(s.data).join("\n")}`)
      .join("\n\n");
    return {
      text: asSource("document", doc.id, `${doc.title} (${doc.documentType})\n\n${body}${hidden ? `\n\n(${hidden} pricing section${hidden === 1 ? "" : "s"} hidden)` : ""}`),
      sources: [{ kind: "document", id: doc.id, label: doc.title, href: `/app/docs/${doc.id}` }],
    };
  },
});

const listReleasesTool = tool({
  name: "list_releases",
  description: "This client's releases: version, dates, how many tasks and how many are done. Use for release notes and planning.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Looking at releases",
  async run(scope) {
    const { listReleases } = await import("@/server/releases");
    const rels = await listReleases(scope.user, scope.client.id);
    if (!rels.length) return { text: "This client has no releases set up." };
    return {
      text: asSource(
        "releases",
        scope.client.slug,
        rels
          .map((r) => `- [${r.id}] ${r.version}${r.name ? ` ${r.name}` : ""}: ${r.doneCount}/${r.taskCount} done${r.startDate ? `, ${day(r.startDate)}` : ""}${r.endDate ? ` to ${day(r.endDate)}` : ""}`)
          .join("\n"),
      ),
    };
  },
});

const releaseTasks = tool({
  name: "release_tasks",
  description: "Every task in one release, done and open. Pass the release version (e.g. v2.0.0) or id. Use for release notes and release prep.",
  input_schema: obj({ release: { type: "string" } }, ["release"]),
  schema: z.object({ release: z.string().min(1).max(80) }).strict(),
  status: "Reading the release",
  async run(scope, { release }) {
    const { listReleases } = await import("@/server/releases");
    const { findReleaseByVersion } = await import("@/lib/tasks/releases");
    const rels = await listReleases(scope.user, scope.client.id);
    const rel = rels.find((r) => r.id === release) ?? findReleaseByVersion(rels, release);
    if (!rel) return { text: `No release "${release}" on this client.`, isError: true };
    const { listTasks } = await import("@/server/tasks");
    const tasks = (await listTasks(scope.user, { clientId: scope.client.id, limit: 5000 })).filter((t) => t.release?.id === rel.id);
    return {
      text: asSource("release", rel.version, `${rel.version}${rel.name ? ` ${rel.name}` : ""}\n${tasks.map(taskLine).join("\n") || "No tasks."}`),
      sources: [{ kind: "release", id: rel.id, label: rel.version }],
    };
  },
});

async function clientDrive(scope: DispatchScope) {
  const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
  const [client, g] = await Promise.all([
    prisma.workspaceClient.findFirst({ where: { id: scope.client.id }, select: { googleDriveFolderUrl: true } }),
    // Gitwork's token for Gitwork's people; a business user's own Connect Google with Drive read (§273).
    googleAuthForUser(scope.user.id, { needs: ["driveRead"] }),
  ]);
  const { driveFolderIdFromUrl } = await import("@/lib/client-drive");
  const rootId = driveFolderIdFromUrl(client?.googleDriveFolderUrl?.trim() || null);
  if (!rootId) return { error: "This client has no Google Drive folder linked." } as const;
  if (!g.ok) {
    const gitworkWords =
      g.reason === "server_misconfigured" ? "Google isn't set up on this server." : "Your Google account isn't connected to Foundry, so I can't read Drive for you.";
    return { error: googleProblemFor(g, gitworkWords) } as const;
  }
  const auth = g.client;
  const drive = google.drive({ version: "v3", auth });
  const { readRoot } = await import("@/server/client-drive");
  // Read with the asker's OWN Google account, so Drive's sharing decides what they see.
  const root = await readRoot(drive, rootId).catch(() => null);
  if (!root) return { error: "Your Google account can't open this client's Drive folder." } as const;
  return { drive, root } as const;
}

const searchDrive = tool({
  name: "search_drive",
  description: "Search the client's Google Drive folder (and its subfolders) for files whose name or text matches. Read with the asker's own Google account.",
  input_schema: obj({ query: { type: "string" } }, ["query"]),
  schema: z.object({ query: z.string().min(1).max(120) }).strict(),
  status: "Searching Drive",
  async run(scope, { query }) {
    const d = await clientDrive(scope);
    if ("error" in d) return { text: d.error ?? "Drive isn't available.", isError: true };
    const { walkFolders } = await import("@/server/client-drive");
    const { isScreenshotName } = await import("@/lib/client-drive");
    const { folders } = await walkFolders(d.drive, d.root, isScreenshotName);
    const q = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const ids = [...folders.keys()];
    const hits: { id: string; name: string; modifiedTime?: string | null }[] = [];
    for (let i = 0; i < ids.length && hits.length < 10; i += 40) {
      const parents = ids.slice(i, i + 40).map((id) => `'${id}' in parents`).join(" or ");
      const res = await d.drive.files.list({
        q: `(${parents}) and trashed = false and mimeType != 'application/vnd.google-apps.folder' and (name contains '${q}' or fullText contains '${q}')`,
        fields: "files(id,name,modifiedTime)",
        pageSize: 10,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of res.data.files ?? []) if (f.id && f.name) hits.push({ id: f.id, name: f.name, modifiedTime: f.modifiedTime });
    }
    if (!hits.length) return { text: `No Drive files match "${query}".` };
    return {
      text: asSource("drive", "search", hits.slice(0, 10).map((f) => `- [${f.id}] ${f.name}${f.modifiedTime ? ` (edited ${day(f.modifiedTime)})` : ""}`).join("\n")),
      sources: hits.slice(0, 5).map((f) => ({ kind: "drive" as const, id: f.id, label: f.name, href: `https://drive.google.com/open?id=${f.id}` })),
    };
  },
});

const DRIVE_TEXT_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

const readDriveFile = tool({
  name: "read_drive_file",
  description: "Read the text of a Drive file in the client's folder: Google Docs, Sheets (as CSV), Slides, and plain text or Markdown files. Pass its id from search_drive.",
  input_schema: obj({ fileId: { type: "string" } }, ["fileId"]),
  schema: z.object({ fileId: z.string().min(5).max(100) }).strict(),
  status: "Reading the Drive file",
  codeSized: true,
  async run(scope, { fileId }) {
    const d = await clientDrive(scope);
    if ("error" in d) return { text: d.error ?? "Drive isn't available.", isError: true };
    const meta = await d.drive.files
      .get({ fileId, fields: "id,name,mimeType,parents,size", supportsAllDrives: true })
      .then((r) => r.data)
      .catch(() => null);
    const parent = meta?.parents?.[0];
    if (!meta || !parent) return { text: "Can't open that file.", isError: true };
    const { crumbsTo } = await import("@/server/client-drive");
    // Only files under the client's folder, never anything else the asker's account can see.
    if (!(await crumbsTo(d.drive, d.root, parent))) return { text: "That file isn't in this client's Drive folder.", isError: true };
    const mime = meta.mimeType ?? "";
    let text: string | null = null;
    if (DRIVE_TEXT_EXPORTS[mime]) {
      const res = await d.drive.files.export({ fileId, mimeType: DRIVE_TEXT_EXPORTS[mime] }, { responseType: "text" });
      text = String(res.data ?? "");
    } else if (downloadableAsText(mime, meta.name) && Number(meta.size ?? 0) < 2_000_000) {
      const res = await d.drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "text" });
      text = String(res.data ?? "");
    }
    if (text === null) return { text: `I can't read the contents of ${meta.name} (${mime || "unknown type"}). Open it in Drive.` };
    return {
      text: asSource("drive", fileId, `${meta.name}\n\n${text}`),
      sources: [{ kind: "drive", id: fileId, label: meta.name ?? "Drive file", href: `https://drive.google.com/open?id=${fileId}` }],
    };
  },
});

// The client's own guide for agents, if they keep one (§219): `_INDEX.md` maps their Drive folder,
// `AGENTS.md` says how to work on them. Read before searching Drive or answering how the client's
// project is organised, so Dispatch starts from what the team wrote down rather than guessing.
const clientGuide = tool({
  name: "client_guide",
  description:
    "The client's own guide, if they keep one: _INDEX.md (a map of their Drive folder: what's where, which document is current) and AGENTS.md (how to work on this client) from the top of their Google Drive folder. Read it first when asked where something is, how the client's project is organised or how to work on them, and before searching Drive. Read with the asker's own Google account.",
  input_schema: obj({}),
  schema: z.object({}).strict(),
  status: "Reading the client's guide",
  codeSized: true,
  async run(scope) {
    const d = await clientDrive(scope);
    if ("error" in d) return { text: d.error ?? "Drive isn't available.", isError: true };
    const listed = await d.drive.files
      .list({
        q: guideQuery(d.root.id),
        fields: "files(id,name,mimeType,modifiedTime,size)",
        pageSize: 20,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      })
      .then((r) => r.data.files ?? [])
      .catch(() => null);
    if (listed === null) return { text: "Drive didn't answer when I looked for the client's guide. Try again in a minute.", isError: true };
    const guides = pickGuides(listed);
    if (!guides.length) {
      return {
        text: "This client's Drive folder has no _INDEX.md or AGENTS.md at the top. Search Drive instead, and tell the person that a short _INDEX.md (what's where) in the folder would let you find things directly.",
      };
    }
    const parts: string[] = [];
    const sources: ToolSource[] = [];
    for (const { file } of guides) {
      const id = file.id!;
      const mime = file.mimeType ?? "";
      let text: string | null = null;
      try {
        if (DRIVE_TEXT_EXPORTS[mime]) {
          text = String((await d.drive.files.export({ fileId: id, mimeType: DRIVE_TEXT_EXPORTS[mime] }, { responseType: "text" })).data ?? "");
        } else if (downloadableAsText(mime, file.name) && Number(file.size ?? 0) < 2_000_000) {
          text = String((await d.drive.files.get({ fileId: id, alt: "media", supportsAllDrives: true }, { responseType: "text" })).data ?? "");
        }
      } catch {
        text = null;
      }
      const edited = file.modifiedTime ? ` (edited ${day(file.modifiedTime)})` : "";
      parts.push(
        text === null
          ? asSource("drive", id, `${file.name}${edited}\n\n(I couldn't read this file's text.)`)
          : asSource("drive", id, `${file.name}${edited}\n\n${clipGuide(text)}`),
      );
      sources.push({ kind: "drive", id, label: file.name ?? "Drive file", href: `https://drive.google.com/open?id=${id}` });
    }
    return { text: parts.join("\n\n"), sources };
  },
});

/** Of the 120 asked for, joins and the like are dropped, so a full read comes back a little short. */
const SLACK_READ_ENOUGH = 90;

const readSlack = tool({
  name: "read_slack",
  description: "Recent messages in this client's internal Gitwork Slack channel (never the shared channel with the client). Optional days back (default 7) and words to look for.",
  input_schema: obj({ days: { type: "number" }, query: { type: "string" } }),
  schema: z.object({ days: z.number().int().min(1).max(60).optional(), query: z.string().max(120).optional() }).strict(),
  status: "Reading the team's Slack channel",
  async run(scope, { days, query }) {
    const [ws, client] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: scope.user.workspaceId }, select: { slackBotToken: true, slackBotTokenEncrypted: true } }),
      prisma.workspaceClient.findFirst({
        where: { id: scope.client.id },
        select: { slackInternalChannelId: true, slackChannelId: true, slackInternalChannelName: true },
      }),
    ]);
    const { getSlackBotToken } = await import("@/server/slack/client");
    const { readSlackChannel } = await import("@/server/slack-channel-updates");
    const read = await readSlackChannel({
      botToken: getSlackBotToken(ws),
      channelId: client?.slackInternalChannelId ?? client?.slackChannelId,
      fallbackName: client?.slackInternalChannelName,
      limit: 120,
    });
    if (!read.ok) {
      const why = {
        no_token: "Slack isn't connected to Foundry.",
        no_channel: "This client has no internal Slack channel linked.",
        not_in_channel: "The Foundry bot isn't in this client's Slack channel.",
        slack_error: "Slack didn't answer just now.",
      }[read.reason];
      return { text: `I couldn't read Slack: ${why}` };
    }
    const since = Date.now() - (days ?? 7) * DAY_MS;
    const q = query?.trim().toLowerCase();
    const msgs = read.messages.filter((m) => new Date(m.ts).getTime() >= since && (!q || m.text.toLowerCase().includes(q)));
    // Slack gives the newest messages first and only so many: say how far back that reached.
    const oldest = read.messages.reduce((min, m) => Math.min(min, new Date(m.ts).getTime()), Infinity);
    const reach = read.messages.length >= SLACK_READ_ENOUGH && oldest > since ? ` I only read back to ${day(new Date(oldest).toISOString())}; there are older messages I didn't.` : "";
    if (!msgs.length) return { text: `No messages in #${read.channelName ?? "the channel"} in the last ${days ?? 7} days${q ? ` mentioning "${query}"` : ""}.${reach}` };
    return {
      text: asSource("slack", read.channelName ?? "channel", `${reach || msgs.length > 60 ? `(The newest ${Math.min(60, msgs.length)} of ${msgs.length} messages.${reach})\n` : ""}${msgs.slice(-60).map((m) => `${day(m.ts)} ${m.author}: ${m.text}`).join("\n")}`),
      sources: [{ kind: "slack", id: client?.slackInternalChannelId ?? "slack", label: `#${read.channelName ?? "slack"}` }],
    };
  },
});

// ─── Proposals (change nothing until confirmed) ──────────────────────────────

const statusEnum = z.enum(TASK_STATUSES as [string, ...string[]]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** What a changed field is called on the card. */
const CHANGE_LABELS: Record<string, string> = { status: "Status", dueDate: "Due", title: "Title", description: "Description", acceptanceCriteria: "Acceptance criteria" };

const newTaskSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(5000).optional(),
    acceptanceCriteria: z.string().max(5000).optional(),
    assignToMe: z.boolean(),
    suggestedOwner: z.string().max(80).optional(),
    dueDate: isoDate.optional(),
    status: statusEnum.optional(),
    estimateHours: z.number().min(0).max(1000).optional(),
  })
  .strict();

const newTaskProps = {
  title: { type: "string" },
  description: { type: "string" },
  acceptanceCriteria: { type: "string" },
  assignToMe: { type: "boolean", description: "true: the asker. false: unassigned. Never anyone else." },
  suggestedOwner: { type: "string", description: "Who you'd suggest (a name), shown to the asker, not set." },
  dueDate: { type: "string", description: "YYYY-MM-DD" },
  status: { type: "string", enum: [...TASK_STATUSES] },
  estimateHours: { type: "number" },
};

const proposeTasks = tool({
  name: "propose_tasks",
  description: `Propose new tasks on this client (at most ${MAX_PROPOSED_TASKS}). Each is assigned to the asker or left unassigned; put who you'd suggest in suggestedOwner. Check for duplicates with find_tasks first. Nothing is created until the asker confirms.`,
  input_schema: obj({ tasks: { type: "array", items: obj(newTaskProps, ["title", "assignToMe"]) } }, ["tasks"]),
  schema: z.object({ tasks: z.array(newTaskSchema).min(1).max(MAX_PROPOSED_TASKS) }).strict(),
  status: "Preparing tasks for you to confirm",
  async run(scope, { tasks }, ctx) {
    const payload = {
      tasks: tasks.map((t) => ({ ...t, assigneeIds: assigneesForNewTask(t.assignToMe, scope.user.id) })),
    };
    return proposeAction(scope, ctx, "create_tasks", payload, {
      title: `Create ${tasks.length} task${tasks.length === 1 ? "" : "s"} on ${scope.client.name}`,
      lines: tasks.map(
        (t) =>
          `${t.title} · ${t.assignToMe ? "you" : "unassigned"}${t.suggestedOwner ? ` (suggested: ${t.suggestedOwner})` : ""}${t.dueDate ? ` · due ${t.dueDate}` : ""}${t.estimateHours ? ` · ${t.estimateHours}h` : ""}`,
      ),
    });
  },
});

const proposeSubtasks = tool({
  name: "propose_subtasks",
  description: "Propose subtasks under a task the asker owns or nobody owns. Nothing is created until they confirm.",
  input_schema: obj({ parentTask: { type: "string", description: "Task id or #REF." }, subtasks: { type: "array", items: obj(newTaskProps, ["title", "assignToMe"]) } }, ["parentTask", "subtasks"]),
  schema: z.object({ parentTask: z.string().min(1).max(60), subtasks: z.array(newTaskSchema).min(1).max(MAX_PROPOSED_TASKS) }).strict(),
  status: "Preparing subtasks for you to confirm",
  async run(scope, { parentTask, subtasks }, ctx) {
    const found = await findTask(scope, parentTask);
    if (typeof found === "string") return { text: found, isError: true };
    const facts = await taskFacts(scope, found.id);
    const refusal = facts ? mayChangeTask(facts, scope.user.id, scope.client.id) : "Task not found.";
    if (refusal) return { text: refusal, isError: true };
    return proposeAction(
      scope,
      ctx,
      "create_subtasks",
      { parentId: found.id, tasks: subtasks.map((t) => ({ ...t, assigneeIds: assigneesForNewTask(t.assignToMe, scope.user.id) })) },
      { title: `Add ${subtasks.length} subtask${subtasks.length === 1 ? "" : "s"} to \u201c${facts!.title}\u201d`, lines: subtasks.map((t) => t.title) },
    );
  },
});

const proposeTaskUpdate = tool({
  name: "propose_task_update",
  description:
    "Propose changes to a task the asker owns or nobody owns: status, due date, title, description, acceptance criteria. takeIt: true assigns an unassigned task to the asker. Can't reassign or change other people's tasks.",
  input_schema: obj(
    {
      task: { type: "string" },
      status: { type: "string", enum: [...TASK_STATUSES] },
      dueDate: { type: "string", description: "YYYY-MM-DD" },
      title: { type: "string" },
      description: { type: "string" },
      acceptanceCriteria: { type: "string" },
      takeIt: { type: "boolean" },
    },
    ["task"],
  ),
  schema: z
    .object({
      task: z.string().min(1).max(60),
      status: statusEnum.optional(),
      dueDate: isoDate.optional(),
      title: z.string().min(1).max(200).optional(),
      description: z.string().max(5000).optional(),
      acceptanceCriteria: z.string().max(5000).optional(),
      takeIt: z.boolean().optional(),
    })
    .strict(),
  status: "Preparing a change for you to confirm",
  async run(scope, input, ctx) {
    const found = await findTask(scope, input.task);
    if (typeof found === "string") return { text: found, isError: true };
    const facts = await taskFacts(scope, found.id);
    if (!facts) return { text: "Task not found.", isError: true };
    const refusal = mayChangeTask(facts, scope.user.id, scope.client.id);
    if (refusal) return { text: refusal, isError: true };
    const { task: _t, ...patch } = input;
    void _t;
    const lines = Object.entries(patch)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => (k === "takeIt" ? "Assign it to you" : `${CHANGE_LABELS[k] ?? k}: ${(k === "status" ? TASK_STATUS_LABELS[v as keyof typeof TASK_STATUS_LABELS] ?? String(v) : String(v)).slice(0, 120)}`));
    if (!lines.length) return { text: "Nothing to change.", isError: true };
    return proposeAction(scope, ctx, "update_task", { taskId: found.id, ...patch }, { title: `Update \u201c${facts.title}\u201d`, lines });
  },
});

const proposeComment = tool({
  name: "propose_comment",
  description: "Propose an internal comment on any task on this client (the team sees it, the client doesn't). Use to note a duplicate client report on an existing task.",
  input_schema: obj({ task: { type: "string" }, body: { type: "string" } }, ["task", "body"]),
  schema: z.object({ task: z.string().min(1).max(60), body: z.string().min(1).max(4000) }).strict(),
  status: "Preparing a comment for you to confirm",
  async run(scope, { task, body }, ctx) {
    const found = await findTask(scope, task);
    if (typeof found === "string") return { text: found, isError: true };
    const facts = await taskFacts(scope, found.id);
    const refusal = facts ? mayAnnotateTask(facts, scope.client.id) : "Task not found.";
    if (refusal) return { text: refusal, isError: true };
    return proposeAction(scope, ctx, "comment", { taskId: found.id, body }, { title: `Comment on \u201c${facts!.title}\u201d`, lines: [body.slice(0, 280)] });
  },
});

const proposeFlag = tool({
  name: "propose_flag",
  description: "Propose flagging a task on this client for follow-up (with a short note), or clearing its flag. The team sees flags.",
  input_schema: obj({ task: { type: "string" }, flagged: { type: "boolean" }, note: { type: "string" } }, ["task", "flagged"]),
  schema: z.object({ task: z.string().min(1).max(60), flagged: z.boolean(), note: z.string().max(500).optional() }).strict(),
  status: "Preparing a flag for you to confirm",
  async run(scope, { task, flagged, note }, ctx) {
    const found = await findTask(scope, task);
    if (typeof found === "string") return { text: found, isError: true };
    const facts = await taskFacts(scope, found.id);
    const refusal = facts ? mayAnnotateTask(facts, scope.client.id) : "Task not found.";
    if (refusal) return { text: refusal, isError: true };
    return proposeAction(scope, ctx, "flag", { taskId: found.id, flagged, note: note ?? null }, {
      title: `${flagged ? "Flag" : "Clear the flag on"} \u201c${facts!.title}\u201d`,
      lines: note ? [note] : [],
    });
  },
});

const proposeSlackPost = tool({
  name: "propose_slack_post",
  description: "Propose a message to this client's INTERNAL Gitwork Slack channel, posted as Dispatch on the asker's behalf. Never the channel shared with the client.",
  input_schema: obj({ text: { type: "string" } }, ["text"]),
  schema: z.object({ text: z.string().min(1).max(3000) }).strict(),
  status: "Preparing a Slack post for you to confirm",
  async run(scope, { text }, ctx) {
    const client = await prisma.workspaceClient.findFirst({
      where: { id: scope.client.id },
      select: { slackInternalChannelId: true, slackChannelId: true, slackInternalChannelName: true },
    });
    const channel = client?.slackInternalChannelId ?? client?.slackChannelId;
    if (!channel) return { text: "This client has no internal Slack channel linked.", isError: true };
    return proposeAction(scope, ctx, "slack_post", { channelId: channel, text }, {
      title: `Post in #${client?.slackInternalChannelName ?? "the team channel"}`,
      lines: [text.slice(0, 400)],
    });
  },
});

// ─── Registry ───────────────────────────────────────────────────────────────

/** Fixed order: the tool list is part of the cached prefix, so it must never reorder. */
/**
 * The client's timeline (§142) for Dispatch (§357): what happened week by week (tasks finished,
 * started and blocked, releases, requests, meetings, outages, documents sent and accepted) and
 * where things stand now. The loader is the Portal card's, so Dispatch and Portal tell one story.
 *
 * Its document lines go through the same filter as every other Dispatch read (§279): a document
 * this person can't open, or a type they can't use, is left out. Contacts' email addresses are
 * never passed on.
 */
const clientTimeline = tool({
  name: "client_timeline",
  description:
    "What happened on this client's work, week by week (tasks done, started and blocked, releases, client requests, meetings, outages, documents sent or accepted), plus where things stand now: waiting on the client, the next release, in progress and up next. Use it for \"what did we do last week\", \"what's happened this month\" and drafting an update. weeks: 1 to 12, default 4.",
  input_schema: obj({ weeks: { type: "integer", minimum: 1, maximum: 12 } }),
  schema: z.object({ weeks: z.number().int().min(1).max(12).optional() }).strict(),
  status: "Reading the client's timeline",
  async run(scope, { weeks }) {
    const { loadDeliveryTimeline } = await import("@/server/client-delivery-timeline");
    const { DELIVERY_KIND_LABEL, foldQuietWeeks } = await import("@/lib/client-delivery-timeline");
    const t = await loadDeliveryTimeline(scope.user.workspaceId, scope.client.id, { weeks: weeks ?? 4 });
    if (!t) return { text: "This client's timeline couldn't be found." };

    const docIds = [...new Set(t.weeks.flatMap((w) => w.items.filter((i) => i.kind === "document").map((i) => i.href?.split("/").pop() ?? "")))].filter(Boolean);
    const visibleDocs = docIds.length
      ? new Set(
          (
            await prisma.document.findMany({
              where: {
                AND: [
                  { id: { in: docIds }, workspaceId: scope.user.workspaceId, documentType: { in: scope.documentTypes } },
                  dispatchDocumentWhere(scope.user, scope.inChannel),
                ],
              },
              select: { id: true },
            })
          ).map((d) => d.id),
        )
      : new Set<string>();
    const shown = t.weeks.map((w) => ({
      ...w,
      items: w.items.filter((i) => i.kind !== "document" || visibleDocs.has(i.href?.split("/").pop() ?? "")),
    }));

    const line = (i: (typeof shown)[number]["items"][number]) =>
      `- ${DELIVERY_KIND_LABEL[i.kind]}: ${i.title}${i.detail ? ` (${i.detail})` : ""}${i.group ? ` [${i.group}]` : ""}${i.people.length ? ` · ${i.people.join(", ")}` : ""}`;
    const weekText = foldQuietWeeks(shown).map((row) =>
      row.kind === "quiet"
        ? `${row.weeks.length} quiet weeks, ${row.weeks.at(-1)!.label} to ${row.weeks[0].label}`
        : `${row.week.label}:\n${row.week.items.length ? row.week.items.map(line).join("\n") : "- A quiet week"}`,
    );
    const open = (title: string, rows: { title: string; group: string | null; people: string[]; dueDate: string | null }[]) =>
      rows.length
        ? `${title}:\n${rows.map((r) => `- ${r.title}${r.group ? ` [${r.group}]` : ""}${r.dueDate ? ` · due ${day(r.dueDate)}` : ""} · ${r.people.join(", ") || "unassigned"}`).join("\n")}`
        : `${title}: none`;
    const st = t.state;
    const now = [
      st.waitingOnClient.length
        ? `Waiting on the client:\n${st.waitingOnClient.map((w) => `- ${w.title}: ${w.need}${w.since ? ` (since ${day(w.since)})` : ""}`).join("\n")}`
        : "Waiting on the client: nothing",
      st.nextRelease
        ? `Next release: ${st.nextRelease.label}, ${st.nextRelease.done}/${st.nextRelease.total} done${st.nextRelease.endDate ? `, due ${day(st.nextRelease.endDate)}` : ""}`
        : "",
      open("In progress", st.inProgress),
      open("Up next", st.upNext),
    ].filter(Boolean);
    const parts = [
      `Timeline for ${t.clientName}, from ${day(t.from)} (most recent week first):`,
      weekText.join("\n\n"),
      `Now:\n${now.join("\n")}`,
      t.contacts.length ? `Client contacts: ${t.contacts.map((c) => c.name).join(", ")}` : "",
      t.failed.length ? `Couldn't read just now: ${t.failed.join(", ")}. Say so rather than treating it as nothing.` : "",
    ].filter(Boolean);
    return { text: asSource("timeline", t.clientName, parts.join("\n\n")) };
  },
});

/**
 * The knowledge layer (§364): one search over every meeting, wiki page, Page, task and document
 * of the clients the asker can see, and (§373) each client's internal Slack channel and the Drive
 * folder its wiki shows, by words and, when the workspace has embeddings, by meaning. Hits are
 * re-checked: documents against the asker's document access, prices against canSeeMoney. Slack and
 * Drive passages are left out while a Super Admin has that source switched off.
 */
const KNOWLEDGE_KINDS = ["meeting", "wiki", "page", "task", "document", "slack", "drive"] as const;

const searchKnowledgeTool = tool({
  name: "search_knowledge",
  description:
    "Search everything Foundry knows about this client (or, in a whole-company chat, every client the person can see): meeting notes and transcripts, wiki pages, Pages, tasks, documents, the client's internal Slack channel (a day of messages per passage, threads included) and the files in the client's Drive folder that its wiki shows, by meaning as well as by words. Returns the best passages with their source, date and id. Use it for questions like \"what did we agree about X\", \"why did we decide Y\" or \"have we discussed Z\", and to find anything by its words. Open a source with get_meeting, get_task, get_wiki_page or get_document for the whole thing; read_slack and read_drive_file read Slack and Drive live. types narrows it to some kinds.",
  input_schema: obj(
    {
      query: { type: "string" },
      types: { type: "array", items: { type: "string", enum: [...KNOWLEDGE_KINDS] } },
    },
    ["query"],
  ),
  schema: z
    .object({
      query: z.string().min(1).max(300),
      types: z.array(z.enum(KNOWLEDGE_KINDS)).max(KNOWLEDGE_KINDS.length).optional(),
    })
    .strict(),
  status: "Searching what Foundry knows",
  async run(scope, { query, types }, ctx) {
    // The same search the MCP and the phone use (§375): findInKnowledge, as this asker.
    const { clientsVisibleTo, findInKnowledge } = await import("@/server/knowledge/ask");
    // Which clients: this one, or (a whole-company chat) every client the asker can see.
    const clients = scope.company ? await clientsVisibleTo(scope.user) : new Map([[scope.client.id, scope.client.name]]);
    const found = await findInKnowledge(scope, { query, types, clients, limit: 8, disabledSources: ctx?.disabledSources });

    if (found.switchedOff) return { text: "Those kinds are switched off for Dispatch (Dispatch → Knowledge base). Say you can't look there right now." };
    if (!found.hits.length) {
      // No index yet for this business (§364): search the old way, word by word, so nothing
      // regresses before the first knowledge-index run (§375).
      if (found.indexEmpty && !scope.company) return searchProjectByWords(scope, query);
      return {
        text: found.indexEmpty
          ? "Foundry's knowledge index is still being built for this workspace. Try foundry_find, or choose a client in the picker and ask again."
          : `Nothing Foundry holds matches "${query}". Try other words, or search_drive, read_slack or the library.`,
      };
    }

    const lines = found.hits.map((h) => {
      const client = scope.company ? ` · ${h.clientName}` : "";
      return `- ${h.label} [${h.ref}] ${h.title}${client} · ${h.date}${h.teamOnly ? ", team only" : ""}\n  ${h.snippet}`;
    });
    const how = found.byMeaning ? "by meaning and by words" : "by words";
    return { text: asSource("knowledge", query, `Searched ${how}. Best passages first:\n${lines.join("\n")}`) };
  },
});

/**
 * The client's fact sheet and decisions log (§374): short, dated lines pulled from its meetings
 * and request threads by the client-facts cron, each with its source. Like every tool here it
 * works on the chat's client only (the permission wall above): another client's facts are one
 * switch_client away, which checks access. Facts that carry money are left out for anyone who
 * can't see it, before finaliseToolText's own redaction.
 */
const clientFactsTool = tool({
  name: "client_facts",
  description:
    "This client's fact sheet and decisions log: short dated lines pulled from its meetings and request threads, newest first, each with its source (type, title, date and id). Call it FIRST for \"what did we agree\", \"what was decided\" or \"what do we know about\" questions, then open a source with get_meeting for the detail. Lines a later one replaced are listed separately. For another client, switch_client first. kind narrows it to facts or decisions.",
  input_schema: obj({ kind: { type: "string", enum: ["fact", "decision"] } }),
  schema: z.object({ kind: z.enum(["fact", "decision"]).optional() }).strict(),
  status: "Reading the fact sheet",
  async run(scope, { kind }) {
    const { listClientFacts } = await import("@/server/client-facts/read");
    const { FACT_SOURCE_LABEL, factSourceHref, splitFacts } = await import("@/lib/client-facts");
    const target = scope.client;

    const { facts, pricedHidden } = await listClientFacts(scope.user.workspaceId, target.id, { canSeePrices: scope.canSeeMoney });
    const shown = kind ? facts.filter((f) => f.kind === kind) : facts;
    const { live, earlier } = splitFacts(shown);
    if (!live.length && !earlier.length) {
      return {
        text: `No ${kind === "decision" ? "decisions" : kind === "fact" ? "facts" : "facts or decisions"} on ${target.name}'s fact sheet yet. It fills from meeting notes and request threads; try search_knowledge or get_meeting.${pricedHidden ? " Some lines carry prices this person can't see." : ""}`,
      };
    }
    const line = (f: (typeof live)[number]) =>
      `- ${f.kind === "decision" ? "Decision" : "Fact"} · ${day(f.sourceDate)}: ${f.text} (${FACT_SOURCE_LABEL[f.sourceType as keyof typeof FACT_SOURCE_LABEL] ?? f.sourceType} "${f.sourceTitle}" [${f.sourceId}])`;
    const parts = [
      `Fact sheet for ${target.name}, newest first:`,
      live.slice(0, 60).map(line).join("\n"),
      earlier.length ? `Earlier, replaced by a later line:\n${earlier.slice(0, 20).map(line).join("\n")}` : "",
      pricedHidden ? `${pricedHidden} line${pricedHidden === 1 ? "" : "s"} carrying prices left out (not visible to this person).` : "",
    ].filter(Boolean);
    const meetings = new Map(live.filter((f) => f.sourceType === "meeting").map((f) => [f.sourceId, f] as const));
    const sources: ToolSource[] = [...meetings.values()]
      .slice(0, 5)
      .map((f) => ({ kind: "meeting", id: f.sourceId, label: `${f.sourceTitle} (${day(f.sourceDate)})`, href: factSourceHref(target.slug, "meeting", f.sourceId) }));
    return { text: asSource("facts", target.id, parts.join("\n\n")), sources };
  },
});

export const DISPATCH_TOOLS: readonly DispatchTool[] = [
  projectOverview,
  myWork,
  findTasks,
  getTaskTool,
  // search_project was here until §375: search_knowledge replaced it, falling back to its
  // word search (searchProjectByWords) while a business's index is still being built.
  getMeetingTool,
  getWikiPage,
  getDocument,
  listReleasesTool,
  releaseTasks,
  searchDrive,
  clientGuide,
  readDriveFile,
  readSlack,
  proposeTasks,
  proposeSubtasks,
  proposeTaskUpdate,
  proposeComment,
  proposeFlag,
  proposeSlackPost,
  // Appended after the first release: the list is part of the cached prefix, so new tools go
  // at the end and nothing above moves.
  ...CODE_TOOLS,
  ...DESIGN_TOOLS,
  // §164: chats move between the asker's own clients.
  myClients,
  switchClient,
  // §166: a teammate's work and everything at once (questions Slack used to send to a template).
  personWork,
  allClientsOverview,
  clientWork,
  // §173: the person's calendar, the client's links, and memory across chats.
  myCalendar,
  checkLinks,
  remember,
  forget,
  // §243: Admins and Super Admins reach every Foundry action (reads straight away, changes confirmed).
  ...FOUNDRY_TOOLS,
  // §244: all of Drive and every Slack channel Foundry is in, for the same people.
  ...WIDE_TOOLS,
  // §245: the files uploaded to the library, and the asker's own Gmail (in WIDE_TOOLS, admins only).
  ...LIBRARY_TOOLS,
  // No my_todos: a person's own My work list never goes to a model (§291).
  // §357: the client's week-by-week timeline, the one Portal shows.
  clientTimeline,
  // §364: the knowledge layer, one search over meetings, wiki, Pages, tasks and documents.
  searchKnowledgeTool,
  // §374: the client's fact sheet and decisions log, distilled from meetings and requests.
  clientFactsTool,
  // §475: the client's latest Pulse scan and what is still open on it.
  ...PULSE_TOOLS,
];

const BY_NAME = new Map(DISPATCH_TOOLS.map((t) => [t.name, t]));

/**
 * Tools no longer offered to the model (§375), with what replaced them. Chats are replayed exactly
 * as stored (loop.ts), their tool calls included, so a model reading an old chat may ask for an
 * old name again: it runs the replacement rather than hitting "no such tool". Ratings and reviews
 * that recorded the old name still read in its own words (toolStatus).
 */
export const RETIRED_TOOLS: ReadonlyMap<string, { now: string; status: string }> = new Map([
  ["search_project", { now: "search_knowledge", status: "Searching the project" }],
]);

/** The tool definitions sent to the model. Identical for every person and client. */
export function toolDefinitions() {
  return DISPATCH_TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
}

/**
 * A subset of the tool definitions, in DISPATCH_TOOLS order (so the list, and its cache, is the
 * same on every call): "Draft with Dispatch" gets only read-only lookups.
 */
export function toolDefinitionsNamed(names: readonly string[]) {
  const wanted = new Set(names);
  return toolDefinitions().filter((t) => wanted.has(t.name));
}

export function toolStatus(name: string): string {
  return BY_NAME.get(name)?.status ?? RETIRED_TOOLS.get(name)?.status ?? "Working";
}

/**
 * Run one tool call as the asker. Re-checks access first, validates the input, and always
 * returns text (errors included) so the model can recover; never throws to the loop.
 */
/** When each source was last written as used, per workspace, in this process. */
const lastNoted = new Map<string, number>();
const NOTE_EVERY_MS = 5 * 60 * 1000;

/**
 * Records that Dispatch used a knowledge source, for Dispatch → Knowledge base's "last used"
 * (§244). At most one row every few minutes per source, and never in the way of an answer.
 */
function noteSourceUse(workspaceId: string, source: string): void {
  const key = `${workspaceId}:${source}`;
  const now = Date.now();
  if (now - (lastNoted.get(key) ?? 0) < NOTE_EVERY_MS) return;
  lastNoted.set(key, now);
  try {
    void prisma.dispatchSourceUse.create({ data: { workspaceId, source } }).catch(() => lastNoted.delete(key));
  } catch {
    // Recording use is never worth failing an answer for.
    lastNoted.delete(key);
  }
}

export async function runTool(
  scope: DispatchScope,
  asked: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  // A retired name runs its replacement (§375); every check below is the replacement's own.
  const name = RETIRED_TOOLS.get(asked)?.now ?? asked;
  const t = BY_NAME.get(name);
  if (!t) return { text: `There is no tool called ${name}.`, isError: true };
  try {
    await assertStillAllowed(scope.user, scope.client.id);
    // A whole-company chat (§346): only the tools that don't work on one client.
    if (scope.company) {
      const { COMPANY_TOOLS, COMPANY_TOOL_REFUSAL } = await import("@/lib/dispatch/company");
      if (!COMPANY_TOOLS.has(name)) return { text: COMPANY_TOOL_REFUSAL, isError: true };
    }
    const parsed = t.schema.safeParse(input ?? {});
    if (!parsed.success) {
      return { text: `That input wasn't right: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}`, isError: true };
    }
    // A source switched off in Dispatch → Knowledge base (§244): its tools say so instead.
    const { sourceOfTool, sourceOffMessage } = await import("@/lib/dispatch/sources");
    const source = sourceOfTool(name);
    if (ctx?.disabledSources?.includes(source)) return { text: sourceOffMessage(source), isError: true };
    const out = await t.run(scope, parsed.data, ctx);
    if (!out.isError) noteSourceUse(scope.user.workspaceId, source);
    return { ...out, text: finaliseToolText(out.text, { canSeeMoney: scope.canSeeMoney, cap: t.codeSized ? CODE_CHAR_CAP : RESULT_CHAR_CAP }) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Something went wrong.";
    return { text: `That didn't work: ${msg}`, isError: true };
  }
}
