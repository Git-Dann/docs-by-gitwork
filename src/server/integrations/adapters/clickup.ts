/** ClickUp: a list's tasks, with a personal API token (CLAUDE.md §443). */

import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem, type FoundryTaskStatus } from "@/lib/integrations/item";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://api.clickup.com/api/v2";
const headers = (key: string) => ({ Authorization: key });
const get = (key: string, path: string) => apiJson<unknown>("ClickUp", `${API}${path}`, { headers: headers(key) });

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
    archived: prop(task, "archived") === true,
    meta: { key, status: text(prop(prop(task, "status"), "status"), 200), assignee: text(prop(asArray(prop(task, "assignees"))[0], "username"), 200) },
  };
}

export const clickupAdapter: ProviderAdapter = {
  provider: "CLICKUP",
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
