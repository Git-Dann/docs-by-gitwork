/**
 * Jira Cloud REST v3, through the OAuth gateway (api.atlassian.com/ex/jira/{cloudId}/…).
 * CLAUDE.md §193.
 *
 * Retries: a 401 refreshes the token once; a 429 / 503 waits for Retry-After (capped) up to three
 * times. Anything else is thrown to the sync, which records it on the connection.
 */

import { accessTokenFor } from "@/server/integrations/credentials";
import { JiraAuthError } from "@/server/integrations/jira/oauth";
import { asArray } from "@/lib/integrations/item";
import { JIRA_ISSUE_FIELDS, type JiraIssue } from "@/lib/integrations/jira-map";
import type { JiraTransition } from "@/lib/integrations/jira-write";

export class JiraApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Jira's own explanation, without the address or code. */
    public readonly reason: string | null = null,
  ) {
    super(message);
  }
}

export interface JiraFieldMeta {
  id: string;
  name: string;
  /** Required, and Jira won't fill it in by itself. */
  needed: boolean;
  options: { id: string; name: string }[];
}

function fieldMeta(id: string, raw: unknown): JiraFieldMeta {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const options = Array.isArray(o.allowedValues) ? o.allowedValues : [];
  return {
    id,
    name: typeof o.name === "string" ? o.name.slice(0, 100) : id,
    needed: o.required === true && o.hasDefaultValue !== true,
    options: options.flatMap((v) => {
      const x = v as Record<string, unknown> | null;
      return x && typeof x.id === "string" && typeof x.name === "string" ? [{ id: x.id, name: x.name }] : [];
    }),
  };
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

/** "Due date is not on the screen", out of Jira's { errorMessages, errors }. */
function jiraReason(text: string): string | null {
  try {
    const { errorMessages, errors } = JSON.parse(text) as { errorMessages?: unknown; errors?: unknown };
    const said = [...(Array.isArray(errorMessages) ? errorMessages : []), ...(errors && typeof errors === "object" ? Object.values(errors) : [])].filter((m): m is string => typeof m === "string" && m.trim() !== "");
    return said.length ? said.join(" ").slice(0, 300) : null;
  } catch {
    return null;
  }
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

  async request<T>(path: string, init: { method?: string; body?: unknown; once?: boolean } = {}): Promise<T> {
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
      // `once`: a 503 may have done it anyway, and a second issue is worse than an error.
      if ((res.status === 429 || (res.status === 503 && !init.once)) && attempt < 3) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Math.min(MAX_RETRY_WAIT_MS, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * (attempt + 1)));
        continue;
      }
      if (res.status === 401) throw new JiraAuthError("Jira refused our sign-in after a refresh.", true);
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new JiraApiError(`Jira answered ${res.status} for ${path.split("?")[0]}${text ? `: ${text.slice(0, 300)}` : ""}`, res.status, jiraReason(text));
      }
      if (res.status === 202 || res.status === 204) return undefined as T;
      return ((await res.json()) ?? {}) as T;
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
      for (const p of asArray(page.values)) {
        const o = p as Record<string, unknown>;
        if (typeof o.id === "string" && typeof o.key === "string") {
          out.push({ id: o.id, key: o.key, name: typeof o.name === "string" ? o.name.slice(0, 200) : o.key });
        }
      }
      if (page.isLast !== false || !page.values?.length) break;
    }
    return out;
  }

  /** A project's versions, all of them (Jira doesn't page this one). */
  async versions(projectKey: string): Promise<unknown[]> {
    const r = await this.request<unknown>(`/project/${encodeURIComponent(projectKey)}/versions`);
    return Array.isArray(r) ? r : [];
  }

  /** One page of a JQL search (the enhanced search endpoint, token-paged). */
  async searchIssues(jql: string, nextPageToken?: string): Promise<{ issues: JiraIssue[]; nextPageToken: string | null }> {
    const page = await this.request<{ issues?: unknown[]; nextPageToken?: string; isLast?: boolean }>("/search/jql", {
      method: "POST",
      body: { jql, fields: JIRA_ISSUE_FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
    });
    const issues: JiraIssue[] = [];
    for (const i of asArray(page.issues)) {
      const o = (i ?? {}) as Record<string, unknown>;
      if (typeof o.id === "string" && typeof o.key === "string" && o.fields && typeof o.fields === "object") {
        issues.push({ id: o.id, key: o.key, fields: o.fields as Record<string, unknown> });
      }
    }
    return { issues, nextPageToken: page.isLast === false && typeof page.nextPageToken === "string" ? page.nextPageToken : null };
  }

  /** One issue as it is now. Search can lag behind an edit; this doesn't. Null when it's gone. */
  async issue(id: string): Promise<JiraIssue | null> {
    try {
      const o = await this.request<Record<string, unknown>>(`/issue/${encodeURIComponent(id)}?fields=${JIRA_ISSUE_FIELDS.join(",")}`);
      return typeof o.id === "string" && typeof o.key === "string" && o.fields && typeof o.fields === "object" ? { id: o.id, key: o.key, fields: o.fields as Record<string, unknown> } : null;
    } catch (err) {
      if (err instanceof JiraApiError && err.status === 404) return null;
      throw err;
    }
  }

  /** The fields this account may edit on an issue right now. */
  async editable(id: string): Promise<Record<string, JiraFieldMeta>> {
    const r = await this.request<{ fields?: Record<string, unknown> }>(`/issue/${encodeURIComponent(id)}/editmeta`);
    return Object.fromEntries(Object.entries(r.fields ?? {}).map(([k, v]) => [k, fieldMeta(k, v)]));
  }

  async edit(id: string, fields: Record<string, unknown>): Promise<void> {
    await this.request(`/issue/${encodeURIComponent(id)}`, { method: "PUT", body: { fields } });
  }

  /** The moves its workflow allows from where it is. */
  async transitions(id: string): Promise<JiraTransition[]> {
    const r = await this.request<{ transitions?: unknown[] }>(`/issue/${encodeURIComponent(id)}/transitions?expand=transitions.fields`);
    return asArray(r.transitions).flatMap((t) => {
      const o = t as { id?: unknown; name?: unknown; to?: unknown; isAvailable?: unknown; fields?: unknown };
      if (typeof o?.id !== "string" || !o.to || typeof o.to !== "object" || o.isAvailable === false) return [];
      const fields = o.fields && typeof o.fields === "object" ? Object.entries(o.fields).map(([k, v]) => fieldMeta(k, v)) : [];
      return [{ id: o.id, name: typeof o.name === "string" ? o.name : "", to: o.to as Record<string, unknown>, needs: fields.filter((f) => f.needed).map((f) => f.name) }];
    });
  }

  async move(id: string, transitionId: string): Promise<void> {
    await this.request(`/issue/${encodeURIComponent(id)}/transitions`, { method: "POST", body: { transition: { id: transitionId } } });
  }

  async issueTypes(projectKey: string): Promise<{ id: string; name: string; subtask: boolean; level: number }[]> {
    const r = await this.request<{ issueTypes?: unknown[] }>(`/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=100`);
    return asArray(r.issueTypes).flatMap((t) => {
      const o = t as Record<string, unknown>;
      return typeof o?.id === "string" && typeof o.name === "string" ? [{ id: o.id, name: o.name, subtask: o.subtask === true, level: typeof o.hierarchyLevel === "number" ? o.hierarchyLevel : 0 }] : [];
    });
  }

  /** The fields making one of these takes. */
  async creatable(projectKey: string, typeId: string): Promise<JiraFieldMeta[]> {
    const r = await this.request<{ fields?: unknown[] }>(`/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(typeId)}?maxResults=200`);
    return asArray(r.fields).flatMap((f) => {
      const id = (f as { fieldId?: unknown } | null)?.fieldId;
      return typeof id === "string" ? [fieldMeta(id, f)] : [];
    });
  }

  async create(fields: Record<string, unknown>): Promise<string> {
    const r = await this.request<{ id?: unknown }>("/issue", { method: "POST", body: { fields }, once: true });
    if (typeof r.id !== "string") throw new JiraApiError("Jira didn't say what it made.", 502);
    return r.id;
  }

  /** Everybody an issue in the project can be given to (§484). */
  async assignable(projectKey: string): Promise<unknown[]> {
    const out: unknown[] = [];
    // Fewer than asked for doesn't mean the end: Jira drops the ones it won't show after counting them.
    for (let startAt = 0; startAt < 1000; startAt += 100) {
      const page = asArray(await this.request<unknown>(`/user/assignable/search?project=${encodeURIComponent(projectKey)}&startAt=${startAt}&maxResults=100`));
      out.push(...page);
      if (!page.length) break;
    }
    return out;
  }

  /** The newest first (§483). */
  async comments(id: string, max: number): Promise<unknown[]> {
    return asArray((await this.request<{ comments?: unknown }>(`/issue/${encodeURIComponent(id)}/comment?orderBy=-created&maxResults=${max}`)).comments);
  }

  async comment(id: string, body: unknown): Promise<unknown> {
    return (await this.request<{ id?: unknown }>(`/issue/${encodeURIComponent(id)}/comment`, { method: "POST", body: { body }, once: true })).id;
  }

  /** Ask to be told when an issue or version in the project changes. Its id (§480). */
  async addHook(url: string, jqlFilter: string): Promise<string> {
    const events = ["jira:issue_created", "jira:issue_updated", "comment_created", "jira:version_created", "jira:version_updated", "jira:version_released", "jira:version_unreleased"];
    const r = await this.request<{ webhookRegistrationResult?: unknown[] }>("/webhook", { method: "POST", body: { url, webhooks: [{ events, jqlFilter }] }, once: true });
    const made = asArray(r.webhookRegistrationResult)[0] as { createdWebhookId?: unknown; errors?: unknown } | undefined;
    if (typeof made?.createdWebhookId === "number") return String(made.createdWebhookId);
    const why = asArray(made?.errors)[0];
    throw new JiraApiError(`Jira won't send changes as they happen${typeof why === "string" ? `: ${why.slice(0, 200)}` : "."}`, 400);
  }

  async dropHook(id: string): Promise<void> {
    await this.request("/webhook", { method: "DELETE", body: { webhookIds: [Number(id)] } });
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
