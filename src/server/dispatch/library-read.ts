/**
 * Reads an uploaded library file into plain text (§245).
 *
 *  - PDF: pdf-parse. A PDF with almost no text is a scan, so the AI reads the pages instead.
 *  - Word / Excel / PowerPoint: opened as the zips they are (fflate), text taken from their XML.
 *    (src/server/file-intake.ts searches a .docx's compressed bytes for <w:t>, which only ever
 *    finds anything by luck; this one unzips it.)
 *  - CSV / text: as they are.
 *  - Images: the AI transcribes any text and describes charts or diagrams.
 *
 * The AI is only called for scans and pictures, with the workspace's own key, on the cheap model,
 * and the cost is recorded like every other AI call. Whichever of Anthropic, OpenAI or Gemini the
 * business has will do (§489), picked the way Dispatch picks (Anthropic first). With no key those
 * files are kept and marked "needs a look", never silently dropped.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { strFromU8, unzipSync } from "fflate";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { prisma } from "@/lib/prisma";
import type { LibraryKind } from "@/lib/dispatch/library";
import { htmlToText, WEB_THIN_CHARS } from "@/lib/dispatch/web-page";
import { assistantModel, chooseAssistantProvider, ASSISTANT_MODELS, type ChosenProvider } from "@/server/assistant-model";
import { recordAiUsage } from "@/server/ai-usage";
import type { TokenUsage } from "@/server/ai-pricing";
import { aiBudgetStop } from "@/server/ai-budget-gate";
import { stripTags } from "@/lib/strip-tags";

export interface ReadResult {
  text: string;
  /** "ready", or "review" with why (partly read, nothing found, needs a key). */
  status: "ready" | "review";
  detail: string | null;
}

/** Below this many letters a PDF is treated as a scan. */
const SCAN_THRESHOLD = 200;
/** Claude reads PDFs up to 100 pages and 32 MB, the tightest of the three; ours are capped at 20 MB already. */
const MAX_SCAN_PAGES = 100;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

function unzip(buf: Buffer, filter: (name: string) => boolean): Record<string, string> {
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => filter(f.name) });
  const out: Record<string, string> = {};
  for (const [name, bytes] of Object.entries(files)) out[name] = strFromU8(bytes);
  return out;
}

/** Word: one line per paragraph; tabs and line breaks kept; tables read row by row. */
export function wordText(buf: Buffer): string {
  const files = unzip(buf, (n) => n === "word/document.xml" || /^word\/(header|footer|footnotes)\d*\.xml$/.test(n));
  const doc = files["word/document.xml"];
  if (!doc) throw new Error("That Word file has no document inside it.");
  const paras = doc.split(/<\/w:p>/).map((p) =>
    decodeXml(
      p
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<w:br[^>]*\/>/g, "\n")
        .replace(/<\/w:tc>/g, " | ")
        .match(/<w:t[^>]*>[^<]*<\/w:t>|\t|\n| \| /g)
        ?.map((m) => stripTags(m))
        .join("") ?? "",
    ).trim(),
  );
  return paras.filter(Boolean).join("\n\n");
}

function cellRef(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  return letters.split("").reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
}

/** Which cell styles show a date or time. Excel stores those as a plain number; only the style says. */
function excelDateStyles(styles: string): Set<number> {
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b([^>]*)>/g)) {
    const id = m[1].match(/\bnumFmtId="(\d+)"/)?.[1];
    const code = m[1].match(/\bformatCode="([^"]*)"/)?.[1];
    if (id && code !== undefined) custom.set(Number(id), decodeXml(code));
  }
  const isDate = (id: number) => {
    const code = custom.get(id);
    if (code === undefined) return (id >= 14 && id <= 22) || (id >= 45 && id <= 47);
    // Quoted words, escaped letters and [Red]/[$£-809] aren't part of the date.
    return /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""));
  };
  const xfs = styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0] ?? "";
  const out = new Set<number>();
  [...xfs.matchAll(/<xf\b([^>]*)>/g)].forEach((m, i) => {
    if (isDate(Number(m[1].match(/\bnumFmtId="(\d+)"/)?.[1] ?? 0))) out.add(i);
  });
  return out;
}

