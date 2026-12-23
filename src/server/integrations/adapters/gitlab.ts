/** GitLab.com: a project's issues and milestones, with a read-only token (CLAUDE.md §448). */

import { asArray, httpUrl, itemFields, moment, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { githubPriority, githubStatus } from "@/server/integrations/adapters/github";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://gitlab.com/api/v4";
const PAGE = 100;
const MAX_PAGES = 10;
const get = (key: string, path: string) => apiJson<unknown>("GitLab", `${API}${path}`, { headers: { "PRIVATE-TOKEN": key } });

export function gitlabItem(issue: unknown): ExternalItem | null {
  const id = text(prop(issue, "id"), 100);
  const iid = text(prop(issue, "iid"), 20);
  if (!id || !iid) return null;
  return {
    id,
    key: `#${iid}`,
    url: httpUrl(prop(issue, "web_url")),
    updatedAt: moment(prop(issue, "updated_at")),
    fields: itemFields({
      title: prop(issue, "title"),
      fallbackTitle: `#${iid} (no title)`,
      description: prop(issue, "description"),
      // The same as GitHub: open or closed, and labels for the rest.
      status: githubStatus(issue),
      priority: githubPriority(issue),
      dueDate: prop(issue, "due_date"),
    }),
    parentId: null,
    releaseId: text(prop(prop(issue, "milestone"), "id"), 100),
    archived: false,
    meta: { key: `#${iid}`, status: text(prop(issue, "state"), 50), assignee: text(prop(asArray(prop(issue, "assignees"))[0], "name"), 200) },
  };
}

export const gitlabAdapter: ProviderAdapter = {
  provider: "GITLAB",
  oldestFirst: true,
  async account({ secrets }) {
    return text(prop(await get(secrets.apiKey, "/user"), "name"), 200);
  },
  async listScopes({ secrets }) {
    const out: ProviderScope[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = asArray(await get(secrets.apiKey, `/projects?membership=true&archived=false&order_by=last_activity_at&per_page=${PAGE}&page=${page}`));
      for (const p of list) {
        const id = text(prop(p, "id"), 100);
        const space = prop(p, "namespace");
        if (id) out.push({ id, name: text(prop(p, "name"), 200) ?? id, url: httpUrl(prop(p, "web_url")), groupId: text(prop(space, "id"), 100) ?? "gitlab", groupName: text(prop(space, "name"), 200) ?? "GitLab" });
      }
      if (list.length < PAGE) break;
    }
    return out;
  },
  async releases({ secrets, scopeKey }) {
    const out: ExternalRelease[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      // A group's milestones too: many teams keep them there, and issues point at those.
      const list = asArray(await get(secrets.apiKey, `/projects/${encodeURIComponent(scopeKey)}/milestones?include_ancestors=true&per_page=${PAGE}&page=${page}`));
      for (const m of list) {
        const r = externalRelease({ id: prop(m, "id"), name: prop(m, "title"), startDate: prop(m, "start_date"), endDate: prop(m, "due_date"), released: prop(m, "state") === "closed" });
        if (r) out.push(r);
      }
      if (list.length < PAGE) break;
    }
    return out;
  },
  async *items({ secrets, scopeKey, since }) {
    const base = `/projects/${encodeURIComponent(scopeKey)}/issues?scope=all&order_by=updated_at&sort=asc&per_page=${PAGE}`;
    // By time, not page number, for the reason GitHub is: an edit while we read moves things up.
    let from = since?.toISOString() ?? null;
    let page = 1;
    const seen = new Set<string>();
    for (;;) {
      const issues = asArray(await get(secrets.apiKey, `${base}${from ? `&updated_after=${encodeURIComponent(from)}` : ""}&page=${page}`));
      for (const i of issues) {
        const item = gitlabItem(i);
        const at = `${item?.id}@${item?.updatedAt?.getTime()}`;
        if (!item || seen.has(at)) continue;
        seen.add(at);
        yield item;
      }
      if (issues.length < PAGE) return;
      // Whether GitLab counts the moment itself isn't written down, so a millisecond before it.
      const last = moment(prop(issues[issues.length - 1], "updated_at"));
      const next = last ? new Date(last.getTime() - 1).toISOString() : null;
      if (next && (!from || next > from)) {
        from = next;
        page = 1;
      } else page++;
    }
  },
};
