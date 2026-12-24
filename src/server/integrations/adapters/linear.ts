/** Linear: a team's issues, over its GraphQL API with a personal key (CLAUDE.md §445). */

import { itemPeople, toolPerson } from "@/lib/integrations/people";
import { asArray, httpUrl, itemFields, moment, prop, text, type ExternalItem, type FoundryTaskPriority, type FoundryTaskStatus } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { chooseStatus, statusLabel } from "@/lib/integrations/write-back";
import { COMMENT_PAGES, externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson } from "@/server/integrations/adapters/http";
import { hookId, signed } from "@/server/integrations/adapters/hook-parts";
import { ProviderError, ReadOnlyKeyError, RefusedError, type ProviderAdapter, type ProviderHooks, type ProviderScope, type ProviderComments, type ExternalComment } from "@/server/integrations/adapters/types";
import { peopleFor, makeWriter } from "@/server/integrations/adapters/writer";

const ENDPOINT = "https://api.linear.app/graphql";

async function query(key: string, q: string, variables: Record<string, unknown> = {}, write = false): Promise<unknown> {
  const res = await apiJson<unknown>("Linear", ENDPOINT, { method: "POST", headers: { Authorization: key }, body: { query: q, variables }, errorsInBody: true, once: q.startsWith("mutation Create") });
  // GraphQL reports failure in the body.
  const error = asArray(prop(res, "errors"))[0];
  if (error) {
    const code = text(prop(prop(error, "extensions"), "code"));
    if (code === "RATELIMITED") throw new ProviderError("Linear asked us to slow down. The next sync will carry on.", false, 503);
    if (write && code === "FORBIDDEN") throw new ReadOnlyKeyError("Linear");
    // Its own faults aren't an answer to what was asked.
    if (write && code !== "AUTHENTICATION_ERROR") {
      if (code === "INTERNAL_SERVER_ERROR") throw new ProviderError("Linear had a problem of its own. The next sync will try again.");
      throw new RefusedError("Linear", text(prop(prop(error, "extensions"), "userPresentableMessage"), 200) ?? text(prop(error, "message"), 200));
    }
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
    people: itemPeople(true, prop(n, "assignee") ? [{ id: prop(prop(n, "assignee"), "id"), name: prop(prop(n, "assignee"), "displayName") }] : []),
    archived: Boolean(prop(n, "archivedAt")),
    meta: { key, status: text(prop(prop(n, "state"), "name"), 200), assignee: text(prop(prop(n, "assignee"), "displayName"), 200) },
  };
}

