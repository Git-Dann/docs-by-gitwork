/**
 * What the README and the AI instructions say, against what is there: a file that has moved, an
 * `npm run` command that no longer exists. PURE.
 *
 * Only plain statements are compared. A line that says something was removed or moved is history,
 * and a path is only judged when its top folder exists, so "in a new project" examples are left alone.
 */
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "./categories";

const BASE = { category: CATEGORIES.CODE_QUALITY, checkKey: "docs_match_code", label: "The project's documents match its code" } as const;

export const DOC_FILE = /^(?:README|CLAUDE|AGENTS|GEMINI|CONTRIBUTING|ONBOARDING|DEVELOPMENT|SETUP|INSTALL)(?:\.\w+)?$|^docs\/(?!.*(?:change-?log|history|archive|adr|decision|rfc|plan|proposal|release|migrat|audit|notes|roadmap|todo|third-party|vendor|upstream|credits))[^/]+\.mdx?$/i;
const PAST = /~~|\b(?:remov|delet|retir|renam|replac|deprecat|legacy|gone|moved|former|previous|used to|no longer|old\b|was\b|were\b|dropped|don['’]?t exist|doesn['’]?t exist|not? (?:yet|exist)|never|will be|planned|future|creat|add|generat|gitignore|example|e\.g\.|such as|like\b|instead|missing|copy|cp |upstream|\brepo\b)/i;
const MADE = /(?:^|\/)(?:dist|build|out|node_modules|coverage|\.next|\.git|\.venv|venv|tmp|target|vendor|\.env[\w.]*|generated|__generated__|\.turbo|\.vercel|\.expo)(?:\/|$)|\.local(?:\.|$)/;
const PATH = /^(?:\.\/)?((?:[\w@.()+-]|\[[\w.]{1,40}\]){1,80}(?:\/(?:[\w@.()+-]|\[[\w.]{1,40}\]){1,80}){1,12})\/?(?::\d+(?:-\d+)?)?$/;

export interface Stale { doc: string; line: number; what: string; kind: "path" | "command" }

export function findStale(docs: ReadonlyMap<string, string>, paths: readonly string[], manifests: ReadonlyMap<string, string>): { stale: Stale[]; checked: number } {
  const known = new Set<string>();
  for (const p of paths) { let at = p; known.add(at); while (at.includes("/")) { at = at.slice(0, at.lastIndexOf("/")); known.add(at); } }
  const scripts = new Set<string>();
  let readable = manifests.size > 0;
  for (const text of manifests.values()) {
    try { for (const s of Object.keys((JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {})) scripts.add(s); } catch { readable = false; }
  }
  const stems = new Set([...known].map((p) => p.replace(/\.\w+$/, "")));
  const stale: Stale[] = [];
  const seen = new Set<string>();
  let checked = 0;
  for (const [doc, text] of docs) {
    let fenced = false;
    text.split("\n").slice(0, 20_000).forEach((row, i) => {
      if (/^\s*(?:```|~~~)/.test(row)) { fenced = !fenced; return; }
      if (row.length > 4_000 || PAST.test(row)) return;
      const add = (what: string, kind: Stale["kind"]) => { if (!seen.has(what)) { seen.add(what); stale.push({ doc, line: i + 1, what, kind }); } };
      if (readable && scripts.size > 0) for (const m of row.matchAll(/\b(?:npm|pnpm|yarn|bun) run ([\w:.-]{1,60})(?=[\s`"')&;,|]|$)/g)) {
        if (/^-|[.:]$|^(?:my|your|foo|bar|some|script)/i.test(m[1]) || !(fenced || row.slice(0, m.index).includes("`"))) continue;
        checked++;
        if (!scripts.has(m[1])) add(`npm run ${m[1]}`, "command");
      }
      if (fenced) return;
      for (const m of row.matchAll(/`([^`\n]{3,200})`/g)) {
        const path = PATH.exec(m[1])?.[1];
        if (!path || path.includes("...") || MADE.test(path) || !path.split("/").pop()!.includes(".")) continue;
        if (/\.(?:com|org|io|dev|net|ai|co|app)$/i.test(path.split("/")[0]) || !known.has(path.split("/")[0])) continue;
        checked++;
        // Written from inside one package of several, it is still there.
        if (!known.has(path) && !stems.has(path) && !paths.some((p) => p.endsWith(`/${path}`))) add(path, "path");
      }
    });
  }
  return { stale, checked };
}

export function staleDocsCheck(docs: ReadonlyMap<string, string>, paths: readonly string[], manifests: ReadonlyMap<string, string>): PulseScanCheckInput | null {
  const { stale, checked } = findStale(docs, paths, manifests);
  if (checked === 0) return null;
  // Commands first: a new developer types those in their first hour.
  stale.sort((a, b) => Number(b.kind === "command") - Number(a.kind === "command"));
  if (stale.length === 0) return { ...BASE, status: "PASS", confidence: "MEDIUM", detail: `The ${checked === 1 ? "one file or command" : `${checked} files and commands`} named in the README and other top-level documents ${checked === 1 ? "exists" : "all exist"}.` };
  const commands = stale.filter((s) => s.kind === "command").length;
  const files = stale.length - commands;
  const parts = [commands && `${commands} command${commands === 1 ? "" : "s"}`, files && `${files} file${files === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  return { ...BASE, status: "WARN", confidence: "MEDIUM",
    detail: `The documents name ${parts} that ${stale.length === 1 ? "is" : "are"} not in the project, out of ${checked} checked: ${stale.slice(0, 5).map((s) => `\`${s.what}\``).join(", ")}${stale.length > 5 ? ` and ${stale.length - 5} more` : ""}.`,
    evidence: stale.slice(0, 8).map((s) => `${s.doc}:${s.line} names ${s.what}`).join(" · ") };
}
