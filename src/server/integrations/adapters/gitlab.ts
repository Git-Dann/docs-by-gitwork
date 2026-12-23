/** GitLab.com: a project's issues and milestones, with an access token (CLAUDE.md §448, §452). */

import { asArray, httpUrl, itemFields, moment, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { externalRelease, type ExternalRelease } from "@/lib/integrations/release";
import { githubPriority, githubStatus, labelChanges } from "@/server/integrations/adapters/github";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import { hookId, same, splitHookId } from "@/server/integrations/adapters/hook-parts";
import type { ProviderAdapter, ProviderHooks, ProviderScope } from "@/server/integrations/adapters/types";
import { makeWriter } from "@/server/integrations/adapters/writer";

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

const project = (scopeKey: string) => `/projects/${encodeURIComponent(scopeKey)}`;
const iidOf = (key: string | null) => /^#(\d+)$/.exec(key ?? "")?.[1] ?? null;
const send = (key: string, method: string, path: string, body: unknown) => apiJson<unknown>("GitLab", `${API}${path}`, { headers: { "PRIVATE-TOKEN": key }, write: true, once: method === "POST", method, body });
/** ⚠️ GitLab RUNS a line like "/close" or "/assign @someone" in a description, and takes it out. */
const COMMANDS = "GitLab would run the lines that start with / as commands. Take them out here, or change it in GitLab.";
const hasCommands = (s: string) => /^\s*\/[a-z]/im.test(s);

const gitlabWriter = makeWriter<unknown>({
  label: "GitLab",
  titleMax: 255,
  async fetch({ secrets, scopeKey }, ref) {
    const iid = iidOf(ref.key);
    const issue = iid && (await orGone(get(secrets.apiKey, `${project(scopeKey)}/issues/${iid}`)));
    return issue && text(prop(issue, "id"), 100) === ref.id ? issue : null;
  },
  item: gitlabItem,
  description: (issue) => prop(issue, "description"),
  unsafe: (_issue, ours) => (hasCommands(ours) ? COMMANDS : null),
  async change(job) {
    const { ctx, changes, wants, raw } = job;
    const body: Record<string, unknown> = {};
    if (wants("title")) body.title = changes.title;
    if (wants("description")) body.description = changes.description ?? "";
    if (wants("dueDate")) body.due_date = changes.dueDate ?? "";
    // Nought takes it out of its milestone.
    if (wants("release")) body.milestone_id = changes.release === null ? 0 : Number(changes.release);
    // Only ones the project has: GitLab makes any other it's sent.
    const labels = await labelChanges(job, async () => {
      const out: string[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const list = asArray(await get(ctx.secrets.apiKey, `${project(ctx.scopeKey)}/labels?per_page=${PAGE}&page=${page}`));
        out.push(...list.flatMap((l) => text(prop(l, "name"), 255) ?? []));
        if (list.length < PAGE) break;
      }
      return out;
    });
    if (labels.add.length) body.add_labels = labels.add.join(",");
    if (labels.remove.length) body.remove_labels = labels.remove.join(",");
    if (wants("status")) {
      const closed = prop(raw, "state") === "closed";
      if ((changes.status === "DONE") !== closed) body.state_event = closed ? "reopen" : "close";
    }
    if (!Object.keys(body).length) return raw;
    return await job.attempt(Object.keys(changes).filter(wants), () => send(ctx.secrets.apiKey, "PUT", `${project(ctx.scopeKey)}/issues/${iidOf(job.ref.key)}`, body));
  },
  async create({ secrets, scopeKey }, title, description) {
    const safe = description && !hasCommands(description) ? { description } : {};
    const item = gitlabItem(await send(secrets.apiKey, "POST", `${project(scopeKey)}/issues`, { title, ...safe }));
    return item && { id: item.id, key: item.key };
  },
});

const gitlabHooks: ProviderHooks = {
  async subscribe({ secrets, scopeKey }, url, secret) {
    const made = await send(secrets.apiKey, "POST", `${project(scopeKey)}/hooks`, { url, token: secret, issues_events: true, confidential_issues_events: true, milestone_events: true, push_events: false, enable_ssl_verification: true });
    return { id: `${scopeKey}#${hookId("GitLab", prop(made, "id"))}` };
  },
  async unsubscribe({ secrets }, id) {
    const [at, n] = splitHookId(id);
    await orGone(apiJson("GitLab", `${API}${project(at)}/hooks/${encodeURIComponent(n)}`, { headers: { "PRIVATE-TOKEN": secrets.apiKey }, method: "DELETE" }));
  },
  genuine: ({ headers, secret }) => same(headers.get("x-gitlab-token"), secret),
  about(payload) {
    const kind = prop(payload, "object_kind");
    if (kind === "milestone") return "all";
    const o = prop(payload, "object_attributes");
    const id = text(prop(o, "id"), 100);
    const iid = text(prop(o, "iid"), 20);
    return kind === "issue" && id && iid ? [{ id, key: `#${iid}` }] : [];
  },
};

export const gitlabAdapter: ProviderAdapter = {
  provider: "GITLAB",
  writer: gitlabWriter,
  hooks: gitlabHooks,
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
