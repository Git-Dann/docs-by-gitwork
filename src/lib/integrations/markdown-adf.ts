/**
 * Markdown → Atlassian Document Format, for sending a card's description to Jira (CLAUDE.md §447).
 * The other half of `adfToText` (jira-map.ts): what that writes, this reads back. Pure.
 */

import MarkdownIt from "markdown-it";

type Token = ReturnType<MarkdownIt["parse"]>[number];
export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const md = new MarkdownIt("commonmark", { html: false }).disable("image");
const SAFE_LINK = /^(https?:|mailto:)/i;

function inline(tokens: readonly Token[]): AdfNode[] {
  const out: AdfNode[] = [];
  const marks: NonNullable<AdfNode["marks"]> = [];
  const drop = (type: string) => {
    const at = marks.map((m) => m.type).lastIndexOf(type);
    if (at >= 0) marks.splice(at, 1);
  };
  const push = (text: string, code = false) => {
    if (!text) return;
    // Jira refuses code together with anything but a link, and the same mark twice.
    const on = [...new Map(marks.map((m) => [m.type, m])).values()].filter((m) => !code || m.type === "link");
    if (code) on.push({ type: "code" });
    out.push({ type: "text", text, ...(on.length ? { marks: on } : {}) });
  };
  for (const t of tokens) {
    if (t.type === "text") push(t.content);
    else if (t.type === "code_inline") push(t.content, true);
    // adfToText writes a line break as a plain newline, so a plain newline is a line break.
    else if (t.type === "softbreak" || t.type === "hardbreak") out.push({ type: "hardBreak" });
    else if (t.type === "strong_open") marks.push({ type: "strong" });
    else if (t.type === "em_open") marks.push({ type: "em" });
    else if (t.type === "strong_close") drop("strong");
    else if (t.type === "em_close") drop("em");
    else if (t.type === "link_open") {
      const href = t.attrGet("href") ?? "";
      if (SAFE_LINK.test(href)) marks.push({ type: "link", attrs: { href } });
      else marks.push({ type: "none" });
    } else if (t.type === "link_close") {
      const at = marks.findLastIndex((m) => m.type === "link" || m.type === "none");
      if (at >= 0) marks.splice(at, 1);
    } else push(t.content);
  }
  return out.map((n) => {
    const on = n.marks?.filter((m) => m.type !== "none");
    if (!n.marks) return n;
    return on?.length ? { ...n, marks: on } : { type: n.type, text: n.text };
  });
}

/** Inside a list item or a quote Jira allows only these, so anything else is made to fit. */
function fit(nodes: AdfNode[], inItem: boolean): AdfNode[] {
  const allowed = new Set(["paragraph", "bulletList", "orderedList", "codeBlock"]);
  const out = nodes.flatMap((n): AdfNode[] => {
    if (allowed.has(n.type)) return [n];
    if (n.type === "blockquote") return fit(n.content ?? [], inItem);
    if (n.type === "heading") return [{ type: "paragraph", content: n.content }];
    return [{ type: "paragraph", content: [{ type: "text", text: "---" }] }];
  });
  return !out.length || (inItem && out[0].type !== "paragraph") ? [{ type: "paragraph", content: [] }, ...out] : out;
}

export function markdownToAdf(text: string): { type: "doc"; version: 1; content: AdfNode[] } {
  const stack: AdfNode[][] = [[]];
  const top = () => stack[stack.length - 1];
  const open: { type: string; attrs?: Record<string, unknown> }[] = [];
  for (const t of md.parse(text, {})) {
    if (t.nesting === 1) {
      const level = Number(t.tag.slice(1));
      const type = { heading_open: "heading", bullet_list_open: "bulletList", ordered_list_open: "orderedList", list_item_open: "listItem", blockquote_open: "blockquote" }[t.type] ?? "paragraph";
      open.push({ type, ...(type === "heading" ? { attrs: { level } } : {}) });
      stack.push([]);
    } else if (t.nesting === -1) {
      const node = open.pop();
      const content = stack.pop() ?? [];
      if (!node) continue;
      const fitted = node.type === "listItem" || node.type === "blockquote" ? fit(content, node.type === "listItem") : content;
      top().push({ ...node, content: fitted });
    } else if (t.type === "inline") top().push(...inline(t.children ?? []));
    else if (t.type === "fence" || t.type === "code_block") {
      const code = t.content.replace(/\n$/, "");
      top().push({ type: "codeBlock", ...(code ? { content: [{ type: "text", text: code }] } : {}) });
    } else if (t.type === "hr") top().push({ type: "rule" });
  }
  return { type: "doc", version: 1, content: stack[0] };
}

const KEPT_NODES: Record<string, true> = { doc: true, paragraph: true, heading: true, bulletList: true, orderedList: true, listItem: true, codeBlock: true, blockquote: true, rule: true, text: true, hardBreak: true, inlineCard: true, emoji: true };
const KEPT_MARKS: Record<string, true> = { strong: true, em: true, code: true, link: true };
const NAMES: Record<string, string> = {
  table: "a table",
  mediaSingle: "a picture or file",
  mediaGroup: "a picture or file",
  media: "a picture or file",
  mention: "a mention of someone",
  panel: "a panel",
  expand: "a fold-out section",
  taskList: "a checklist",
  textColor: "coloured text",
  underline: "underlined text",
  strike: "struck-through text",
};

/**
 * The first thing in a Jira description that Foundry's text can't hold, in words; null when there
 * is none. Sending our version over it would delete that from the client's own issue.
 */
export function wouldLose(doc: unknown, depth = 0): string | null {
  if (doc === null || doc === undefined || typeof doc === "string") return null;
  if (typeof doc !== "object" || depth > 40) return "formatting Foundry doesn't have";
  const { type, marks, content } = doc as { type?: unknown; marks?: unknown; content?: unknown };
  const name = (t: unknown) => (typeof t === "string" && Object.hasOwn(NAMES, t) ? NAMES[t] : "formatting Foundry doesn't have");
  if (typeof type !== "string" || !Object.hasOwn(KEPT_NODES, type)) return name(type);
  for (const m of Array.isArray(marks) ? marks : []) {
    const mt = (m as { type?: unknown } | null)?.type;
    if (typeof mt !== "string" || !Object.hasOwn(KEPT_MARKS, mt)) return name(mt);
  }
  for (const c of Array.isArray(content) ? content : []) {
    const lost = wouldLose(c, depth + 1);
    if (lost) return lost;
  }
  return null;
}
