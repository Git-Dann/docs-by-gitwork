/**
 * From what the model wrote to findings Foundry can stand behind. PURE.
 *
 * The one hard rule: a finding must quote code that is really in the file it names. The line
 * number shown is worked out from the quote, never taken on trust.
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import { parseJsonObject } from "@/server/ai-provider";
import type { PulseReviewArea, PulseReviewSeverity } from "@/types/pulse";

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM"] as const;
const AREAS = ["auth", "payments", "webhooks", "database", "uploads", "admin", "ai", "api", "data", "config", "client"] as const;
const SEVERITY_RANK: Record<PulseReviewSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
export const MAX_FINDINGS = 25;

/** Plain text, one paragraph, no em dashes: what people read must follow the house style. */
const text = (max: number) =>
  z.string().transform((s) => s.replace(/\s+/g, " ").replace(/\s*\u2014\s*/g, ", ").trim()).pipe(z.string().min(1).transform((s) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)));
const list = z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []), z.array(z.string().transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 200))).transform((a) => a.filter(Boolean).slice(0, 12)));
const upper = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : v);

const severity = z.preprocess(upper, z.enum(SEVERITIES));

const rawFinding = z.object({
  title: text(140),
  severity,
  area: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(AREAS)).catch("api"),
  file: z.string().min(1).max(500),
  line: z.preprocess((v) => (typeof v === "string" ? Number(v) : v), z.number().int().nonnegative()).catch(0),
  quote: z.string().min(1).max(8_000),
  scenario: text(900),
  why: text(700),
  fix: text(900),
  checked: z.string().max(4_000).catch(""),
  needs: list,
  confidence: z.preprocess(upper, z.enum(["CONFIRMED", "LIKELY"])).catch("LIKELY"),
  alsoIn: list,
});

export interface Candidate {
  id: string;
  title: string;
  severity: PulseReviewSeverity;
  area: PulseReviewArea;
  file: string;
  line: number;
  endLine: number;
  /** The file's own lines, not the model's copy. */
  quote: string;
  scenario: string;
  why: string;
  fix: string;
  checked: string;
  needs: string[];
  confidence: "CONFIRMED" | "LIKELY";
  alsoIn: string[];
}

export interface Dropped {
  title: string;
  file: string;
  line: number | null;
  reason: string;
}

// ── Reading the reply ─────────────────────────────────────────────────────────

/**
 * Every complete object in the array under `key`, from a reply that may stop mid-way. A cut reply
 * is ordinary (the model ran out of room), and the findings before the cut are still good.
 */
export function salvageArray(raw: string, key: string): unknown[] {
  const at = raw.search(new RegExp(`"${key}"\\s*:\\s*\\[`));
  if (at === -1) return [];
  const out: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = raw.indexOf("[", at) + 1; i < raw.length; i++) {
    const c = raw[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") {
      if (depth++ === 0) start = i;
    } else if (c === "}") {
      if (--depth === 0 && start !== -1) {
        try {
          out.push(JSON.parse(raw.slice(start, i + 1)));
        } catch {
          /* one malformed entry does not cost the others */
        }
      }
    } else if (c === "]" && depth === 0) break;
  }
  return out;
}

/** The entries under `key`, or null when the reply is not the JSON that was asked for. */
export function readArray(raw: string, key: string): unknown[] | null {
  const salvaged = salvageArray(raw, key);
  if (salvaged.length) return salvaged;
  const parsed = parseJsonObject<Record<string, unknown>>(raw);
  const value = parsed?.[key];
  return Array.isArray(value) ? value : null;
}

// ── Finding the quote ─────────────────────────────────────────────────────────

export interface Located {
  line: number;
  endLine: number;
  quote: string;
}

