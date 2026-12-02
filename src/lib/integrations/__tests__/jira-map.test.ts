import { describe, expect, it } from "vitest";
import {
  JIRA_TITLE_MAX,
  adfToText,
  jiraDate,
  jiraIssueFields,
  jiraParentId,
  mapJiraPriority,
  mapJiraStatus,
  parseJiraConfig,
  taskFields,
} from "../jira-map";

const status = (name: string, key: string) => ({ name, statusCategory: { key } });

describe("mapJiraStatus", () => {
  it("maps by status category, with the names everyone uses", () => {
    expect(mapJiraStatus(status("To Do", "new"))).toBe("TODO");
    expect(mapJiraStatus(status("Backlog", "new"))).toBe("BACKLOG");
    expect(mapJiraStatus(status("In Progress", "indeterminate"))).toBe("DOING");
    expect(mapJiraStatus(status("Code Review", "indeterminate"))).toBe("IN_REVIEW");
    expect(mapJiraStatus(status("In QA", "indeterminate"))).toBe("IN_REVIEW");
    expect(mapJiraStatus(status("Done", "done"))).toBe("DONE");
    expect(mapJiraStatus(status("Won't Do", "done"))).toBe("DONE");
  });

  it("uses a per-client override first, matched without case", () => {
    const config = parseJiraConfig({ statuses: { "Ready for Dev": "TODO", Designing: "UI_DONE" } });
    expect(mapJiraStatus(status("Designing", "indeterminate"), config)).toBe("UI_DONE");
    expect(mapJiraStatus(status("ready for dev", "indeterminate"), config)).toBe("TODO");
  });

  it("falls back safely on junk", () => {
    expect(mapJiraStatus(null)).toBe("TODO");
    expect(mapJiraStatus("Done")).toBe("TODO");
    expect(mapJiraStatus({ name: "constructor", statusCategory: { key: "new" } }, parseJiraConfig({ statuses: {} }))).toBe("TODO");
  });
});

describe("parseJiraConfig", () => {
  it("drops values that aren't Foundry statuses or priorities", () => {
    expect(parseJiraConfig({ statuses: { A: "DONE", B: "nope" }, priorities: { P1: "HIGH", P2: 3 } })).toEqual({
      statuses: { a: "DONE" },
      priorities: { p1: "HIGH" },
    });
    expect(parseJiraConfig("junk")).toEqual({});
  });
});

describe("mapJiraPriority", () => {
  it("maps Jira's default scheme and a few common others", () => {
    expect(mapJiraPriority({ name: "Highest" })).toBe("HIGH");
    expect(mapJiraPriority({ name: "Blocker" })).toBe("HIGH");
    expect(mapJiraPriority({ name: "Medium" })).toBe("MEDIUM");
    expect(mapJiraPriority({ name: "Lowest" })).toBe("LOW");
    expect(mapJiraPriority(undefined)).toBe("MEDIUM");
    expect(mapJiraPriority({ name: "P0" }, parseJiraConfig({ priorities: { P0: "HIGH" } }))).toBe("HIGH");
  });
});

describe("jiraDate", () => {
  it("accepts only YYYY-MM-DD", () => {
    expect(jiraDate("2026-12-02")).toBe("2026-12-02");
    expect(jiraDate("2026-12-02T10:00:00.000+0000")).toBeNull();
    expect(jiraDate(20261202)).toBeNull();
  });
});

describe("adfToText", () => {
  it("renders the common blocks and marks as markdown", () => {
    const doc = {
      type: "doc",
      version: 1,
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Goal" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Make it " },
            { type: "text", text: "fast", marks: [{ type: "strong" }] },
            { type: "text", text: ", see " },
            { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
            { type: "hardBreak" },
            { type: "mention", attrs: { text: "@Sam" } },
          ],
        },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] },
        { type: "codeBlock", content: [{ type: "text", text: "npm test" }] },
      ],
    };
    expect(adfToText(doc)).toBe("## Goal\n\nMake it **fast**, see [docs](https://example.com)\n@Sam\n\n- one\n\n```\nnpm test\n```");
  });

  it("drops a non-http link target and keeps the words", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] };
    expect(adfToText(doc)).toBe("x");
  });

  it("is bounded on deep or huge input", () => {
    let node: Record<string, unknown> = { type: "text", text: "deep" };
    for (let i = 0; i < 500; i++) node = { type: "paragraph", content: [node] };
    expect(() => adfToText({ type: "doc", content: [node] })).not.toThrow();
    const big = { type: "doc", content: Array.from({ length: 2000 }, () => ({ type: "paragraph", content: [{ type: "text", text: "x".repeat(100) }] })) };
    expect(adfToText(big, 1000).length).toBeLessThanOrEqual(1000);
  });
});

describe("jiraIssueFields", () => {
  it("builds the synced fields, capping the title", () => {
    const fields = jiraIssueFields({
      id: "10001",
      key: "ABC-1",
      fields: {
        summary: "x".repeat(JIRA_TITLE_MAX + 50),
        description: null,
        status: status("In Progress", "indeterminate"),
        priority: { name: "High" },
        duedate: "2026-12-24",
      },
    });
    expect(fields).toEqual({ title: "x".repeat(JIRA_TITLE_MAX), description: null, status: "DOING", priority: "HIGH", dueDate: "2026-12-24" });
  });

  it("names an issue with no summary by its key", () => {
    expect(jiraIssueFields({ id: "1", key: "ABC-9", fields: {} }).title).toBe("ABC-9 (no summary)");
  });

  it("lines up with a task's own values, so an unchanged issue compares equal", () => {
    const issue = { id: "1", key: "A-1", fields: { summary: "T", status: status("Done", "done"), priority: { name: "Low" }, duedate: "2026-01-05" } };
    const task = taskFields({ title: "T", description: null, status: "DONE", priority: "LOW", dueDate: new Date("2026-01-05T00:00:00.000Z") });
    expect(jiraIssueFields(issue)).toEqual(task);
  });
});

describe("jiraParentId", () => {
  it("reads the parent's id when there is one", () => {
    expect(jiraParentId({ id: "2", key: "A-2", fields: { parent: { id: "1", key: "A-1" } } })).toBe("1");
    expect(jiraParentId({ id: "2", key: "A-2", fields: {} })).toBeNull();
  });
});