/** 46387 → "31/12/2026", with the time when there is one; below 1 is a time on its own. */
function excelDate(serial: number, from1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null;
  const at = new Date(Date.UTC(from1904 ? 1904 : 1899, from1904 ? 0 : 11, from1904 ? 1 : 30) + Math.round(serial * 86_400) * 1000).toISOString();
  const time = at.slice(11, 16);
  if (serial < 1) return time;
  const date = `${at.slice(8, 10)}/${at.slice(5, 7)}/${at.slice(0, 4)}`;
  return Number.isInteger(serial) ? date : `${date} ${time}`;
}

/** Excel: each sheet under its name, one row per line, cells separated by " | ". Formulas show their last value. */
export function excelText(buf: Buffer, maxRows = 20_000): string {
  const files = unzip(buf, (n) => n === "xl/workbook.xml" || n === "xl/styles.xml" || n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = (files["xl/sharedStrings.xml"] ?? "").split(/<\/si>/).map((si) =>
    decodeXml((si.match(/<t[^>]*>[^<]*<\/t>/g) ?? []).map((t) => stripTags(t)).join("")),
  );
  const dateStyles = excelDateStyles(files["xl/styles.xml"] ?? "");
  const from1904 = /<workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(files["xl/workbook.xml"] ?? "");
  const names = [...(files["xl/workbook.xml"] ?? "").matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodeXml(m[1]));
  const sheets = Object.keys(files)
    .filter((n) => n.startsWith("xl/worksheets/"))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
  const out: string[] = [];
  let rows = 0;
  sheets.forEach((name, i) => {
    const lines: string[] = [];
    for (const row of files[name].split(/<\/row>/)) {
      if (rows >= maxRows) break;
      const cells: string[] = [];
      for (const c of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const body = c[2] ?? "";
        const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        const v = body.match(/<v>([^<]*)<\/v>/)?.[1];
        let value = "";
        if (type === "s" && v !== undefined) value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = decodeXml((body.match(/<t[^>]*>[^<]*<\/t>/g) ?? []).map((t) => stripTags(t)).join(""));
        else if (v !== undefined && (!type || type === "n") && dateStyles.has(Number(attrs.match(/\bs="(\d+)"/)?.[1] ?? -1)))
          value = excelDate(Number(v), from1904) ?? decodeXml(v);
        else if (v !== undefined) value = decodeXml(v);
        if (ref) {
          const col = cellRef(ref);
          while (cells.length < col) cells.push("");
        }
        cells.push(value.replace(/\s+/g, " ").trim());
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) {
        lines.push(cells.join(" | "));
        rows++;
      }
    }
    if (lines.length) out.push(`## ${names[i] ?? `Sheet ${i + 1}`}\n${lines.join("\n")}`);
  });
  if (rows >= maxRows) out.push(`(Only the first ${maxRows.toLocaleString("en-GB")} rows were read.)`);
  return out.join("\n\n");
}

/** PowerPoint: each slide's text in order, under "Slide N". */
export function slidesText(buf: Buffer): string {
  const files = unzip(buf, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n) || /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
  const num = (n: string) => Number(n.match(/(\d+)\.xml$/)?.[1]);
  const slides = Object.keys(files).filter((n) => n.startsWith("ppt/slides/")).sort((a, b) => num(a) - num(b));
  return slides
    .map((name) => {
      const paras = files[name]
        .split(/<\/a:p>/)
        .map((p) => decodeXml((p.match(/<a:t>[^<]*<\/a:t>/g) ?? []).map((t) => stripTags(t)).join("")).trim())
        .filter(Boolean);
      const notes = files[`ppt/notesSlides/notesSlide${num(name)}.xml`];
      const noteText = notes
        ? (notes.match(/<a:t>[^<]*<\/a:t>/g) ?? []).map((t) => decodeXml(stripTags(t))).join(" ").replace(/^\s*\d+\s*$/, "").trim()
        : "";
      return [`## Slide ${num(name)}`, ...paras, noteText ? `Notes: ${noteText}` : ""].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

/** The provider and key to read with: the assistants' choice (§397), Anthropic first. */
async function readerFor(workspaceId: string): Promise<ChosenProvider | null> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { anthropicApiKey: true, openaiApiKey: true, geminiApiKey: true, aiProvider: true, platformAiKeysAllowed: true },
  });
  return chooseAssistantProvider(ws);
}

const TRANSCRIBE =
  "Transcribe all the text in this file exactly, in reading order, as plain text. Keep headings, lists and table rows " +
  "(cells separated by ' | '). Where there's a chart, diagram or photo, add one short line in square brackets saying " +
  "what it shows. Don't add commentary or a summary.";
const ROLE = "You read files for a business's document library.";
const MAX_OUT = 16_000;
/** One try at one file: a stuck call must not leave it "reading" for half an hour. */
const READ_TIMEOUT_MS = 180_000;
/** Gemini's flash model thinks first, inside the output cap, so it gets room for that on top. */
const GEMINI_THINKING_ROOM = 4_000;

/** A scan (PDF) or a picture, base64. */
export interface FileToRead {
  mime: "application/pdf" | "image/jpeg";
  data: string;
}

interface ReadOut {
  text: string;
  partial: boolean;
  refused: boolean;
  usage: TokenUsage;
  model: string;
}

/** Anthropic and OpenAI, through the assistants' shared model (§397): Anthropic's block shape in. */
async function readWithAssistantModel(chosen: ChosenProvider, model: string, file: FileToRead): Promise<ReadOut> {
  const block: Anthropic.Beta.BetaContentBlockParam =
    file.mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data } }
      : { type: "image", source: { type: "base64", media_type: "image/jpeg", data: file.data } };
  const res = await assistantModel(chosen).step({
    model,
    system: [{ type: "text", text: ROLE }],
    tools: [],
    messages: [{ role: "user", content: [block, { type: "text", text: TRANSCRIBE }] }],
    maxTokens: MAX_OUT,
    thinking: false,
    effort: "low",
    timeoutMs: READ_TIMEOUT_MS,
  });
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("\n").trim();
  return { text, partial: res.stop === "max_tokens", refused: res.stop === "refusal", usage: res.usage, model: res.model };
}

