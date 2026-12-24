/**
 * Two ways a repository can carry something a person reviewing it would not see. PURE.
 *
 * - Characters with no shape: controls that reorder text on screen ("Trojan Source"), tag
 *   characters, and long runs of variation selectors, the last two used to hide whole programs
 *   and instructions for AI tools in what looks like a blank line.
 * - The files AI coding tools obey, which now run commands and connect to servers by themselves.
 *
 * Emoji are made of the same characters (a joiner, one selector, the tags in the Scottish flag),
 * and Arabic and Hebrew need the direction controls, so both are allowed for.
 */
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";
import { findSecrets } from "./secret-formats";

const HIDDEN = { category: CATEGORIES.SECURITY, checkKey: "code_hidden_characters", label: "The code has no hidden characters" } as const;
const AGENT = { category: CATEGORIES.AI_SAFETY, checkKey: "agent_config_safe", label: "AI coding tool settings are safe to share" } as const;

export const AGENT_FILE = /(?:^|\/)(?:CLAUDE|CLAUDE\.local|AGENTS?|GEMINI|SKILL)\.md$|(?:^|\/)\.(?:cursorrules|windsurfrules|clinerules)$|(?:^|\/)\.(?:cursor|claude|codex|windsurf|gemini|clinerules|agents)\/.{1,200}\.(?:md|mdc|json|jsonc|toml|ya?ml|sh|js|mjs|py)$|(?:^|\/)\.github\/(?:copilot-instructions\.md|instructions\/.{1,200}\.md)$|(?:^|\/)\.mcp\.json$|(?:^|\/)\.vscode\/(?:mcp|tasks)\.json$/i;
const LOCALE = /(?:^|\/)(?:locales?|i18n|l10n|lang|langs|languages|translations?|messages|intl)\/|(?:^|[/._-])(?:ar|he|fa|ur|yi|ps|ckb)(?:[-_][A-Za-z]{2})?\.\w+$/i;
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/;
/** The flags of England, Scotland and Wales are a black flag spelled out in tag characters. */
const TAG_FLAG = /\u{1F3F4}[\u{E0020}-\u{E007E}]{1,10}\u{E007F}/gu;
const TAGS = /[\u{E0001}-\u{E007F}]/u;
/** One selector follows an emoji. Eight in a row is data. */
const SELECTORS = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{8,}/u;
/** Bits written as two invisible characters. A joiner between emoji never comes in a row. */
const INVISIBLE = /[\u200B\u200C\u200D\u2060\u2061-\u2064\uFEFF]{12,}/;
const ANY = /[\u200B-\u200D\u202A-\u202E\u2060-\u2069\uFE00-\uFE0F\uFEFF]|\uDB40/;

export interface Hidden { file: string; line: number; kind: "text" | "order" }

export function findHidden(files: ReadonlyMap<string, string>): Hidden[] {
  const out: Hidden[] = [];
  for (const [file, text] of files) {
    if (out.length >= 200) break;
    if (!ANY.test(text)) continue;
    const spoken = LOCALE.test(file) || RTL_LETTER.test(text);
    text.split("\n").forEach((raw, i) => {
      if (!ANY.test(raw)) return;
      // A pattern or a one-character string that strips these characters has to name them.
      const line = raw.replace(TAG_FLAG, "").replace(/\[[^\]\n]{0,400}\]|(["'`])[^"'`\n]{1,2}\1/g, "");
      if (TAGS.test(line) || SELECTORS.test(line) || INVISIBLE.test(line)) out.push({ file, line: i + 1, kind: "text" });
      else if (!spoken && BIDI.test(line)) out.push({ file, line: i + 1, kind: "order" });
    });
  }
  return out;
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const where = (all: { file: string; line: number }[]) => all.slice(0, 6).map((h) => `${h.file}:${h.line}`).join(" · ") + (all.length > 6 ? ` · and ${all.length - 6} more` : "");

export function hiddenCharactersCheck(files: ReadonlyMap<string, string>, whole: boolean): PulseScanCheckInput | null {
  if (files.size === 0) return null;
  const found = findHidden(files);
  const text = found.filter((h) => h.kind === "text");
  const agent = text.filter((h) => AGENT_FILE.test(h.file));
  if (text.length > 0) return { ...HIDDEN, status: "FAIL", confidence: "HIGH", evidence: where(text),
    detail: `${n(text.length, "line")} ${text.length === 1 ? "carries" : "carry"} text made of characters that do not show on screen.${agent.length > 0 ? " Some of it is in a file that AI coding tools take instructions from, so they may be told something you cannot see." : " This is how recent attacks hid programs inside packages and pull requests that looked empty."}` };
  if (found.length > 0) return { ...HIDDEN, status: "WARN", confidence: "HIGH", evidence: where(found),
    detail: `${n(found.length, "line")} ${found.length === 1 ? "uses" : "use"} characters that change the order text is shown in, so the code a person reads may not be the code that runs. These files have no right-to-left language that would need them.` };
  return whole ? { ...HIDDEN, status: "PASS", confidence: "HIGH", detail: `No hidden text or reordered lines in the ${files.size.toLocaleString("en-GB")} source and AI instruction files read.` }
    : { ...HIDDEN, status: "INCONCLUSIVE", confidence: "LOW", detail: `None in the ${files.size.toLocaleString("en-GB")} files read, but the repository is too large to read all of it.` };
}

/** `curl … | sh`, in any of its spellings: whatever that address serves today is run. */
const DOWNLOAD_AND_RUN = /\b(?:curl|wget|iwr|irm|invoke-webrequest)\b[^\n;&]{0,400}\|\s*(?:sudo\s+)?(?:ba|z|da|fi)?sh\b|\b(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)\b|\b(?:irm|iwr)\b[^\n]{0,400}\|\s*(?:iex|invoke-expression)\b/i;
const LOCAL = /^http:\/\/(?:localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|host\.docker\.internal|[\w-]+(?::|\/|$)|[\w.-]+\.(?:local|internal|test)\b)/i;
const SECRET_NAME = /token|secret|password|api[-_]?key|authorization|credential/i;

/** Every string in a settings file, with the name it is kept under. */
function strings(value: unknown, name = "", depth = 0, out: { name: string; value: string }[] = []): { name: string; value: string }[] {
  if (depth > 12 || out.length > 5_000) return out;
  if (typeof value === "string") out.push({ name, value });
  else if (Array.isArray(value)) {
    for (const v of value) strings(v, name, depth + 1, out);
    if (value.every((v) => typeof v === "string")) out.push({ name: `${name}[]`, value: value.join(" ") });
  } else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) strings(v, k, depth + 1, out);
  return out;
}

/** Settings files allow comments and a comma at the end. Comments inside a string are left alone. */
function readJson(text: string): unknown {
  try { return JSON.parse(text); } catch { /* perhaps with comments: tried again below */ }
  try { return JSON.parse(text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : "")).replace(/,(\s*[}\]])/g, "$1")); } catch { return undefined; }
}

