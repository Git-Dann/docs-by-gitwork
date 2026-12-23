/**
 * Jira → Foundry field mapping (docs/jira-sync-plan.md §2, CLAUDE.md §193). Pure.
 *
 * Everything here reads a client's Jira, so every value is hostile input: looked up as own
 * properties only, strings capped, and a shape we don't recognise falls back to a default rather
 * than throwing (one odd issue must never stop a whole project syncing).
 */

import type { FieldMap } from "@/lib/integrations/three-way";

export type FoundryTaskStatus = "BACKLOG" | "TODO" | "DOING" | "IN_REVIEW" | "UI_DONE" | "DONE";
export type FoundryTaskPriority = "LOW" | "MEDIUM" | "HIGH";

export const JIRA_TITLE_MAX = 500;
export const JIRA_DESCRIPTION_MAX = 50_000;

/** The fields we ask Jira for. Anything else is never fetched. */
export const JIRA_ISSUE_FIELDS = [
  "summary",
  "description",
  "status",
  "priority",
  "duedate",
  "parent",
  "issuetype",
  "assignee",
  "updated",
  "created",
  "resolutiondate",
  "project",
  "fixVersions",
] as const;

export interface JiraIssue {
  id: string;
  key: string;
  fields: Record<string, unknown>;
}

/** Per-client overrides, edited by a Gitwork admin. Keys are Jira status / priority names. */
export interface JiraMappingConfig {
  statuses?: Record<string, FoundryTaskStatus>;
  priorities?: Record<string, FoundryTaskPriority>;
}

const TASK_STATUSES: readonly FoundryTaskStatus[] = ["BACKLOG", "TODO", "DOING", "IN_REVIEW", "UI_DONE", "DONE"];
const TASK_PRIORITIES: readonly FoundryTaskPriority[] = ["LOW", "MEDIUM", "HIGH"];

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function own(o: Record<string, unknown> | null | undefined, key: string): unknown {
  return o && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;
}

function str(v: unknown, max = 1000): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

/** Parse the per-client config stored on the connection. Unknown values are dropped. */
export function parseJiraConfig(raw: unknown): JiraMappingConfig {
  const o = obj(raw);
  const out: JiraMappingConfig = {};
  const statuses = obj(own(o, "statuses"));
  if (statuses) {
    out.statuses = {};
    for (const [k, v] of Object.entries(statuses)) {
      if (typeof v === "string" && (TASK_STATUSES as readonly string[]).includes(v)) out.statuses[k.toLowerCase()] = v as FoundryTaskStatus;
    }
  }
  const priorities = obj(own(o, "priorities"));
  if (priorities) {
    out.priorities = {};
    for (const [k, v] of Object.entries(priorities)) {
      if (typeof v === "string" && (TASK_PRIORITIES as readonly string[]).includes(v)) out.priorities[k.toLowerCase()] = v as FoundryTaskPriority;
    }
  }
  return out;
}

/**
 * Jira status → Foundry status. A per-client override wins; otherwise the status's category
 * (every Jira workflow status belongs to one of three) plus a few names everyone uses.
 */
export function mapJiraStatus(status: unknown, config: JiraMappingConfig = {}): FoundryTaskStatus {
  const s = obj(status);
  const name = (str(own(s, "name"), 200) ?? "").toLowerCase();
  const override = name && config.statuses ? own(config.statuses as Record<string, unknown>, name) : undefined;
  if (typeof override === "string") return override as FoundryTaskStatus;

  const category = str(own(obj(own(s, "statusCategory")), "key"), 50);
  if (category === "done") return "DONE";
  if (category === "indeterminate") return /review|qa|testing|verify/.test(name) ? "IN_REVIEW" : "DOING";
  // "new" (To Do), or unknown.
  return name === "backlog" ? "BACKLOG" : "TODO";
}

