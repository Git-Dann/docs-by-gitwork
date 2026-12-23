/** Jira as an adapter (CLAUDE.md §193, §443): its own OAuth and REST client, mapped to plain items. */

import { jiraIssueFields, jiraIssueMeta, jiraParentId, parseJiraConfig, type JiraIssue } from "@/lib/integrations/jira-map";
import { moment, prop, type ExternalItem } from "@/lib/integrations/item";
import { JiraApi, jqlString } from "@/server/integrations/jira/api";
import { ProviderError, type ProviderAdapter, type ProviderScope } from "@/server/integrations/adapters/types";

export function jiraItem(issue: JiraIssue, config: unknown, siteUrl: string | null): ExternalItem {
  const fields = issue.fields ?? {};
  return {
    id: issue.id,
    key: issue.key,
    url: siteUrl ? `${siteUrl}/browse/${encodeURIComponent(issue.key)}` : null,
    updatedAt: moment(prop(fields, "updated")),
    fields: jiraIssueFields(issue, parseJiraConfig(config)),
    // Only a sub-task hangs under its parent. An epic is a bigger thing than a card's parent.
    parentId: prop(prop(fields, "issuetype"), "subtask") === true ? jiraParentId(issue) : null,
    archived: false,
    meta: jiraIssueMeta(issue),
  };
}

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
};