interface GeminiReply {
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
  error?: { message?: string };
}

/**
 * Gemini, through its own API: it takes a PDF or a picture inline, which its OpenAI-compatible
 * endpoint isn't documented to do for PDFs. Thinking is billed as output, so it's counted.
 */
export async function readWithGemini(apiKey: string, model: string, file: FileToRead): Promise<ReadOut> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    // The key goes in a header, never the URL, so it can't end up in a log line.
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: ROLE }] },
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: file.mime, data: file.data } }, { text: TRANSCRIBE }] }],
      generationConfig: { maxOutputTokens: MAX_OUT + GEMINI_THINKING_ROOM },
    }),
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as GeminiReply;
  if (!res.ok) throw new Error(`Gemini couldn't read it: ${body.error?.message ?? `error ${res.status}`}`);
  const c = body.candidates?.[0];
  const u = body.usageMetadata;
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  return {
    text,
    partial: c?.finishReason === "MAX_TOKENS",
    refused: !!body.promptFeedback?.blockReason || c?.finishReason === "SAFETY" || c?.finishReason === "PROHIBITED_CONTENT",
    usage: {
      inputTokens: u?.promptTokenCount ?? 0,
      outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
      cachedInputTokens: u?.cachedContentTokenCount ?? 0,
      cacheWriteTokens: 0,
    },
    model,
  };
}