const MAX_QUOTE_LINES = 14;
const ELISION = /^\s*(?:\/\/|#|--|\/\*)?\s*(?:\.{3}|…)\s*(?:\*\/)?\s*$|^\s*\[lines? .*not shown\]\s*$/;
const COMMENT = /^\s*(\/\/|#(?!\[)|--|\/\*|\*(?!\w)|<!--)/;

/** Text without whitespace, and the line each remaining character came from. */
function squash(text: string): { flat: string; lineAt: number[] } {
  let flat = "";
  const lineAt: number[] = [];
  let line = 1;
  for (const c of text) {
    if (c === "\n") line++;
    else if (!/\s/.test(c)) {
      flat += c;
      for (let k = 0; k < c.length; k++) lineAt.push(line);
    }
  }
  return { flat, lineAt };
}

/**
 * Where a quote is in a file, ignoring whitespace, nearest to the line the model named. Lines it
 * skipped with "..." are allowed; anything else that differs is not a quote.
 */
export function locateQuote(fileText: string, quote: string, claimedLine: number): Located | null {
  const parts: string[] = [""];
  for (const l of quote.replace(/^```\w*\n?|\n?```$/g, "").split("\n")) {
    if (ELISION.test(l)) parts.push("");
    else parts[parts.length - 1] += `${l.replace(/^\s*\d+\|\s?/, "").replace(/(\s*\[line cut\]|\s…)$/, "")}\n`;
  }
  const needles = parts.map((p) => p.replace(/\s+/g, "")).filter(Boolean);
  if (!needles.length || needles.join("").length < 8) return null;

  const { flat, lineAt } = squash(fileText);
  let best: { from: number; to: number } | null = null;
  for (let i = flat.indexOf(needles[0]); i !== -1; i = flat.indexOf(needles[0], i + 1)) {
    let end = i + needles[0].length;
    for (const n of needles.slice(1)) {
      const j = flat.indexOf(n, end);
      if (j === -1 || lineAt[j] - lineAt[end - 1] > 80) {
        end = -1;
        break;
      }
      end = j + n.length;
    }
    if (end === -1) continue;
    const hit = { from: lineAt[i], to: lineAt[end - 1] };
    if (!best || Math.abs(hit.from - claimedLine) < Math.abs(best.from - claimedLine)) best = hit;
    if (hit.from > claimedLine) break; // later hits are only further away
  }
  if (!best) return null;
  const lines = fileText.split("\n").slice(best.from - 1, Math.min(best.to, best.from - 1 + MAX_QUOTE_LINES));
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  return {
    line: best.from,
    endLine: best.to,
    quote: lines.map((l) => l.slice(indent).trimEnd().slice(0, 300)).join("\n"),
  };
}

const tidyPath = (p: string) => p.trim().replace(/^`|`$/g, "").replace(/^(\.\/|\/)+/, "").replace(/:\d+(-\d+)?$/, "");

export function findingId(file: string, title: string, quote: string): string {
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  return createHash("sha256").update(`${file}\n${flat(title)}\n${flat(quote)}`).digest("hex").slice(0, 12);
}

// ── Candidates ────────────────────────────────────────────────────────────────

export interface ParsedReply {
  candidates: Candidate[];
  dropped: Dropped[];
  /** False when the reply was not the JSON asked for, so the part counts as not reviewed. */
  readable: boolean;
}

export function parseFindings(raw: string, files: Map<string, string>): ParsedReply {
  const entries = readArray(raw, "findings");
  if (!entries) return { candidates: [], dropped: [], readable: false };
  const candidates: Candidate[] = [];
  const dropped: Dropped[] = [];
  for (const e of entries) {
    const r = rawFinding.safeParse(e);
    if (!r.success) {
      const o = e as { title?: unknown; file?: unknown } | null;
      dropped.push({ title: String(o?.title ?? "Untitled").slice(0, 140), file: String(o?.file ?? "").slice(0, 300), line: null, reason: "The finding was missing a part it needs." });
      continue;
    }
    const f = r.data;
    const file = tidyPath(f.file);
    const body = files.get(file);
    const at = body === undefined ? null : locateQuote(body, f.quote, f.line);
    if (!at) {
      dropped.push({ title: f.title, file, line: null, reason: body === undefined ? "It names a file that is not in the repository." : "The code it quotes is not in that file." });
      continue;
    }
    if (at.quote.split("\n").every((l) => !l.trim() || COMMENT.test(l))) {
      dropped.push({ title: f.title, file, line: at.line, reason: "It quotes a comment, not code." });
      continue;
    }
    candidates.push({
      ...f,
      ...at,
      file,
      id: findingId(file, f.title, at.quote),
      checked: f.checked.replace(/\s+/g, " ").trim().slice(0, 1_000),
      alsoIn: f.alsoIn.map((p) => p.replace(/^(\.\/|\/)+/, "")).filter((p) => files.has(tidyPath(p))),
    });
  }
  return { candidates, dropped, readable: true };
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{3,}/g) ?? []);
function alike(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  const both = [...x].filter((w) => y.has(w)).length;
  return both / Math.max(1, x.size + y.size - both);
}

export function bySeverity(a: Pick<Candidate, "severity" | "confidence" | "file" | "line">, b: typeof a): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.confidence.localeCompare(b.confidence) || a.file.localeCompare(b.file) || a.line - b.line;
}

type Placed = Pick<Candidate, "severity" | "confidence" | "title" | "area" | "file" | "line" | "endLine" | "alsoIn">;

function merge<T extends Placed>(items: T[], same: (a: T, b: T) => boolean): T[] {
  const out: T[] = [];
  for (const c of [...items].sort(bySeverity)) {
    const kept = out.find((o) => same(o, c));
    if (!kept) {
      out.push({ ...c, alsoIn: [...c.alsoIn] });
      continue;
    }
    const places = [...kept.alsoIn, ...(kept.file === c.file && Math.abs(kept.line - c.line) < 5 ? [] : [`${c.file}:${c.line}`]), ...c.alsoIn];
    kept.alsoIn = [...new Set(places)].filter((p) => p !== `${kept.file}:${kept.line}` && p !== kept.file);
  }
  return out;
}

/**
 * The same problem at the same lines, reported twice. Only that: two problems on one line, or
 * one mistake in two files, each need their own second read, or refuting the first would
 * silently lose the other.
 */
export const mergeDuplicates = (candidates: Candidate[]): Candidate[] =>
  merge(candidates, (o, c) => o.file === c.file && c.line <= o.endLine && o.line <= c.endLine && alike(o.title, c.title) >= 0.4);

/** One mistake repeated across files, once each has been checked: one entry that names every place. */
export const groupRepeats = <T extends Placed>(findings: T[]): T[] => merge(findings, (o, c) => o.area === c.area && alike(o.title, c.title) >= 0.8);

export function lowerSeverity(a: PulseReviewSeverity, b: PulseReviewSeverity): PulseReviewSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

// ── Verdicts ──────────────────────────────────────────────────────────────────

const rawVerdict = z.object({
  id: z.string().min(1),
  verdict: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["confirmed", "likely", "refuted"])),
  severity: severity.optional().catch(undefined),
  reason: text(500),
});
export type Verdict = z.infer<typeof rawVerdict>;

export function parseVerdicts(raw: string): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const e of readArray(raw, "verdicts") ?? []) {
    const r = rawVerdict.safeParse(e);
    if (r.success) out.set(r.data.id.trim(), r.data);
  }
  return out;
}
