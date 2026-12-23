/** Asana: a project's tasks, with a personal access token (CLAUDE.md §445). A task's section is its status. */

import { asArray, httpUrl, itemFields, moment, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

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
    archived: false,
    finished: prop(task, "completed") === true,
    meta: { key: null, status: section, assignee: text(prop(prop(task, "assignee"), "name"), 200) },
  };
}

const TASK_FIELDS = "name,notes,completed,due_on,modified_at,parent.gid,permalink_url,resource_subtype,memberships.project.gid,memberships.section.name,assignee.name";

export const asanaAdapter: ProviderAdapter = {
  provider: "ASANA",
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
