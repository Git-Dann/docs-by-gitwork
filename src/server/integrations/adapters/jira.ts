/** Jira as an adapter (CLAUDE.md §193, §445): its own OAuth and REST client, mapped to plain items. */

import { adfToText, isJiraEpic, jiraIssueFields, jiraReleaseId, jiraVersionIds, jiraIssueMeta, jiraParentId, mapJiraStatus, parseJiraConfig, type JiraIssue, type JiraMappingConfig } from "@/lib/integrations/jira-map";
import { itemPeople, matchedPeople, peopleChange, toolPerson, withPeople } from "@/lib/integrations/people";
import { pickPriority, planStatus } from "@/lib/integrations/jira-write";
import { markdownToAdf, wouldLose } from "@/lib/integrations/markdown-adf";
import type { FieldMap, FieldValue } from "@/lib/integrations/three-way";
import { asArray, moment, prop, text, type ExternalItem } from "@/lib/integrations/item";
import { externalRelease } from "@/lib/integrations/release";
import { COMMENTS_PER_ITEM, externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { JiraApi, JiraApiError, jqlString, type JiraFieldMeta } from "@/server/integrations/jira/api";
import { jiraSigned } from "@/server/integrations/adapters/hook-parts";
import { ProviderError, type ProviderAdapter, type ProviderHooks, type ProviderScope, type ProviderWriter, type SendResult, type WriteContext, type ProviderComments } from "@/server/integrations/adapters/types";

export function jiraItem(issue: JiraIssue, config: unknown, siteUrl: string | null): ExternalItem {
  const fields = issue.fields ?? {};
  const subtask = prop(prop(fields, "issuetype"), "subtask") === true;
  const assignee = prop(fields, "assignee");
  return {
    id: issue.id,
    key: issue.key,
    url: siteUrl ? `${siteUrl}/browse/${encodeURIComponent(issue.key)}` : null,
    updatedAt: moment(prop(fields, "updated")),
    fields: jiraIssueFields(issue, parseJiraConfig(config)),
    // Only a sub-task hangs under its parent. An epic is a bigger thing than a card's parent.
    parentId: subtask ? jiraParentId(issue) : null,
    // A sub-task ships with its parent and belongs to its parent's epic.
    ...(subtask ? {} : { releaseId: jiraReleaseId(issue), epicId: isJiraEpic(issue) ? null : jiraParentId(issue) }),
    isEpic: isJiraEpic(issue),
    people: itemPeople(true, assignee ? [{ id: prop(assignee, "accountId"), name: prop(assignee, "displayName") }] : []),
    archived: false,
    meta: jiraIssueMeta(issue),
  };
}

/** Jira's own limits. */
const SUMMARY_MAX = 255;
const DESCRIPTION_MAX = 32_767;

function open({ connectionId, siteId }: WriteContext): JiraApi {
  if (!siteId) throw new ProviderError("This connection has no Jira site. Connect it again.", true);
  return new JiraApi(connectionId, siteId);
}

/** Only an issue still in the connected project: one moved elsewhere isn't ours to touch. */
async function issueInScope(api: JiraApi, ctx: WriteContext, id: string): Promise<JiraIssue | null> {
  const issue = await api.issue(id);
  return issue && prop(prop(issue.fields, "project"), "key") === ctx.scopeKey ? issue : null;
}

/** Jira said no to what we asked, as opposed to being unable to answer. */
function refusal(err: unknown): string {
  if (err instanceof JiraApiError && [400, 403, 404, 409, 422].includes(err.status)) {
    return err.reason ? `Jira said: ${err.reason}` : err.status === 403 ? "The account that connected Jira isn't allowed to change this." : "Jira wouldn't take it.";
  }
  throw err;
}

type Turned = { value: unknown; reads: FieldValue } | { why: string };

/** One of our fields as Jira wants it, with how it will read back. */
function turn(field: string, value: FieldValue, meta: JiraFieldMeta, config: JiraMappingConfig): Turned {
  if (field === "title") {
    const summary = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!summary) return { why: "Jira needs a title." };
    return summary.length > SUMMARY_MAX ? { why: `Jira's titles stop at ${SUMMARY_MAX} characters.` } : { value: summary, reads: summary };
  }
  if (field === "description") {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) return { value: null, reads: null };
    if (text.length > DESCRIPTION_MAX) return { why: `Jira's descriptions stop at ${DESCRIPTION_MAX.toLocaleString("en-GB")} characters.` };
    const doc = markdownToAdf(text);
    return { value: doc, reads: adfToText(doc) || null };
  }
  if (field === "priority") {
    const id = pickPriority(String(value), meta.options, config);
    return id ? { value: { id }, reads: value } : { why: "This Jira project has no priority that matches." };
  }
  if (field === "release") return { value: value === null ? [] : [{ id: String(value) }], reads: value };
  return { value, reads: value };
}

const JIRA_FIELD: Record<string, string> = { title: "summary", description: "description", priority: "priority", dueDate: "duedate", release: "fixVersions" };

