/** How a file is shown to the reviewer: whole when it fits, in excerpts when it does not. PURE. */

import { escapeRegex } from "@/lib/escape-regex";

/** Tokens, erring high: code tokenises worse than prose, and every line gains a number. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.3) + text.split("\n").length * 2;
}

const MAX_LINE = 400;
type Range = [number, number];

/** Line ranges (1-based, inclusive) to show within `maxTokens`, the lines matching `focus` first. */
export function excerptRanges(text: string, maxTokens: number, focus: RegExp[]): Range[] {
  const lines = text.split("\n");
  if (estimateTokens(text) <= maxTokens) return [[1, lines.length]];
  const cost = (n: number) => Math.ceil(Math.min(lines[n - 1].length, MAX_LINE) / 3.3) + 2;
  const shown = new Set<number>();
  let used = 0;
  const show = (from: number, to: number): boolean => {
    for (let n = Math.max(1, from); n <= Math.min(lines.length, to); n++) {
      if (shown.has(n)) continue;
      if (used + cost(n) > maxTokens) return false;
      used += cost(n);
      shown.add(n);
    }
    return true;
  };
  show(1, 25);
  // Each hit with the function around it, near enough.
  for (const re of focus) {
    const plain = new RegExp(re.source, re.flags.replace("g", ""));
    for (let n = 1; n <= lines.length; n++) if (plain.test(lines[n - 1]) && !show(n - 12, n + 28)) return toRanges(shown);
  }
  show(1, lines.length);
  return toRanges(shown);
}

function toRanges(shown: Set<number>): Range[] {
  const out: Range[] = [];
  for (const n of [...shown].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n - last[1] <= 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

export function isWhole(ranges: Range[], text: string): boolean {
  return ranges.length === 1 && ranges[0][0] === 1 && ranges[0][1] >= text.split("\n").length;
}

/** Every line of code is numbered, so nothing inside a file can pass for one of our own markers. */
export function renderFile(path: string, text: string, ranges: Range[], role: string): string {
  const lines = text.split("\n");
  const out = [`=== FILE ${path} (${role}; ${lines.length} lines) ===`];
  let next = 1;
  for (const [from, to] of ranges) {
    if (from > next) out.push(`[lines ${next} to ${from - 1} not shown]`);
    for (let n = from; n <= to; n++) {
      const l = lines[n - 1];
      out.push(`${n}| ${l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)} [line cut]` : l}`);
    }
    next = to + 1;
  }
  if (next <= lines.length) out.push(`[lines ${next} to ${lines.length} not shown]`);
  return out.join("\n");
}

/** The names a file imports, to find their definitions in a long helper. */
export function importedNames(text: string): string[] {
  const names = new Set<string>();
  const add = (list: string | undefined) => {
    for (const part of (list ?? "").split(",")) {
      const n = part.trim().replace(/^type\s+/, "").split(/\s+as\s+|\s*:\s*/)[0].trim();
      if (/^[\w$]{2,}$/.test(n)) names.add(n);
    }
  };
  for (const m of text.matchAll(/(?:import|export)\s+(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']/g)) {
    add(m[1]);
    add(m[2]);
  }
  for (const m of text.matchAll(/(?:const|let|var)\s+(?:([\w$]+)|\{([^}]*)\})\s*=\s*require\(/g)) add(m[1] ?? m[2]);
  for (const m of text.matchAll(/^from\s+[\w.]+\s+import\s+([^\n(]+)/gm)) add(m[1]);
  return [...names];
}

export function definitionPattern(names: string[]): RegExp[] {
  const safe = [...new Set(names)].filter((n) => /^[\w$]+$/.test(n)).map(escapeRegex);
  if (!safe.length) return [];
  const any = safe.join("|");
  return [new RegExp(String.raw`\b(?:function|const|let|var|class|def|func|fun)\s+(?:${any})\b|^\s*(?:async\s+)?(?:${any})\s*[:(]`)];
}
