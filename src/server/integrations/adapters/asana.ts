/** Asana: a project's tasks, with a personal access token (CLAUDE.md §445). A task's section is its status. */

import { itemPeople, toolPerson } from "@/lib/integrations/people";
import { asArray, httpUrl, itemFields, moment, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
import { COMMENTS_PER_ITEM, externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import { hookId, signed } from "@/server/integrations/adapters/hook-parts";
import type { ProviderAdapter, ProviderHooks, ProviderScope, ProviderComments } from "@/server/integrations/adapters/types";
import { peopleFor, makeWriter, placeAndTick, placeStatus } from "@/server/integrations/adapters/writer";

const API = "https://app.asana.com/api/1.0";
const headers = (key: string) => ({ Authorization: `Bearer ${key}` });

/** Every page of a list, following Asana's own offsets. */
async function* pages(key: string, path: string): AsyncGenerator<unknown> {
  let offset: string | null = null;
  do {
    const res: unknown = await apiJson("Asana", `${API}${path}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`, { headers: headers(key) });
    yield* asArray(prop(res, "data"));
    offset = text(prop(prop(res, "next_page"), "offset"), 2000);
  } while (offset);
}

export function asanaItem(task: unknown, projectId: string): ExternalItem | null {
  const id = text(prop(task, "gid"), 100);
  // A section header from Asana's older lists comes back as a task called "Something:".
  if (!id || prop(task, "resource_subtype") === "section") return null;
  const membership = asArray(prop(task, "memberships")).find((m) => text(prop(prop(m, "project"), "gid"), 100) === projectId);
  const section = text(prop(prop(membership, "section"), "name"), 200);
  return {
    id,
    key: id,
    url: httpUrl(prop(task, "permalink_url")),
    updatedAt: moment(prop(task, "modified_at")),
    fields: itemFields({
      title: prop(task, "name"),
      fallbackTitle: "Task with no name",
      description: prop(task, "notes"),
      status: prop(task, "completed") === true ? "DONE" : statusFromName(section),
      priority: "MEDIUM",
      dueDate: prop(task, "due_on"),
    }),
    parentId: text(prop(prop(task, "parent"), "gid"), 100),
    people: itemPeople(true, prop(task, "assignee") ? [{ id: prop(prop(task, "assignee"), "gid"), name: prop(prop(task, "assignee"), "name") }] : []),
    archived: false,
    finished: prop(task, "completed") === true,
    meta: { key: null, status: section, assignee: text(prop(prop(task, "assignee"), "name"), 200) },
  };
}

const TASK_FIELDS = "name,notes,completed,due_on,modified_at,parent.gid,permalink_url,resource_subtype,memberships.project.gid,memberships.section.name,assignee.name,assignee.gid";

const send = (key: string, method: string, path: string, data: unknown, once = false) => apiJson<unknown>("Asana", `${API}${path}`, { headers: headers(key), write: true, once, method, body: { data } });

/** Whether a description has more to it than words: `notes`, all we read and write, would flatten it. */
export function asanaFormatted(html: unknown): boolean {
  const inside = (text(html, 200_000) ?? "").replace(/^<body>|<\/body>$/g, "");
  // An address by itself is made a link by Asana, and is again when it's sent back.
  return /<[a-z]/i.test(inside.replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([^<]*)<\/a>/gi, (whole, href: string, words: string) => (href.replace(/\/$/, "") === words.replace(/\/$/, "") ? words : whole)));
}

const asanaWriter = makeWriter<{ task: unknown; projectId: string }>({
  label: "Asana",
  // Priority is only ever a custom field there, if a project has one.
  lacks: ["priority"],
  async fetch({ secrets, scopeKey }, ref) {
    const task = prop(await orGone(apiJson("Asana", `${API}/tasks/${encodeURIComponent(ref.id)}?opt_fields=${TASK_FIELDS},memberships.section.gid,html_notes,due_at`, { headers: headers(secrets.apiKey) })), "data");
    const here = asArray(prop(task, "memberships")).some((m) => text(prop(prop(m, "project"), "gid"), 100) === scopeKey);
    return here ? { task, projectId: scopeKey } : null;
  },
  item: ({ task, projectId }) => asanaItem(task, projectId),
  description: ({ task }) => prop(task, "notes"),
  unsafe: ({ task }) => (asanaFormatted(prop(task, "html_notes")) ? "Asana's version has formatting, which ours would remove. Change it in Asana." : null),
  async change(job) {
    const { ctx, changes, wants, raw } = job;
    const key = ctx.secrets.apiKey;
    const at = encodeURIComponent(job.ref.id);
    const data: Record<string, unknown> = {};
    if (wants("title")) data.name = changes.title;
    if (wants("description")) data.notes = changes.description ?? "";
    if (wants("dueDate")) {
      const at = moment(prop(raw.task, "due_at"));
      const was = Date.parse(text(prop(raw.task, "due_on"), 40) ?? "");
      // Moved by whole days, so the time the client set stays.
      if (changes.dueDate !== null && at && !Number.isNaN(was)) data.due_at = new Date(at.getTime() + Date.parse(String(changes.dueDate)) - was).toISOString();
      else data.due_on = changes.dueDate;
    }
    const people = peopleFor(job, "Asana");
    if (people) data.assignee = people.one;
    let section: string | null = null;
    if (wants("status")) {
      const sections = [];
      for await (const s of pages(key, `/projects/${encodeURIComponent(ctx.scopeKey)}/sections?limit=100&opt_fields=name`)) {
        const id = text(prop(s, "gid"), 100);
        const name = text(prop(s, "name"), 200) ?? "";
        if (id) sections.push({ id, name, status: statusFromName(name) });
      }
      const mine = asArray(prop(raw.task, "memberships")).find((m) => text(prop(prop(m, "project"), "gid"), 100) === ctx.scopeKey);
      const now = placeStatus(ctx, sections.find((s) => s.id === text(prop(prop(mine, "section"), "gid"), 100)));
      const { to, tick } = placeAndTick(job, "Asana", sections, now, prop(raw.task, "completed") === true, { one: "section", many: "sections" });
      if (tick !== undefined) data.completed = tick;
      section = to?.id ?? null;
    }
    if (Object.keys(data).length) await job.attempt(Object.keys(changes).filter(wants), () => send(key, "PUT", `/tasks/${at}`, data));
    if (section && wants("status")) await job.attempt(["status"], () => send(key, "POST", `/sections/${encodeURIComponent(section)}/addTask`, { task: job.ref.id }));
    return null;
  },
  async create({ secrets, scopeKey }, name, notes) {
    const id = text(prop(prop(await send(secrets.apiKey, "POST", "/tasks", { name, projects: [scopeKey], ...(notes ? { notes } : {}) }, true), "data"), "gid"), 100);
    return id ? { id, key: null } : null;
  },
});

const asanaHooks: ProviderHooks = {
  handshake: "x-hook-secret",
  // Asana makes the secret and hands it to our address while this call is still waiting (hooks.ts).
  async subscribe({ secrets, scopeKey }, url) {
    // A comment doesn't count as the task changing, so it's asked for by itself (§483).
    const filters = [...["added", "changed", "undeleted"].map((action) => ({ resource_type: "task", action })), { resource_type: "story", resource_subtype: "comment_added", action: "added" }];
    const made = await send(secrets.apiKey, "POST", "/webhooks", { resource: scopeKey, target: url, filters }, true);
    const secret = text(prop(made, "X-Hook-Secret"), 500);
    return { id: hookId("Asana", prop(prop(made, "data"), "gid")), ...(secret ? { secret } : {}) };
  },
  async unsubscribe({ secrets }, id) {
    await orGone(apiJson("Asana", `${API}/webhooks/${encodeURIComponent(id)}`, { headers: headers(secrets.apiKey), method: "DELETE" }));
  },
  genuine: ({ headers: h, body, secret }) => signed(h.get("x-hook-signature"), body, secret),
  about: (payload) =>
    asArray(prop(payload, "events")).flatMap((e) => {
      const what = prop(prop(e, "resource"), "resource_type") === "story" ? prop(e, "parent") : prop(e, "resource");
      const id = prop(what, "resource_type") === "task" ? text(prop(what, "gid"), 100) : null;
      return id ? [{ id, key: null }] : [];
    }),
};

const asanaComments: ProviderComments = {
  everywhere: false,
  async read({ secrets }, since, item) {
    if (!item) return [];
    const res = await apiJson("Asana", `${API}/tasks/${encodeURIComponent(item.id)}/stories?resource_subtype=comment_added&sort_ascending=false&limit=${COMMENTS_PER_ITEM}&created_after=${encodeURIComponent(since.toISOString())}&opt_fields=resource_subtype,text,created_at,created_by.name`, { headers: headers(secrets.apiKey) });
    return asArray(prop(res, "data"))
      .filter((s) => prop(s, "resource_subtype") === "comment_added")
      .flatMap((s) => externalComment(since, { id: prop(s, "gid"), item: { id: item.id }, author: prop(prop(s, "created_by"), "name"), body: prop(s, "text"), at: prop(s, "created_at") }));
  },
  async add({ secrets }, item, body) {
    return madeComment("Asana", prop(prop(await send(secrets.apiKey, "POST", `/tasks/${encodeURIComponent(item.id)}/stories`, { text: body }, true), "data"), "gid"));
  },
};

export const asanaAdapter: ProviderAdapter = {
  provider: "ASANA",
  writer: asanaWriter,
  hooks: asanaHooks,
  comments: asanaComments,
  async people({ secrets, scopeKey }) {
    const res = await apiJson("Asana", `${API}/projects/${encodeURIComponent(scopeKey)}?opt_fields=members.name,members.email`, { headers: headers(secrets.apiKey) });
    return asArray(prop(prop(res, "data"), "members")).flatMap((m) => toolPerson({ id: prop(m, "gid"), name: prop(m, "name"), email: prop(m, "email") }));
  },
  oldestFirst: false,
  async account({ secrets }) {
    return text(prop(prop(await apiJson("Asana", `${API}/users/me?opt_fields=name`, { headers: headers(secrets.apiKey) }), "data"), "name"), 200);
  },
  async listScopes({ secrets }) {
    const out: ProviderScope[] = [];
    for await (const w of pages(secrets.apiKey, "/workspaces?limit=100&opt_fields=name")) {
      const groupId = text(prop(w, "gid"), 100);
      if (!groupId) continue;
      const groupName = text(prop(w, "name"), 200) ?? "Asana";
      for await (const p of pages(secrets.apiKey, `/projects?workspace=${encodeURIComponent(groupId)}&archived=false&limit=100&opt_fields=name,permalink_url`)) {
        const id = text(prop(p, "gid"), 100);
        if (id) out.push({ id, name: text(prop(p, "name"), 200) ?? "Untitled project", url: httpUrl(prop(p, "permalink_url")), groupId, groupName });
        if (out.length >= 1000) return out;
      }
    }
    return out;
  },
  async *items({ secrets, scopeKey, since }) {
    const q = `project=${encodeURIComponent(scopeKey)}&limit=100&opt_fields=${TASK_FIELDS}${since ? `&modified_since=${encodeURIComponent(since.toISOString())}` : ""}`;
    for await (const t of pages(secrets.apiKey, `/tasks?${q}`)) {
      const item = asanaItem(t, scopeKey);
      if (item) yield item;
    }
  },
};
