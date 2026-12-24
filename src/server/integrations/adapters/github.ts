/** GitHub: a repository's issues, with a fine-grained token (CLAUDE.md §445). Pull requests are left out. */

import { itemPeople, toolPerson, type ToolPerson } from "@/lib/integrations/people";
import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, text, type ExternalItem, type FoundryTaskPriority, type FoundryTaskStatus } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { planLabels, type LabelPlan } from "@/lib/integrations/write-back";
import { COMMENT_PAGES, externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope, ProviderComments, ExternalComment } from "@/server/integrations/adapters/types";
import { peopleFor, makeWriter, type Job } from "@/server/integrations/adapters/writer";

const API = "https://api.github.com";
const MAX_REPO_PAGES = 5;

const headers = (key: string) => ({ Authorization: `Bearer ${key}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Foundry" });

export function labelNames(issue: unknown): string[] {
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
    people: itemPeople(false, asArray(prop(issue, "assignees")).map((a) => ({ id: prop(a, "login"), name: prop(a, "login") }))),
    archived: false,
    meta: { key: `#${number}`, status: text(prop(issue, "state"), 50), assignee: text(prop(prop(issue, "assignee"), "login"), 200) },
  };
}

/** "owner/name", each part encoded. */
function repoPath(full: string): string {
  return full.split("/").map(encodeURIComponent).join("/");
}

/**
 * GitHub and GitLab say In progress and High with labels. The ones to put on and take off for the
 * status and priority being sent, out of the labels the project already has.
 */
export async function labelChanges<Raw>(job: Job<Raw>, available: () => Promise<string[]>): Promise<{ add: string[]; remove: string[]; fields: string[] }> {
  const on = labelNames(job.raw);
  const out = { add: [] as string[], remove: [] as string[], fields: [] as string[] };
  // A finished issue is closed, whatever its labels say.
  const kinds = [job.wants("status") && job.changes.status !== "DONE" ? ("status" as const) : null, job.wants("priority") ? ("priority" as const) : null].filter((k) => k !== null);
  if (!kinds.length) return out;
  const all = await available();
  for (const kind of kinds) {
    const read = (labels: string[]) => (kind === "status" ? githubStatus({ state: "open", labels }) : githubPriority({ labels }));
    // Labels only know so much. UI done is as good as in review.
    const want = job.changes[kind] === "UI_DONE" ? "IN_REVIEW" : String(job.changes[kind]);
    const plan: LabelPlan = read(on) === want ? { asIs: true } : planLabels(kind, want, on, all, read);
    if ("why" in plan) job.refuse(kind, plan.why);
    else if ("asIs" in plan) job.asIs(kind);
    else {
      out.add.push(...plan.add);
      out.remove.push(...plan.remove);
      out.fields.push(kind);
    }
  }
  return out;
}

const numberOf = (key: string | null) => /^#(\d+)$/.exec(key ?? "")?.[1] ?? null;

