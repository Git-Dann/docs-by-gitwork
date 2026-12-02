/**
 * Jira Cloud REST v3, through the OAuth gateway (api.atlassian.com/ex/jira/{cloudId}/…).
 * CLAUDE.md §192.
 *
 * Retries: a 401 refreshes the token once; a 429 / 503 waits for Retry-After (capped) up to three
 * times. Anything else is thrown to the sync, which records it on the connection.
 */

import { accessTokenFor } from "@/server/integrations/credentials";
import { JiraAuthError } from "@/server/integrations/jira/oauth";
import { JIRA_ISSUE_FIELDS, type JiraIssue } from "@/lib/integrations/jira-map";

export class JiraApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

const MAX_RETRY_WAIT_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class JiraApi {
  constructor(
    private readonly connectionId: string,
    private readonly siteId: string,
  ) {}

  private base(): string {
    return `https://api.atlassian.com/ex/jira/${encodeURIComponent(this.siteId)}/rest/api/3`;
  }

  async request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let token = await accessTokenFor(this.connectionId);
    let refreshed = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(`${this.base()}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        token = await accessTokenFor(this.connectionId, { force: true });
        continue;
      }
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Math.min(MAX_RETRY_WAIT_MS, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * (attempt + 1)));
        continue;
      }
      if (res.status === 401) throw new JiraAuthError("Jira refused our sign-in after a refresh.", true);
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new JiraApiError(`Jira answered ${res.status} for ${path.split("?")[0]}${text ? `: ${text.slice(0, 300)}` : ""}`, res.status);
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    }
    throw new JiraApiError(`Jira kept asking us to slow down (${path.split("?")[0]}).`, 429);
  }

  /** Projects the connected account can see, up to 500 (enough for a picker). */
  async listProjects(): Promise<JiraProject[]> {
    const out: JiraProject[] = [];
    for (let startAt = 0; startAt < 500; startAt += 50) {
      const page = await this.request<{ values?: unknown[]; isLast?: boolean }>(
        `/project/search?startAt=${startAt}&maxResults=50&orderBy=name`,
      );
      for (const p of page.values ?? []) {
        const o = p as Record<string, unknown>;
        if (typeof o.id === "string" && typeof o.key === "string") {
          out.push({ id: o.id, key: o.key, name: typeof o.name === "string" ? o.name.slice(0, 200) : o.key });
        }
      }
      if (page.isLast !== false || !page.values?.length) break;
    }
    return out;
  }

  /** One page of a JQL search (the enhanced search endpoint, token-paged). */
  async searchIssues(jql: string, nextPageToken?: string): Promise<{ issues: JiraIssue[]; nextPageToken: string | null }> {
    const page = await this.request<{ issues?: unknown[]; nextPageToken?: string; isLast?: boolean }>("/search/jql", {
      method: "POST",
      body: { jql, fields: JIRA_ISSUE_FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
    });
    const issues: JiraIssue[] = [];
    for (const i of page.issues ?? []) {
      const o = i as Record<string, unknown>;
      if (typeof o.id === "string" && typeof o.key === "string" && o.fields && typeof o.fields === "object") {
        issues.push({ id: o.id, key: o.key, fields: o.fields as Record<string, unknown> });
      }
    }
    return { issues, nextPageToken: page.isLast === false && typeof page.nextPageToken === "string" ? page.nextPageToken : null };
  }

  async myself(): Promise<{ displayName: string | null }> {
    const me = await this.request<Record<string, unknown>>("/myself");
    return { displayName: typeof me.displayName === "string" ? me.displayName.slice(0, 200) : null };
  }
}

/** JQL string literal: quotes and backslashes escaped. A project key is [A-Z0-9_] anyway. */
export function jqlString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
