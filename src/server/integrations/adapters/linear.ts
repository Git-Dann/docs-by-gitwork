/** Linear: a team's issues, over its GraphQL API with a personal key (CLAUDE.md §445). */

import { asArray, httpUrl, itemFields, moment, prop, text, type ExternalItem, type FoundryTaskPriority, type FoundryTaskStatus } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { apiJson } from "@/server/integrations/adapters/http";
import { ProviderError, type ProviderAdapter, type ProviderScope } from "@/server/integrations/adapters/types";

const ENDPOINT = "https://api.linear.app/graphql";

async function query(key: string, q: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  const res = await apiJson<unknown>("Linear", ENDPOINT, { method: "POST", headers: { Authorization: key }, body: { query: q, variables } });
  // GraphQL reports failure in the body.
  const error = asArray(prop(res, "errors"))[0];
  if (error) {
    const code = text(prop(prop(error, "extensions"), "code"));
    const auth = code === "AUTHENTICATION_ERROR" || code === "FORBIDDEN";
    throw new ProviderError(auth ? "Linear refused the key. It may have been deleted." : `Linear couldn't answer: ${text(prop(error, "message"), 200) ?? "unknown error"}`, auth, 422);
  }
  return prop(res, "data");
}

/** Linear says what kind each state is, whatever a team calls it. */
export function linearStatus(state: unknown): FoundryTaskStatus {
  const type = text(prop(state, "type"));
  if (type === "completed" || type === "canceled" || type === "duplicate") return "DONE";
  if (type === "started") return /review|qa|testing/i.test(text(prop(state, "name")) ?? "") ? "IN_REVIEW" : "DOING";
  if (type === "backlog" || type === "triage") return "BACKLOG";
  return "TODO";
}

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export function linearPriority(p: unknown): FoundryTaskPriority {
  return p === 1 || p === 2 ? "HIGH" : p === 4 ? "LOW" : "MEDIUM";
}

export function linearItem(n: unknown): ExternalItem | null {
  const id = text(prop(n, "id"), 100);
  const key = text(prop(n, "identifier"), 100);
  if (!id || !key) return null;
  return {
    id,
    key,
    url: httpUrl(prop(n, "url")),
    updatedAt: moment(prop(n, "updatedAt")),
    fields: itemFields({
      title: prop(n, "title"),
      fallbackTitle: `${key} (no title)`,
      description: prop(n, "description"),
      status: linearStatus(prop(n, "state")),
      priority: linearPriority(prop(n, "priority")),
      dueDate: prop(n, "dueDate"),
    }),
    parentId: text(prop(prop(n, "parent"), "id"), 100),
    releaseId: text(prop(prop(n, "project"), "id"), 100),
    archived: Boolean(prop(n, "archivedAt")),
    meta: { key, status: text(prop(prop(n, "state"), "name"), 200), assignee: text(prop(prop(n, "assignee"), "displayName"), 200) },
  };
}

const ISSUES = `query Issues($team: ID!, $after: String, $since: DateTimeOrDuration) {
  issues(first: 100, after: $after, includeArchived: true, filter: { team: { id: { eq: $team } }, updatedAt: { gte: $since } }) {
    nodes { id identifier title description url updatedAt archivedAt dueDate priority state { name type } parent { id } project { id } assignee { displayName } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** A Linear project is what a team plans by: a name, a start and a target date. */
const PROJECTS = `query Projects($team: String!, $after: String) {
  team(id: $team) { projects(first: 50, after: $after) { nodes { id name startDate targetDate completedAt canceledAt archivedAt } pageInfo { hasNextPage endCursor } } }
}`;

export const linearAdapter: ProviderAdapter = {
  provider: "LINEAR",
  oldestFirst: false,
  async account({ secrets }) {
    return text(prop(prop(await query(secrets.apiKey, "{ viewer { name } }"), "viewer"), "name"), 200);
  },
  async listScopes({ secrets }) {
    const data = await query(secrets.apiKey, "{ organization { id name urlKey } teams(first: 250) { nodes { id key name } } }");
    const org = prop(data, "organization");
    const urlKey = text(prop(org, "urlKey"), 100);
    return asArray(prop(prop(data, "teams"), "nodes")).flatMap((t): ProviderScope[] => {
      const id = text(prop(t, "id"), 100);
      const key = text(prop(t, "key"), 50);
      if (!id || !key) return [];
      return [
        {
          id,
          name: text(prop(t, "name"), 200) ?? key,
          url: urlKey ? `https://linear.app/${encodeURIComponent(urlKey)}/team/${encodeURIComponent(key)}` : null,
          groupId: text(prop(org, "id"), 100) ?? "linear",
          groupName: text(prop(org, "name"), 200) ?? "Linear",
        },
      ];
    });
  },
  async releases({ secrets, scopeKey }) {
    const out: ExternalRelease[] = [];
    let after: string | null = null;
    do {
      const page: unknown = prop(prop(await query(secrets.apiKey, PROJECTS, { team: scopeKey, after }), "team"), "projects");
      for (const p of asArray(prop(page, "nodes"))) {
        const done = prop(p, "completedAt");
        const r = externalRelease({ id: prop(p, "id"), name: prop(p, "name"), startDate: prop(p, "startDate"), endDate: prop(p, "targetDate") ?? done, released: Boolean(done), archived: Boolean(prop(p, "archivedAt") || prop(p, "canceledAt")) });
        if (r) out.push(r);
      }
      const info = prop(page, "pageInfo");
      after = prop(info, "hasNextPage") === true ? text(prop(info, "endCursor"), 500) : null;
    } while (after && out.length < 500);
    return out;
  },
  async *items({ secrets, scopeKey, since }) {
    let after: string | null = null;
    do {
      const page: unknown = prop(await query(secrets.apiKey, ISSUES, { team: scopeKey, after, since: (since ?? new Date(0)).toISOString() }), "issues");
      for (const n of asArray(prop(page, "nodes"))) {
        const item = linearItem(n);
        if (item) yield item;
      }
      const info = prop(page, "pageInfo");
      after = prop(info, "hasNextPage") === true ? text(prop(info, "endCursor"), 500) : null;
    } while (after);
  },
};
