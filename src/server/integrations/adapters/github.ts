/** GitHub: a repository's issues, with a fine-grained token (CLAUDE.md §445). Pull requests are left out. */

import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, text, type ExternalItem, type FoundryTaskPriority, type FoundryTaskStatus } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://api.github.com";
const MAX_REPO_PAGES = 5;

const headers = (key: string) => ({ Authorization: `Bearer ${key}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Foundry" });

function labelNames(issue: unknown): string[] {
  return asArray(prop(issue, "labels")).flatMap((l) => text(typeof l === "string" ? l : prop(l, "name"), 100) ?? []);
}

/** GitHub only knows open and closed, so an "in progress" or "in review" label says the rest. */
export function githubStatus(issue: unknown): FoundryTaskStatus {
  if (prop(issue, "state") === "closed") return "DONE";
  const labels = labelNames(issue).join(" | ").toLowerCase();
  if (/\b(in[ -]?review|needs[ -]?review|qa)\b/.test(labels)) return "IN_REVIEW";
  if (/\b(in[ -]?progress|wip|doing)\b/.test(labels)) return "DOING";
  if (/\bbacklog\b/.test(labels)) return "BACKLOG";
  return "TODO";
}

export function githubPriority(issue: unknown): FoundryTaskPriority {
  for (const l of labelNames(issue)) {
    const p = priorityFromName(l);
    if (p !== "MEDIUM") return p;
  }
  return "MEDIUM";
}

export function githubItem(issue: unknown): ExternalItem | null {
  const id = text(prop(issue, "id"), 100);
  const number = text(prop(issue, "number"), 20);
  if (!id || !number || prop(issue, "pull_request")) return null;
  return {
    id,
    key: `#${number}`,
    url: httpUrl(prop(issue, "html_url")),
    updatedAt: moment(prop(issue, "updated_at")),
    fields: itemFields({
      title: prop(issue, "title"),
      fallbackTitle: `#${number} (no title)`,
      description: prop(issue, "body"),
      status: githubStatus(issue),
      priority: githubPriority(issue),
      // Issues have no due date of their own; the milestone's is the nearest thing.
      dueDate: prop(prop(issue, "milestone"), "due_on"),
    }),
    parentId: null,
    releaseId: text(prop(prop(issue, "milestone"), "id"), 100),
    archived: false,
    meta: { key: `#${number}`, status: text(prop(issue, "state"), 50), assignee: text(prop(prop(issue, "assignee"), "login"), 200) },
  };
}

/** "owner/name", each part encoded. */
function repoPath(full: string): string {
  return full.split("/").map(encodeURIComponent).join("/");
}

export const githubAdapter: ProviderAdapter = {
  provider: "GITHUB",
  oldestFirst: true,
  async account({ secrets }) {
    return text(prop(await apiJson("GitHub", `${API}/user`, { headers: headers(secrets.apiKey) }), "login"), 200);
  },
  async listScopes({ secrets }) {
    const out: ProviderScope[] = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const repos = asArray(await apiJson("GitHub", `${API}/user/repos?per_page=100&sort=updated&page=${page}`, { headers: headers(secrets.apiKey) }));
      for (const r of repos) {
        const full = text(prop(r, "full_name"), 300);
        if (!full || prop(r, "has_issues") === false || prop(r, "archived") === true) continue;
        const owner = full.split("/")[0];
        out.push({ id: full, name: text(prop(r, "name"), 200) ?? full, url: httpUrl(prop(r, "html_url")), groupId: owner, groupName: owner });
      }
      if (repos.length < 100) break;
    }
    return out;
  },
  async releases({ secrets, scopeKey }) {
    const out: ExternalRelease[] = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const list = asArray(await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/milestones?state=all&sort=due_on&direction=desc&per_page=100&page=${page}`, { headers: headers(secrets.apiKey) }));
      for (const m of list) {
        // A milestone has no start. One closed without a due date went out the day it was closed.
        const r = externalRelease({ id: prop(m, "id"), name: prop(m, "title"), endDate: prop(m, "due_on") ?? prop(m, "closed_at"), released: prop(m, "state") === "closed" });
        if (r) out.push(r);
      }
      if (list.length < 100) break;
    }
    return out;
  },
  async *items({ secrets, scopeKey, since }) {
    const base = `${API}/repos/${repoPath(scopeKey)}/issues?state=all&sort=updated&direction=asc&per_page=100`;
    // Paged by time, not page number: an issue edited while we read moves to the end, and every
    // later one would shift up a place, so a numbered page would step over one.
    let from = since?.toISOString() ?? null;
    let page = 1;
    const seen = new Set<string>();
    for (;;) {
      const issues = asArray(await apiJson("GitHub", `${base}${from ? `&since=${encodeURIComponent(from)}` : ""}&page=${page}`, { headers: headers(secrets.apiKey) }));
      for (const i of issues) {
        const item = githubItem(i);
        const at = `${item?.id}@${item?.updatedAt?.getTime()}`;
        if (!item || seen.has(at)) continue;
        seen.add(at);
        yield item;
      }
      if (issues.length < 100) return;
      const last = moment(prop(issues[issues.length - 1], "updated_at"))?.toISOString() ?? null;
      // More than a page all changed in one second: that second has to be paged by number.
      if (last && (!from || last > new Date(from).toISOString())) {
        from = last;
        page = 1;
      } else page++;
    }
  },
};