const githubWriter = makeWriter<unknown>({
  label: "GitHub",
  titleMax: 256,
  // An issue has no due date of its own.
  lacks: ["dueDate"],
  async fetch({ secrets, scopeKey }, ref) {
    const n = numberOf(ref.key);
    const issue = n && (await orGone(apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/issues/${n}`, { headers: headers(secrets.apiKey) })));
    return issue && text(prop(issue, "id"), 100) === ref.id ? issue : null;
  },
  item: githubItem,
  description: (issue) => prop(issue, "body"),
  async change(job) {
    const { ctx, changes, wants, raw } = job;
    const h = { headers: headers(ctx.secrets.apiKey), write: true };
    const repo = `${API}/repos/${repoPath(ctx.scopeKey)}`;
    const at = `${repo}/issues/${numberOf(job.ref.key)}`;
    const body: Record<string, unknown> = {};
    const fields: string[] = [];
    const set = (f: string, v: Record<string, unknown>) => {
      Object.assign(body, v);
      fields.push(f);
    };
    if (wants("title")) set("title", { title: changes.title });
    if (wants("description")) set("description", { body: changes.description ?? "" });
    if (wants("release")) {
      const m = changes.release === null ? null : await milestoneNumber(ctx.secrets.apiKey, ctx.scopeKey, String(changes.release));
      if (m === undefined) job.refuse("release", "That milestone isn't in GitHub any more.");
      else set("release", { milestone: m });
    }
    const labels = await labelChanges(job, async () => {
      const out: string[] = [];
      for (let page = 1; page <= MAX_REPO_PAGES; page++) {
        const list = asArray(await apiJson("GitHub", `${repo}/labels?per_page=100&page=${page}`, { headers: h.headers }));
        out.push(...labelNames({ labels: list }));
        if (list.length < 100) break;
      }
      return out;
    });
    if (wants("status")) {
      const closed = prop(raw, "state") === "closed";
      if (changes.status === "DONE" && !closed) set("status", { state: "closed", state_reason: "completed" });
      else if (changes.status !== "DONE" && closed) set("status", { state: "open", state_reason: "reopened" });
    }
    // One by one, like the labels: whoever the client adds meanwhile stays on.
    const people = peopleFor(job, "GitHub");
    if (people) {
      await job.attempt(["assignee"], async () => {
        if (people.add.length) await apiJson("GitHub", `${at}/assignees`, { ...h, method: "POST", body: { assignees: people.add } });
        if (people.remove.length) await apiJson("GitHub", `${at}/assignees`, { ...h, method: "DELETE", body: { assignees: people.remove } });
      });
    }
    const answer = fields.length ? await job.attempt(fields, () => apiJson("GitHub", at, { ...h, method: "PATCH", body })) : null;
    if (!labels.add.length && !labels.remove.length) return answer;
    // One at a time rather than the whole set: a label the client adds meanwhile stays on.
    await job.attempt(labels.fields, async () => {
      if (labels.add.length) await apiJson("GitHub", `${at}/labels`, { ...h, method: "POST", body: { labels: labels.add } });
      for (const l of labels.remove) await orGone(apiJson("GitHub", `${at}/labels/${encodeURIComponent(l)}`, { ...h, method: "DELETE" }));
    });
    return null;
  },
  async create({ secrets, scopeKey }, title, body) {
    const made = await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/issues`, { headers: headers(secrets.apiKey), write: true, once: true, method: "POST", body: { title, ...(body ? { body } : {}) } });
    const item = githubItem(made);
    return item && { id: item.id, key: item.key };
  },
});

/** A milestone is set by its number in the repository, but known everywhere else by its id. */
async function milestoneNumber(key: string, scopeKey: string, id: string): Promise<number | undefined> {
  for (let page = 1; page <= MAX_REPO_PAGES; page++) {
    const list = asArray(await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/milestones?state=all&sort=due_on&direction=desc&per_page=100&page=${page}`, { headers: headers(key) }));
    const hit = prop(list.find((m) => text(prop(m, "id"), 100) === id), "number");
    if (typeof hit === "number") return hit;
    if (list.length < 100) break;
  }
  return undefined;
}

const githubComments: ProviderComments = {
  everywhere: true,
  async read({ secrets, scopeKey }, since) {
    const out: ExternalComment[] = [];
    for (let page = 1; page <= COMMENT_PAGES; page++) {
      const list = asArray(await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/issues/comments?since=${encodeURIComponent(since.toISOString())}&sort=created&direction=desc&per_page=100&page=${page}`, { headers: headers(secrets.apiKey) }));
      for (const c of list) {
        // Names the issue only by its address. A pull request's is one of these too, and isn't linked to anything.
        const n = /\/issues\/(\d+)$/.exec(text(prop(c, "issue_url"), 1000) ?? "")?.[1];
        out.push(...externalComment(since, { id: prop(c, "id"), item: { key: n && `#${n}` }, author: prop(prop(c, "user"), "login"), body: prop(c, "body"), at: prop(c, "created_at") }));
      }
      if (list.length < 100) break;
    }
    return out;
  },
  async add({ secrets, scopeKey }, item, body) {
    const made = await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/issues/${numberOf(item.key)}/comments`, { headers: headers(secrets.apiKey), write: true, once: true, method: "POST", body: { body } });
    return madeComment("GitHub", prop(made, "id"));
  },
};

export const githubAdapter: ProviderAdapter = {
  provider: "GITHUB",
  writer: githubWriter,
  comments: githubComments,
  async people({ secrets, scopeKey }) {
    const out: ToolPerson[] = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const list = asArray(await apiJson("GitHub", `${API}/repos/${repoPath(scopeKey)}/assignees?per_page=100&page=${page}`, { headers: headers(secrets.apiKey) }));
      // Only their login: a name or an address would be a question for each of them.
      out.push(...list.flatMap((u) => toolPerson({ id: prop(u, "login"), name: prop(u, "login") })));
      if (list.length < 100) break;
    }
    return out;
  },
  // No hooks: Foundry never adds anything to a repo but issues, and a webhook is a repo setting (§480).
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
