/** ClickUp: a list's tasks, with a personal API token (CLAUDE.md §445). */

import { itemPeople, toolPerson } from "@/lib/integrations/people";
import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem, type FoundryTaskStatus } from "@/lib/integrations/item";
import { externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import { hookId, signed } from "@/server/integrations/adapters/hook-parts";
import { RefusedError, type ProviderAdapter, type ProviderHooks, type ProviderScope, type ProviderComments } from "@/server/integrations/adapters/types";
import { peopleFor, makeWriter, placeFor, placeStatus } from "@/server/integrations/adapters/writer";

const API = "https://api.clickup.com/api/v2";
const headers = (key: string) => ({ Authorization: key });
const get = (key: string, path: string) => apiJson<unknown>("ClickUp", `${API}${path}`, { headers: headers(key) });

const send = (key: string, method: string, path: string, body: unknown) => apiJson<unknown>("ClickUp", `${API}${path}`, { headers: headers(key), write: true, once: method === "POST", method, body });

/** ClickUp marks the finished kinds itself; the ones in between are only names. */
export function clickupStatus(status: unknown): FoundryTaskStatus {
  const type = text(prop(status, "type"), 50);
  if (type === "closed" || type === "done") return "DONE";
  const byName = statusFromName(prop(status, "status"));
  // A custom status isn't finished, whatever it is called ("QA complete").
  return byName === "DONE" ? "IN_REVIEW" : byName;
}

export function clickupItem(task: unknown): ExternalItem | null {
  const id = text(prop(task, "id"), 100);
  if (!id) return null;
  const key = text(prop(task, "custom_id"), 100) ?? id;
  return {
    id,
    key,
    url: httpUrl(prop(task, "url")),
    updatedAt: moment(prop(task, "date_updated")),
    fields: itemFields({
      title: prop(task, "name"),
      fallbackTitle: `${key} (no name)`,
      description: prop(task, "markdown_description") ?? prop(task, "description"),
      status: clickupStatus(prop(task, "status")),
      priority: priorityFromName(prop(prop(task, "priority"), "priority")),
      dueDate: prop(task, "due_date"),
    }),
    parentId: text(prop(task, "parent"), 100),
    people: itemPeople(false, asArray(prop(task, "assignees")).map((a) => ({ id: prop(a, "id"), name: prop(a, "username") }))),
    archived: prop(task, "archived") === true,
    meta: { key, status: text(prop(prop(task, "status"), "status"), 200), assignee: text(prop(asArray(prop(task, "assignees"))[0], "username"), 200) },
  };
}

const PRIORITY: Record<string, number> = { HIGH: 2, MEDIUM: 3, LOW: 4 };

const clickupWriter = makeWriter<unknown>({
  label: "ClickUp",
  async fetch({ secrets, scopeKey }, ref) {
    const task = await orGone(get(secrets.apiKey, `/task/${encodeURIComponent(ref.id)}?include_markdown_description=true`));
    // A task can be in more than one list.
    const lists = [prop(task, "list"), ...asArray(prop(task, "locations"))].map((l) => text(prop(l, "id"), 100));
    return task && lists.includes(scopeKey) ? task : null;
  },
  item: clickupItem,
  description: (task) => prop(task, "markdown_description") ?? prop(task, "description"),
  async change(job) {
    const { ctx, changes, wants, raw } = job;
    const key = ctx.secrets.apiKey;
    const body: Record<string, unknown> = {};
    if (wants("title")) body.name = changes.title;
    // A space is how ClickUp takes "nothing".
    if (wants("description")) body.markdown_content = changes.description ?? " ";
    if (wants("priority")) body.priority = PRIORITY[String(changes.priority)] ?? 3;
    const people = peopleFor(job, "ClickUp");
    if (people) body.assignees = { add: people.add.map(Number), rem: people.remove.map(Number) };
    if (wants("dueDate")) {
      const was = moment(prop(raw, "due_date"));
      // The time of day the client set stays.
      body.due_date = changes.dueDate === null ? null : Date.parse(`${changes.dueDate}T${was ? was.toISOString().slice(11) : "12:00:00.000Z"}`);
      if (changes.dueDate !== null && !was) body.due_date_time = false;
    }
    if (wants("status")) {
      // Its statuses belong to its home list.
      const list = await get(key, `/list/${encodeURIComponent(text(prop(prop(raw, "list"), "id"), 100) ?? ctx.scopeKey)}`);
      const places = asArray(prop(list, "statuses")).flatMap((s) => {
        const name = text(prop(s, "status"), 200);
        return name ? [{ id: name, name, status: clickupStatus(s), sure: ["open", "closed", "done"].includes(text(prop(s, "type"), 50) ?? "") }] : [];
      });
      const mine = text(prop(prop(raw, "status"), "status"), 200)?.toLowerCase();
      const to = placeFor(job, "ClickUp", places, placeStatus(ctx, places.find((p) => p.name.toLowerCase() === mine)), { one: "status", many: "statuses" });
      if (to) body.status = to.name;
    }
    if (Object.keys(body).length) await job.attempt(Object.keys(changes).filter(wants), () => send(key, "PUT", `/task/${encodeURIComponent(job.ref.id)}`, body));
    return null;
  },
  async create({ secrets, scopeKey }, name, description) {
    const id = text(prop(await send(secrets.apiKey, "POST", `/list/${encodeURIComponent(scopeKey)}/task`, { name, ...(description ? { markdown_content: description } : {}) }), "id"), 100);
    return id ? { id, key: null } : null;
  },
});

const clickupHooks: ProviderHooks = {
  async subscribe({ secrets, scopeKey }, url) {
    // It's asked of the workspace, which a list only names by way of its space.
    const space = text(prop(prop(await get(secrets.apiKey, `/list/${encodeURIComponent(scopeKey)}`), "space"), "id"), 100);
    let team: string | null = null;
    for (const t of asArray(prop(await get(secrets.apiKey, "/team"), "teams"))) {
      const id = text(prop(t, "id"), 100);
      if (!id) continue;
      if (asArray(prop(await get(secrets.apiKey, `/team/${encodeURIComponent(id)}/space?archived=false`), "spaces")).some((s) => text(prop(s, "id"), 100) === space)) team = id;
      if (team) break;
    }
    if (!team) throw new RefusedError("ClickUp", "that list's workspace can't be found");
    const events = ["taskCreated", "taskUpdated", "taskStatusUpdated", "taskPriorityUpdated", "taskDueDateUpdated", "taskMoved", "taskAssigneeUpdated", "taskCommentPosted"];
    const made = await send(secrets.apiKey, "POST", `/team/${encodeURIComponent(team)}/webhook`, { endpoint: url, events, list_id: Number(scopeKey) });
    const hook = prop(made, "webhook");
    const secret = text(prop(hook, "secret"), 500);
    if (!secret) throw new RefusedError("ClickUp", "it gave no signing secret");
    return { id: hookId("ClickUp", prop(hook, "id") ?? prop(made, "id")), secret };
  },
  async unsubscribe({ secrets }, id) {
    await orGone(apiJson("ClickUp", `${API}/webhook/${encodeURIComponent(id)}`, { headers: headers(secrets.apiKey), method: "DELETE" }));
  },
  genuine: ({ headers: h, body, secret }) => signed(h.get("x-signature"), body, secret),
  about(payload) {
    const id = text(prop(payload, "task_id"), 100);
    return id ? [{ id, key: null }] : [];
  },
};

const clickupComments: ProviderComments = {
  everywhere: false,
  async read({ secrets }, since, item) {
    if (!item) return [];
    const list = asArray(prop(await get(secrets.apiKey, `/task/${encodeURIComponent(item.id)}/comment`), "comments"));
    return list.flatMap((c) => externalComment(since, { id: prop(c, "id"), item: { id: item.id }, author: prop(prop(c, "user"), "username"), body: prop(c, "comment_text"), at: prop(c, "date") }));
  },
  async add({ secrets }, item, body) {
    return madeComment("ClickUp", prop(await send(secrets.apiKey, "POST", `/task/${encodeURIComponent(item.id)}/comment`, { comment_text: body, notify_all: false }), "id"));
  },
};

export const clickupAdapter: ProviderAdapter = {
  provider: "CLICKUP",
  writer: clickupWriter,
  hooks: clickupHooks,
  comments: clickupComments,
  async people({ secrets, scopeKey }) {
    const list = asArray(prop(await get(secrets.apiKey, `/list/${encodeURIComponent(scopeKey)}/member`), "members"));
    return list.flatMap((m) => toolPerson({ id: prop(m, "id"), name: prop(m, "username"), email: prop(m, "email") }));
  },
  oldestFirst: false,
  async account({ secrets }) {
    return text(prop(prop(await get(secrets.apiKey, "/user"), "user"), "username"), 200);
  },
  async listScopes({ secrets }) {
    const key = secrets.apiKey;
    const out: ProviderScope[] = [];
    const add = (lists: unknown, prefix: string, groupId: string, groupName: string, team: string) => {
      for (const l of asArray(lists)) {
        const id = text(prop(l, "id"), 100);
        if (id) out.push({ id, name: `${prefix}${text(prop(l, "name"), 200) ?? "Untitled list"}`, url: `https://app.clickup.com/${encodeURIComponent(team)}/v/li/${encodeURIComponent(id)}`, groupId, groupName });
      }
    };
    for (const team of asArray(prop(await get(key, "/team"), "teams"))) {
      const teamId = text(prop(team, "id"), 100);
      if (!teamId) continue;
      for (const space of asArray(prop(await get(key, `/team/${encodeURIComponent(teamId)}/space?archived=false`), "spaces"))) {
        const spaceId = text(prop(space, "id"), 100);
        if (!spaceId) continue;
        const spaceName = text(prop(space, "name"), 200) ?? "Space";
        const at = `/space/${encodeURIComponent(spaceId)}`;
        const [loose, folders] = await Promise.all([get(key, `${at}/list?archived=false`), get(key, `${at}/folder?archived=false`)]);
        add(prop(loose, "lists"), "", spaceId, spaceName, teamId);
        for (const f of asArray(prop(folders, "folders"))) add(prop(f, "lists"), `${text(prop(f, "name"), 200) ?? "Folder"} / `, spaceId, spaceName, teamId);
      }
    }
    return out;
  },
  async *items({ secrets, scopeKey, since }) {
    const q = `include_closed=true&subtasks=true&include_markdown_description=true&order_by=updated${since ? `&date_updated_gt=${since.getTime()}` : ""}`;
    for (let page = 0; ; page++) {
      const res = await get(secrets.apiKey, `/list/${encodeURIComponent(scopeKey)}/task?${q}&page=${page}`);
      const tasks = asArray(prop(res, "tasks"));
      for (const t of tasks) {
        const item = clickupItem(t);
        if (item) yield item;
      }
      if (prop(res, "last_page") === true || tasks.length === 0) return;
    }
  },
};