const jiraWriter: ProviderWriter = {
  async read(ctx, { id }) {
    const issue = await issueInScope(open(ctx), ctx, id);
    return issue ? withPeople(jiraItem(issue, ctx.config, ctx.sites.find((s) => s.id === ctx.siteId)?.url ?? null), ctx.config) : null;
  },

  async send(ctx, { id }, changes) {
    const api = open(ctx);
    const config = parseJiraConfig(ctx.config);
    const out: SendResult = { sent: {}, refused: {} };
    const issue = await issueInScope(api, ctx, id);
    const current = prop(issue?.fields, "status");
    if (!issue) return { sent: {}, refused: Object.fromEntries(Object.keys(changes).map((f) => [f, "It isn't in the connected Jira project any more."])) };

    /** One person, and never in place of somebody of theirs. */
    const person = (value: FieldValue): Turned => {
      const change = peopleChange(withPeople(jiraItem(issue, ctx.config, null), ctx.config), value, "Jira");
      return "why" in change ? change : { value: typeof value === "string" ? { accountId: value } : null, reads: value };
    };

    const sendFields = async () => {
      const wanted = Object.keys(changes).filter((f) => Object.hasOwn(JIRA_FIELD, f));
      // Somebody of theirs has it already, and ours was only to come off.
      const theirs = prop(prop(issue.fields, "assignee"), "accountId");
      if (Object.hasOwn(changes, "assignee")) {
        if (changes.assignee === null && theirs && !matchedPeople(ctx.config).has(String(theirs))) out.sent.assignee = null;
        else wanted.push("assignee");
      }
      if (!wanted.length) return;
      const editable = await api.editable(id);
      const fields: Record<string, unknown> = {};
      const reads: FieldMap = {};
      for (const f of wanted) {
        const name = JIRA_FIELD[f] ?? f;
        const versions = f === "release" ? jiraVersionIds(issue).length : 0;
        const lost = f === "description" ? wouldLose(prop(issue.fields, "description")) : null;
        const t: Turned = !Object.hasOwn(editable, name)
          ? { why: "Jira doesn't let this be changed on this issue." }
          : versions > 1
            ? { why: `In Jira this is in ${versions} versions, and ours would replace them all. Change it in Jira.` }
            : lost
            ? { why: `Jira's version has ${lost}, which ours would delete. Change it in Jira.` }
            : f === "assignee"
            ? person(changes[f])
            : turn(f, changes[f], editable[name], config);
        if ("why" in t) out.refused[f] = t.why;
        else {
          fields[name] = t.value;
          reads[f] = t.reads;
        }
      }
      if (!Object.keys(fields).length) return;
      try {
        await api.edit(id, fields);
        Object.assign(out.sent, reads);
      } catch (err) {
        const why = refusal(err);
        for (const f of Object.keys(reads)) out.refused[f] = why;
      }
    };

    const sendStatus = async () => {
      if (!Object.hasOwn(changes, "status")) return;
      const from = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
      const transitions = await api.transitions(id);
      const plan = planStatus(from, String(changes.status), transitions, config);
      if (plan.kind === "refused") out.refused.status = plan.why;
      else if (plan.kind === "nothing") out.sent.status = mapJiraStatus(from, config);
      else {
        try {
          await api.move(id, plan.transitionId);
          out.sent.status = mapJiraStatus(transitions.find((t) => t.id === plan.transitionId)?.to, config);
        } catch (err) {
          out.refused.status = refusal(err);
        }
      }
    };

    // Many workflows lock a finished issue: reopen it before editing, and edit before finishing.
    const reopening = mapJiraStatus(current, config) === "DONE";
    for (const step of reopening ? [sendStatus, sendFields] : [sendFields, sendStatus]) await step();
    return out;
  },

  async create(ctx, given) {
    const api = open(ctx);
    const config = parseJiraConfig(ctx.config);
    const types = (await api.issueTypes(ctx.scopeKey)).filter((t) => !t.subtask && t.level === 0);
    const type = ["task", "story"].map((n) => types.find((t) => t.name.toLowerCase() === n)).find(Boolean) ?? types[0];
    if (!type) throw new ProviderError("That Jira project doesn't let the connected account make issues.", false, 409);
    const screen = await api.creatable(ctx.scopeKey, type.id);
    const fields: Record<string, unknown> = { project: { key: ctx.scopeKey }, issuetype: { id: type.id } };
    for (const [f, name] of Object.entries(JIRA_FIELD)) {
      const meta = screen.find((m) => m.id === name);
      if (!meta || given[f] === null || given[f] === undefined) continue;
      const t = turn(f, given[f], meta, config);
      if (!("why" in t)) fields[name] = t.value;
      else if (f === "title") throw new ProviderError(t.why, false, 409);
    }
    const missing = screen.filter((m) => m.needed && m.id !== "reporter" && !Object.hasOwn(fields, m.id));
    if (missing.length) {
      throw new ProviderError(`Jira asks for ${missing.slice(0, 3).map((m) => m.name).join(", ")} on every new ${type.name}. Make it in Jira with the same title and it will link to this card.`, false, 409);
    }
    try {
      return { id: await api.create(fields), key: null };
    } catch (err) {
      // Not a no, and not a sign-in problem: it may well exist now.
      if (err instanceof JiraApiError ? err.status >= 500 : (err as Error).name === "TimeoutError") {
        throw new ProviderError("Jira didn't give a clear answer, so it may have made this. Look there before trying again: if it did, the next sync links it by its title.");
      }
      throw new ProviderError(refusal(err), false, 409);
    }
  },
};