/** Null when the business has no AI key at all; `stopped` when the AI budget's hard stop is on. */
async function transcribe(
  workspaceId: string,
  file: FileToRead,
): Promise<{ text: string; partial: boolean; refused?: boolean; stopped?: string } | null> {
  // §376: with the AI budget used up and its hard stop on, the file is left for review, saying why.
  const stopped = await aiBudgetStop(workspaceId);
  if (stopped) return { text: "", partial: false, stopped };
  const chosen = await readerFor(workspaceId);
  if (!chosen) return null;
  // The cheap model on each provider: transcribing needs eyes, not reasoning.
  const model = ASSISTANT_MODELS[chosen.provider].everyday;
  const t0 = Date.now();
  const out =
    chosen.provider === "GEMINI" ? await readWithGemini(chosen.apiKey, model, file) : await readWithAssistantModel(chosen, model, file);
  recordAiUsage({
    module: "DISPATCH",
    workspaceId,
    operation: "libraryRead",
    provider: chosen.provider,
    model: out.model,
    usage: out.usage,
    latencyMs: Date.now() - t0,
  });
  return { text: out.text, partial: out.partial, refused: out.refused };
}

const NEEDS_KEY = "It's a scan or a picture, so it needs an AI key in Settings → Integrations to be read: Anthropic, OpenAI or Gemini.";
const REFUSED = "The AI declined to read it. Check it's the right file, or add its text another way.";

/** Read a file into text. Throws only for a file that's broken; anything readable comes back. */
export async function readLibraryFile(workspaceId: string, kind: LibraryKind, mime: string, buf: Buffer): Promise<ReadResult> {
  const done = (text: string, partial?: string | null): ReadResult =>
    text.trim()
      ? { text, status: partial ? "review" : "ready", detail: partial ?? null }
      : { text: "", status: "review", detail: "No text was found in it." };

  switch (kind) {
    case "text":
    case "csv":
      return done(buf.toString("utf8"));
    case "word":
      return done(wordText(buf));
    case "excel":
      return done(excelText(buf));
    case "slides":
      return done(slidesText(buf));
    case "pdf": {
      let text = "";
      let pages = 0;
      try {
        const parsed = await pdfParse(buf);
        text = parsed.text ?? "";
        pages = parsed.numpages ?? 0;
      } catch {
        throw new Error("That PDF is damaged or password-protected, so it couldn't be opened.");
      }
      if (text.replace(/\s/g, "").length >= SCAN_THRESHOLD) return done(text);
      if (pages > MAX_SCAN_PAGES) return { text, status: "review", detail: `It looks scanned and has ${pages} pages; scans over ${MAX_SCAN_PAGES} pages can't be read yet.` };
      const read = await transcribe(workspaceId, { mime: "application/pdf", data: buf.toString("base64") });
      if (!read) return { text, status: "review", detail: NEEDS_KEY };
      if (read.stopped) return { text, status: "review", detail: read.stopped };
      if (read.refused) return { text, status: "review", detail: REFUSED };
      return done(read.text, read.partial ? "It's long, so only the first part was read." : null);
    }
    case "image": {
      // Every provider takes this size; anything over ~1600px only costs more. Re-encode to JPEG.
      const sharp = (await import("sharp")).default;
      const jpeg = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      const read = await transcribe(workspaceId, { mime: "image/jpeg", data: jpeg.toString("base64") });
      if (!read) return { text: "", status: "review", detail: NEEDS_KEY };
      if (read.stopped) return { text: "", status: "review", detail: read.stopped };
      if (read.refused) return { text: "", status: "review", detail: REFUSED };
      return done(read.text, read.partial ? "Only part of it was read." : null);
    }
    case "web": {
      // A page added as a link (§303). Almost no text means it draws itself with JavaScript.
      const text = htmlToText(buf.toString("utf8"));
      if (text.replace(/\s/g, "").length < WEB_THIN_CHARS) {
        return {
          text,
          status: "review",
          detail: "The page has almost no text until JavaScript runs, and Dispatch reads it without. Link a plain or printable version if the site has one.",
        };
      }
      return done(text);
    }
    default:
      void mime;
      throw new Error("Dispatch can't read that kind of file.");
  }
}