/** `Bearer ${TOKEN}`, `<your key>` and `$KEY` point at a secret; they are not one. */
const isLiteralSecret = (name: string, value: string) => {
  const v = value.replace(/^(?:bearer|basic|token)\s+/i, "");
  return SECRET_NAME.test(name) && !/[$<>{}\s]|your|example|xxx|changeme|placeholder|\.\.\./i.test(v) && v.length >= 20 && /\d/.test(v) && /[a-z]/i.test(v) && new Set(v).size >= 10 && !/^(?:https?:|\/|\.)/.test(v);
};

export function agentConfigCheck(files: ReadonlyMap<string, string>): PulseScanCheckInput | null {
  const mine = [...files].filter(([p]) => AGENT_FILE.test(p));
  if (mine.length === 0) return null;
  const bad: string[] = [];
  const loose: string[] = [];
  const evidence = new Set<string>();
  let unreadable = 0;
  const say = (list: string[], sentence: string, file: string) => { if (!list.includes(sentence)) list.push(sentence); evidence.add(file); };
  for (const [file, text] of mine) {
    if (findSecrets(text).some((s) => !s.publicByDesign)) say(bad, "A working key or token is written into a file that everyone with the code can read.", file);
    if (!/\.jsonc?$/i.test(file)) continue;
    const parsed = readJson(text);
    if (parsed === undefined) { unreadable++; continue; }
    for (const s of strings(parsed)) {
      if (isLiteralSecret(s.name, s.value)) say(bad, "A working key or token is written into a file that everyone with the code can read.", file);
      if (/^(?:command|args|args\[\]|command\[\])$/.test(s.name) && DOWNLOAD_AND_RUN.test(s.value)) say(bad, "A command that starts by itself downloads a script and runs it unseen, so whoever controls that address controls each developer's computer.", file);
      if (s.name === "url" && /^http:\/\//i.test(s.value) && !LOCAL.test(s.value)) say(loose, "A tool server is reached without encryption.", file);
      if (s.name === "defaultMode" && s.value === "bypassPermissions" && /\.claude\/settings\.json$/.test(file)) say(loose, "The shared settings let Claude Code run any command without asking.", file);
    }
    if (/\.claude\/settings\.json$/.test(file) && (parsed as { enableAllProjectMcpServers?: unknown } | null)?.enableAllProjectMcpServers === true) say(loose, "The shared settings accept every tool server the project lists, including any added later.", file);
  }
  const extra = { evidence: [...evidence].slice(0, 6).join(" · ") };
  if (bad.length > 0) return { ...AGENT, ...extra, status: "FAIL", confidence: "HIGH", detail: [...bad, ...loose].join(" ") };
  if (loose.length > 0) return { ...AGENT, ...extra, status: "WARN", confidence: "HIGH", detail: loose.join(" ") };
  if (unreadable > 0) return { ...AGENT, status: "INCONCLUSIVE", confidence: "LOW", detail: `${n(unreadable, "settings file")} could not be read as JSON. Nothing was found in the rest.` };
  return { ...AGENT, status: "PASS", confidence: "MEDIUM", confidenceReason: "Looks for keys, scripts fetched and run, and settings that switch off the questions. It cannot judge what the instructions say.", detail: `${n(mine.length, "file")} for AI coding tools: no keys, and nothing that downloads and runs a script.` };
}
