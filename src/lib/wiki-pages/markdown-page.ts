/**
 * Markdown ⇄ editor document for a wiki Page (CLAUDE.md §180), over TipTap.
 *
 * Markdown stays the stored format, so the client's wiki, the MCP, Dispatch and search read a Page
 * the same way they read every other wiki page, and `renderWikiMarkdown` (src/lib/wiki-markdown.tsx)
 * draws it. This is the wiki's sibling of src/lib/sections/markdown-doc.ts (Docs), and it follows
 * the same rule: ⚠️ the editor may express only what the renderer can draw.
 *
 * The wiki renderer is line-based and draws: `#`/`##`/`###` headings, paragraphs (one per line),
 * `- ` and `1. ` lists (nested), `> ` quotes (one line each), ``` fences, `---` rules, pipe
 * tables, and the inline marks bold, italic, `code` and links. So the schema below is narrowed to
 * exactly that:
 *   - headings 1–3 only;
 *   - a list item holds one paragraph and, optionally, nested lists (a second paragraph inside an
 *     item would print as a stray line);
 *   - a quote holds paragraphs, each written as its own `> ` line;
 *   - a table cell holds one paragraph (a pipe table cell is a single line);
 *   - no strikethrough, underline or images: the renderer has none of them.
 */

import { getSchema } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import Blockquote from "@tiptap/extension-blockquote";
import MarkdownIt from "markdown-it";
import type StateCore from "markdown-it/lib/rules_core/state_core.mjs";
import { MarkdownParser, MarkdownSerializer, type MarkdownSerializerState } from "prosemirror-markdown";

export const pageExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    strike: false,
    underline: false,
    // Replaced below with narrowed content models.
    blockquote: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"] },
  }),
  BulletList,
  OrderedList,
  ListItem.extend({ content: "paragraph (bulletList | orderedList)*" }),
  Blockquote.extend({ content: "paragraph+" }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader.extend({ content: "paragraph" }),
  TableCell.extend({ content: "paragraph" }),
];

export const pageSchema = getSchema(pageExtensions);

/**
 * markdown-it puts a cell's text straight inside `th`/`td`, but a cell here holds a paragraph.
 * Wrap each cell's inline token in paragraph tokens so the parser builds a valid cell.
 */
function cellParagraphs(state: StateCore): void {
  const out: typeof state.tokens = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const tok = state.tokens[i];
    out.push(tok);
    if (tok.type === "th_open" || tok.type === "td_open") {
      const next = state.tokens[i + 1];
      const open = new state.Token("paragraph_open", "p", 1);
      const close = new state.Token("paragraph_close", "p", -1);
      if (next?.type === "inline") {
        out.push(open, next, close);
        i++;
      } else {
        out.push(open, close);
      }
    }
  }
  state.tokens = out;
}

const markdownIt = MarkdownIt("commonmark", { html: false, linkify: false, typographer: false })
  .enable("table")
  .disable(["html_block", "html_inline", "image", "lheading"]);
markdownIt.core.ruler.push("wiki_page_cell_paragraphs", cellParagraphs);

const parser = new MarkdownParser(pageSchema, markdownIt, {
  paragraph: { block: "paragraph" },
  heading: { block: "heading", getAttrs: (tok) => ({ level: Math.min(3, Number(tok.tag.slice(1)) || 1) }) },
  blockquote: { block: "blockquote" },
  bullet_list: { block: "bulletList" },
  ordered_list: { block: "orderedList", getAttrs: (tok) => ({ start: Number(tok.attrGet("start") ?? 1) }) },
  list_item: { block: "listItem" },
  code_block: { block: "codeBlock", noCloseToken: true },
  fence: { block: "codeBlock", getAttrs: (tok) => ({ language: tok.info.trim() || null }), noCloseToken: true },
  hr: { node: "horizontalRule" },
  table: { block: "table" },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: "tableRow" },
  th: { block: "tableHeader" },
  td: { block: "tableCell" },
  hardbreak: { node: "hardBreak" },
  // The renderer draws every line as its own paragraph, so a single newline is a break here too.
  softbreak: { node: "hardBreak" },
  em: { mark: "italic" },
  strong: { mark: "bold" },
  code_inline: { mark: "code", noCloseToken: true },
  link: { mark: "link", getAttrs: (tok) => ({ href: tok.attrGet("href"), title: tok.attrGet("title") || null }) },
});