const ISSUE = "id identifier title description url updatedAt archivedAt dueDate priority state { name type } parent { id } project { id } assignee { id displayName }";
const ISSUES = `query Issues($team: ID!, $after: String, $since: DateTimeOrDuration) {
  issues(first: 100, after: $after, includeArchived: true, filter: { team: { id: { eq: $team } }, updatedAt: { gte: $since } }) {
    nodes { ${ISSUE} }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** A Linear project is what a team plans by: a name, a start and a target date. */
const PROJECTS = `query Projects($team: String!, $after: String) {
  team(id: $team) { projects(first: 50, after: $after) { nodes { id name startDate targetDate completedAt canceledAt archivedAt } pageInfo { hasNextPage endCursor } } }
}`;

/** Asked for by a filter, so one that's gone, or in another team, is an empty list and not an error. */
const ONE = `query Issue($id: ID!, $team: ID!) { issues(first: 1, includeArchived: true, filter: { id: { eq: $id }, team: { id: { eq: $team } } }) { nodes { ${ISSUE} } } }`;
const STATES = "query States($team: String!) { team(id: $team) { states(first: 250) { nodes { id name type } } } }";
const PRIORITY: Record<string, number> = { HIGH: 2, MEDIUM: 3, LOW: 4 };

const linearWriter = makeWriter<unknown>({
  label: "Linear",
  async fetch({ secrets, scopeKey }, ref) {
    return asArray(prop(prop(await query(secrets.apiKey, ONE, { id: ref.id, team: scopeKey }), "issues"), "nodes"))[0] ?? null;
  },
  item: linearItem,
  description: (n) => prop(n, "description"),
  async change(job) {
    const { ctx, ref, raw, changes, wants, refuse, asIs, attempt } = job;
    const key = ctx.secrets.apiKey;
    const input: Record<string, unknown> = {};
    if (wants("title")) input.title = changes.title;
    // Null would leave it as it is.
    if (wants("description")) input.description = changes.description ?? "";
    if (wants("priority")) input.priority = PRIORITY[String(changes.priority)] ?? 3;
    if (wants("dueDate")) input.dueDate = changes.dueDate;
    if (wants("release")) input.projectId = changes.release;
    const people = peopleFor(job, "Linear");
    if (people) input.assigneeId = people.one;
    if (wants("status")) {
      const states = asArray(prop(prop(prop(await query(key, STATES, { team: ctx.scopeKey }), "team"), "states"), "nodes")).flatMap((s) => {
        const id = text(prop(s, "id"), 100);
        const name = text(prop(s, "name"), 200);
        // Finished without being done: never chosen for someone.
        return id && name && !["canceled", "duplicate", "triage"].includes(text(prop(s, "type"), 50) ?? "") ? [{ id, name, status: linearStatus(s) }] : [];
      });
      const want = String(changes.status);
      const choice = chooseStatus(linearStatus(prop(raw, "state")), want, states);
      if (choice.kind === "pick") input.stateId = states.find((s) => s.name.toLowerCase() === choice.name)?.id;
      else if (choice.kind === "nothing") asIs("status");
      else refuse("status", choice.kind === "none" ? `Linear has no status for ${statusLabel(want)}.` : `Linear has more than one status for ${statusLabel(want)} (${choice.names.join(", ")}). Move it in Linear.`);
    }
    if (!Object.keys(input).length) return raw;
    const data = await attempt(Object.keys(changes).filter(wants), () => query(key, `mutation Update($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { ${ISSUE} } } }`, { id: ref.id, input }, true));
    return prop(prop(data, "issueUpdate"), "issue") ?? null;
  },
  async create({ secrets, scopeKey }, title, description) {
    const data = await query(secrets.apiKey, "mutation Create($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier } } }", { input: { teamId: scopeKey, title, ...(description ? { description } : {}) } }, true);
    const issue = prop(prop(data, "issueCreate"), "issue");
    const id = text(prop(issue, "id"), 100);
    return id ? { id, key: text(prop(issue, "identifier"), 100) } : null;
  },
});

const linearHooks: ProviderHooks = {
  async subscribe({ secrets, scopeKey }, url, secret) {
    const data = await query(secrets.apiKey, "mutation CreateHook($input: WebhookCreateInput!) { webhookCreate(input: $input) { success webhook { id } } }", { input: { url, teamId: scopeKey, resourceTypes: ["Issue", "Project", "Comment"], secret, label: "Foundry" } }, true);
    return { id: hookId("Linear", prop(prop(prop(data, "webhookCreate"), "webhook"), "id")) };
  },
  async unsubscribe({ secrets }, id) {
    await query(secrets.apiKey, "mutation DropHook($id: String!) { webhookDelete(id: $id) { success } }", { id }, true);
  },
  genuine: ({ headers, body, secret }) => signed(headers.get("linear-signature"), body, secret),
  about(payload) {
    if (prop(payload, "type") === "Project") return "all";
    const what = prop(payload, "type");
    const id = what === "Issue" || what === "Comment" ? text(prop(prop(payload, "data"), what === "Issue" ? "id" : "issueId"), 100) : null;
    return id ? [{ id, key: null }] : [];
  },
};

const COMMENTS = `query Comments($team: ID!, $since: DateTimeOrDuration, $after: String) {
  comments(first: 100, after: $after, filter: { issue: { team: { id: { eq: $team } } }, createdAt: { gte: $since } }) {
    nodes { id body createdAt issueId user { displayName } externalUser { name } botActor { name } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const linearComments: ProviderComments = {
  everywhere: true,
  async read({ secrets, scopeKey }, since) {
    const out: ExternalComment[] = [];
    let after: string | null = null;
    for (let page = 0; page < COMMENT_PAGES; page++) {
      const res: unknown = prop(await query(secrets.apiKey, COMMENTS, { team: scopeKey, since: since.toISOString(), after }), "comments");
      for (const c of asArray(prop(res, "nodes"))) {
        const author = prop(prop(c, "user"), "displayName") ?? prop(prop(c, "externalUser"), "name") ?? prop(prop(c, "botActor"), "name");
        out.push(...externalComment(since, { id: prop(c, "id"), item: { id: prop(c, "issueId") }, author, body: prop(c, "body"), at: prop(c, "createdAt") }));
      }
      const info = prop(res, "pageInfo");
      after = prop(info, "hasNextPage") === true ? text(prop(info, "endCursor"), 500) : null;
      if (!after) break;
    }
    return out;
  },
  async add({ secrets }, item, body) {
    const data = await query(secrets.apiKey, "mutation CreateComment($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }", { input: { issueId: item.id, body } }, true);
    return madeComment("Linear", prop(prop(prop(data, "commentCreate"), "comment"), "id"));
  },
};

export const linearAdapter: ProviderAdapter = {
  provider: "LINEAR",
  writer: linearWriter,
  hooks: linearHooks,
  comments: linearComments,
  async people({ secrets, scopeKey }) {
    const data = await query(secrets.apiKey, "query People($team: String!) { team(id: $team) { members(first: 250) { nodes { id name email active } } } }", { team: scopeKey });
    return asArray(prop(prop(prop(data, "team"), "members"), "nodes")).flatMap((u) => (prop(u, "active") === false ? [] : toolPerson({ id: prop(u, "id"), name: prop(u, "name"), email: prop(u, "email") })));
  },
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