export function mapJiraPriority(priority: unknown, config: JiraMappingConfig = {}): FoundryTaskPriority {
  const name = (str(own(obj(priority), "name"), 100) ?? "").toLowerCase();
  const override = name && config.priorities ? own(config.priorities as Record<string, unknown>, name) : undefined;
  if (typeof override === "string") return override as FoundryTaskPriority;
  if (name === "highest" || name === "high" || name === "critical" || name === "blocker") return "HIGH";
  if (name === "low" || name === "lowest" || name === "minor" || name === "trivial") return "LOW";
  return "MEDIUM";
}

/** A Jira date ("2026-12-02") as the same "YYYY-MM-DD", or null if it isn't one. */
export function jiraDate(v: unknown): string | null {
  const s = str(v, 40);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * Atlassian Document Format → markdown-ish text. Covers what people actually write (paragraphs,
 * headings, lists, code, links, mentions); anything else contributes its text. Depth- and
 * length-bounded, so a hostile document can't recurse or balloon.
 */
export function adfToText(doc: unknown, max = JIRA_DESCRIPTION_MAX): string {
  if (typeof doc === "string") return doc.slice(0, max);
  let out = "";
  const push = (s: string) => {
    if (out.length < max) out += s;
  };

  const inline = (node: unknown, depth: number): string => {
    const n = obj(node);
    if (!n || depth > 40) return "";
    const type = own(n, "type");
    if (type === "text") {
      let t = typeof own(n, "text") === "string" ? (own(n, "text") as string) : "";
      const marks = Array.isArray(own(n, "marks")) ? (own(n, "marks") as unknown[]) : [];
      for (const m of marks) {
        const mk = obj(m);
        const mt = own(mk, "type");
        if (mt === "strong") t = `**${t}**`;
        else if (mt === "em") t = `_${t}_`;
        else if (mt === "code") t = `\`${t}\``;
        else if (mt === "link") {
          const href = str(own(obj(own(mk, "attrs")), "href"), 2000);
          if (href && /^https?:\/\//i.test(href)) t = `[${t}](${href})`;
        }
      }
      return t;
    }
    if (type === "hardBreak") return "\n";
    if (type === "mention") return `@${str(own(obj(own(n, "attrs")), "text"), 200)?.replace(/^@/, "") ?? "someone"}`;
    if (type === "emoji") return str(own(obj(own(n, "attrs")), "text"), 20) ?? "";
    if (type === "inlineCard") return str(own(obj(own(n, "attrs")), "url"), 2000) ?? "";
    return children(n).map((c) => inline(c, depth + 1)).join("");
  };

  const children = (n: Record<string, unknown>): unknown[] => (Array.isArray(own(n, "content")) ? (own(n, "content") as unknown[]) : []);

  const block = (node: unknown, depth: number, listPrefix = ""): void => {
    const n = obj(node);
    if (!n || depth > 40 || out.length >= max) return;
    const type = own(n, "type");
    switch (type) {
      case "doc":
        for (const c of children(n)) block(c, depth + 1);
        return;
      case "paragraph":
        push(`${listPrefix}${children(n).map((c) => inline(c, depth + 1)).join("")}\n\n`);
        return;
      case "heading": {
        const level = Number(own(obj(own(n, "attrs")), "level"));
        push(`${"#".repeat(level >= 1 && level <= 6 ? level : 2)} ${children(n).map((c) => inline(c, depth + 1)).join("")}\n\n`);
        return;
      }
      case "bulletList":
      case "orderedList": {
        let i = 1;
        for (const item of children(n)) {
          const marker = type === "orderedList" ? `${i++}. ` : "- ";
          const itemNode = obj(item);
          const parts = itemNode ? children(itemNode) : [];
          let first = true;
          for (const p of parts) {
            const pn = obj(p);
            if (pn && own(pn, "type") === "paragraph") {
              push(`${listPrefix}${first ? marker : " ".repeat(marker.length)}${children(pn).map((c) => inline(c, depth + 2)).join("")}\n`);
              first = false;
            } else {
              // As deep as the marker is wide, which is what makes it a nested list when read back (§447).
              block(p, depth + 2, `${listPrefix}${" ".repeat(marker.length)}`);
            }
          }
        }
        if (!listPrefix) push("\n");
        return;
      }
      case "codeBlock":
        push(`\`\`\`\n${children(n).map((c) => inline(c, depth + 1)).join("")}\n\`\`\`\n\n`);
        return;
      case "blockquote":
        for (const c of children(n)) {
          const before = out.length;
          block(c, depth + 1);
          out = out.slice(0, before) + out.slice(before).replace(/^(?=.)/gm, "> ");
        }
        return;
      case "rule":
        push("---\n\n");
        return;
      default: {
        // Tables, panels, media and anything newer: keep the words, lose the layout.
        const text = children(n).map((c) => inline(c, depth + 1)).join(" ").trim();
        if (text) push(`${listPrefix}${text}\n\n`);
      }
    }
  };

  block(doc, 0);
  return out.replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

/** The synced fields of an issue, in the shape the three-way compare works on. */
export function jiraIssueFields(issue: JiraIssue, config: JiraMappingConfig = {}): FieldMap {
  const f = obj(issue.fields) ?? {};
  const description = own(f, "description");
  return {
    title: str(own(f, "summary"), JIRA_TITLE_MAX) ?? `${issue.key} (no summary)`,
    description: description == null ? null : adfToText(description) || null,
    status: mapJiraStatus(own(f, "status"), config),
    priority: mapJiraPriority(own(f, "priority"), config),
    dueDate: jiraDate(own(f, "duedate")),
  };
}

/** The Jira id of an issue's parent (an epic, or the issue a sub-task belongs to), if any. */
export function jiraParentId(issue: JiraIssue): string | null {
  return str(own(obj(own(obj(issue.fields) ?? {}, "parent")), "id"), 50);
}

/** Jira's own id for its versions, on an issue's `fixVersions`. Every one of them. */
export function jiraVersionIds(issue: JiraIssue): string[] {
  return versionsOf(issue).flatMap((v) => str(own(v, "id"), 50) ?? []);
}

function versionsOf(issue: JiraIssue): Record<string, unknown>[] {
  const list = own(obj(issue.fields), "fixVersions");
  return Array.isArray(list) ? (list as unknown[]).map(obj).filter((v): v is Record<string, unknown> => v !== null) : [];
}

/**
 * The version an issue ships in. Jira allows several and a card has one: the next still to go
 * out, or the last that did. Undefined when Jira didn't send the field (it can be hidden).
 */
export function jiraReleaseId(issue: JiraIssue): string | null | undefined {
  if (!Array.isArray(own(obj(issue.fields), "fixVersions"))) return undefined;
  const all = versionsOf(issue).map((v) => ({ id: str(own(v, "id"), 50), done: own(v, "released") === true || own(v, "archived") === true, date: jiraDate(own(v, "releaseDate")) }));
  const open = all.filter((v) => !v.done).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const out = all.filter((v) => v.done).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  return (open[0] ?? out[0])?.id ?? null;
}

/** An epic, whatever it's called: anything above the ordinary level of work. */
export function isJiraEpic(issue: JiraIssue): boolean {
  const level = own(obj(own(obj(issue.fields), "issuetype")), "hierarchyLevel");
  return typeof level === "number" && level >= 1;
}

/** Facts kept on the task for display; never synced back. */
export function jiraIssueMeta(issue: JiraIssue): Record<string, string | null> {
  const f = obj(issue.fields) ?? {};
  const type = obj(own(f, "issuetype"));
  const assignee = obj(own(f, "assignee"));
  const status = obj(own(f, "status"));
  return {
    key: str(issue.key, 50),
    issueType: str(own(type, "name"), 100),
    jiraStatus: str(own(status, "name"), 200),
    assignee: str(own(assignee, "displayName"), 200),
  };
}

/** A task's current values in the same shape as `jiraIssueFields`, for the compare. */
export function taskFields(task: {
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: Date | null;
}): FieldMap {
  return {
    title: task.title,
    description: task.description ?? null,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : null,
  };
}