/** A cell's inline Markdown on one line, with its pipes escaped (the renderer splits on bare ones). */
function cellText(state: MarkdownSerializerState, cell: ProseMirrorNode): string {
  const inner = new MarkdownSerializer(serializer.nodes, serializer.marks);
  const text = inner.serialize(cell, { tightLists: true }).trim();
  return text.replace(/\n+/g, " ").replace(/(?<!\\)\|/g, "\\|") || " ";
}

const serializer: MarkdownSerializer = new MarkdownSerializer(
  {
    paragraph(state, node) {
      state.renderInline(node);
      state.closeBlock(node);
    },
    heading(state, node) {
      state.write(`${"#".repeat(Math.min(3, Number(node.attrs.level) || 1))} `);
      state.renderInline(node, false);
      state.closeBlock(node);
    },
    // Each paragraph its own `> ` line: the renderer has no lazy continuation, and a bare `>`
    // separator line would print as a stray `>`.
    blockquote(state, node) {
      node.forEach((child, _offset, i) => {
        if (i > 0) state.write("\n");
        state.write("> ");
        state.renderInline(child);
        state.ensureNewLine();
      });
      state.closeBlock(node);
    },
    bulletList(state, node) {
      state.renderList(node, "  ", () => "- ");
    },
    orderedList(state, node) {
      const start = (node.attrs.start as number | undefined) ?? 1;
      const width = String(start + node.childCount - 1).length;
      state.renderList(node, " ".repeat(width + 2), (i) => `${String(start + i).padStart(width)}. `);
    },
    listItem(state, node) {
      state.renderContent(node);
    },
    codeBlock(state, node) {
      const lang = (node.attrs.language as string | null) ?? "";
      state.write(`\`\`\`${lang}\n`);
      state.text(node.textContent, false);
      state.ensureNewLine();
      state.write("```");
      state.closeBlock(node);
    },
    horizontalRule(state, node) {
      state.write("---");
      state.closeBlock(node);
    },
    table(state, node) {
      node.forEach((row, _o, r) => {
        const cells: string[] = [];
        row.forEach((cell) => cells.push(cellText(state, cell)));
        // A body row left blank (the editor inserts tables with a spare one) isn't saved.
        if (r > 0 && cells.every((c) => c.trim() === "")) return;
        state.write(`| ${cells.join(" | ")} |`);
        state.ensureNewLine();
        // A pipe table needs a header row: the first row is it, whatever it was in the editor.
        if (r === 0) {
          state.write(`|${cells.map(() => "---").join("|")}|`);
          state.ensureNewLine();
        }
      });
      state.closeBlock(node);
    },
    tableRow() {},
    tableHeader() {},
    tableCell() {},
    hardBreak(state) {
      state.write("\n");
    },
    text(state, node) {
      state.text(node.text ?? "");
    },
  },
  {
    bold: { open: "**", close: "**", mixable: true, expelEnclosingWhitespace: true },
    italic: { open: "*", close: "*", mixable: true, expelEnclosingWhitespace: true },
    code: { open: "`", close: "`", escape: false },
    link: { open: "[", close: (_s, mark) => `](${mark.attrs.href as string})` },
  },
);

/** Markdown → a document the Page editor can hold. */
export function markdownToPage(markdown: string): ProseMirrorNode {
  return parser.parse(markdown ?? "");
}

/** The editor's document → the Markdown that's stored. */
export function pageToMarkdown(doc: ProseMirrorNode): string {
  return serializer.serialize(doc, { tightLists: true }).trim();
}

export function roundTripPage(markdown: string): string {
  return pageToMarkdown(markdownToPage(markdown));
}
