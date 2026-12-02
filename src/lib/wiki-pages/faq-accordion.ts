/**
 * Questions on a Page fold open (§184). A Page stays plain Markdown; only its read view changes:
 * an H2 or H3 heading that ends in "?" becomes an accordion row, and everything under it, down to
 * the next heading of the same or a higher level, is its answer. Headings that aren't questions,
 * and anything inside a code block, are left exactly as they were.
 *
 * Deliberately a reading of the text rather than a setting: an FAQ written by hand, from the
 * New FAQ template or through the MCP folds the same way, with nothing to switch on.
 */

export type PageChunk =
  | { kind: "text"; markdown: string }
  | { kind: "questions"; items: Array<{ question: string; answer: string }> };

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const FENCE = /^[ \t]{0,3}(```|~~~)/;

export function splitQuestions(markdown: string): PageChunk[] {
  const lines = markdown.split("\n");
  const chunks: PageChunk[] = [];
  let text: string[] = [];
  let current: { level: number; question: string; answer: string[] } | null = null;
  let fence: string | null = null;

  const flushText = () => {
    const md = text.join("\n").trim();
    if (md) chunks.push({ kind: "text", markdown: md });
    text = [];
  };
  const flushQuestion = () => {
    if (!current) return;
    const item = { question: current.question, answer: current.answer.join("\n").trim() };
    const last = chunks[chunks.length - 1];
    if (last?.kind === "questions") last.items.push(item);
    else chunks.push({ kind: "questions", items: [item] });
    current = null;
  };

  for (const line of lines) {
    const f = FENCE.exec(line);
    if (f) fence = fence === null ? f[1] : fence === f[1] ? null : fence;
    const h = fence === null && !f ? HEADING.exec(line) : null;
    if (h) {
      const level = h[1].length;
      if (current && level <= current.level) flushQuestion();
      if (!current && (level === 2 || level === 3) && h[2].endsWith("?")) {
        flushText();
        current = { level, question: h[2], answer: [] };
        continue;
      }
    }
    if (current) current.answer.push(line);
    else text.push(line);
  }
  flushQuestion();
  flushText();
  return chunks;
}

/** A question heading's text without its inline Markdown, for the accordion's summary line. */
export function plainQuestion(question: string): string {
  return question
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`|~~)(.+?)\1/g, "$2")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1");
}