const jiraHooks: ProviderHooks = {
  // One address for the whole app is all Jira allows, five notifications for each person on a site,
  // and thirty days for each: hooks.ts asks again every week.
  async subscribe(ctx, url) {
    const id = await open(ctx).addHook(url, `project = ${jqlString(ctx.scopeKey)}`);
    return { id };
  },
  unsubscribe: (ctx, id) => open(ctx).dropHook(id),
  genuine: ({ headers }) => jiraSigned(headers.get("authorization")),
  about(payload) {
    const issue = prop(payload, "issue");
    const id = text(prop(issue, "id"), 100);
    if (id) return [{ id, key: text(prop(issue, "key"), 100) }];
    // Any project's on the site: Jira doesn't filter these, and names the project only by a number.
    return prop(payload, "version") ? "all" : [];
  },
  shared(payload) {
    const ids = prop(payload, "matchedWebhookIds");
    return { ids: asArray(ids).map(String), from: text(prop(prop(payload, "issue") ?? prop(payload, "version"), "self"), 1000) ?? "" };
  },
};

const jiraComments: ProviderComments = {
  everywhere: false,
  async read(ctx, since, item) {
    if (!item) return [];
    return (await open(ctx).comments(item.id, COMMENTS_PER_ITEM))
      // Only for some of their people: a role's, or an internal note on a service desk request.
      .filter((c) => !prop(c, "visibility") && prop(c, "jsdPublic") !== false)
      .flatMap((c) => externalComment(since, { id: prop(c, "id"), item: { id: item.id }, author: prop(prop(c, "author"), "displayName"), body: adfToText(prop(c, "body")), at: prop(c, "created") }));
  },
  add: async (ctx, item, body) => madeComment("Jira", await open(ctx).comment(item.id, markdownToAdf(body))),
};

export const jiraAdapter: ProviderAdapter = {
  provider: "JIRA",
  oldestFirst: true,
  async account({ connectionId }, siteId) {
    return siteId ? (await new JiraApi(connectionId, siteId).myself()).displayName : null;
  },
  async listScopes({ connectionId, sites }) {
    const out: ProviderScope[] = [];
    for (const site of sites) {
      for (const p of await new JiraApi(connectionId, site.id).listProjects()) {
        out.push({ id: p.key, name: p.name, url: `${site.url}/browse/${encodeURIComponent(p.key)}`, groupId: site.id, groupName: site.name });
      }
    }
    return out;
  },
  async *items({ connectionId, siteId, sites, scopeKey, since, startedAt, config }) {
    if (!siteId) throw new ProviderError("This connection has no Jira site. Connect it again.", true);
    const api = new JiraApi(connectionId, siteId);
    // A relative date ("-90m") rather than a timestamp: JQL reads absolute dates in the
    // approving user's own timezone, which we don't know.
    let jql = `project = ${jqlString(scopeKey)}`;
    if (since) jql += ` AND updated >= -${Math.max(1, Math.ceil((startedAt.getTime() - since.getTime()) / 60_000))}m`;
    jql += " ORDER BY updated ASC";
    const siteUrl = sites.find((s) => s.id === siteId)?.url ?? null;
    let page: string | null | undefined;
    do {
      const res = await api.searchIssues(jql, page ?? undefined);
      for (const issue of res.issues) yield jiraItem(issue, config, siteUrl);
      page = res.nextPageToken;
    } while (page);
  },
  async releases({ connectionId, siteId, scopeKey }) {
    if (!siteId) return [];
    return (await new JiraApi(connectionId, siteId).versions(scopeKey)).flatMap(
      (v) => externalRelease({ id: prop(v, "id"), name: prop(v, "name"), startDate: prop(v, "startDate"), endDate: prop(v, "releaseDate"), released: prop(v, "released") === true, archived: prop(v, "archived") === true }) ?? [],
    );
  },
  writer: jiraWriter,
  hooks: jiraHooks,
  comments: jiraComments,
  people: async (ctx) =>
    (await open(ctx).assignable(ctx.scopeKey)).flatMap((u) => (prop(u, "active") === false || (prop(u, "accountType") ?? "atlassian") !== "atlassian" ? [] : toolPerson({ id: prop(u, "accountId"), name: prop(u, "displayName"), email: prop(u, "emailAddress") }))),
};
