/** Reading code files: how much ran, and which libraries are inside. Pure. */
import type { CoverageRow, LibraryHit } from "./raw";

export interface ScriptCoverage {
  url: string;
  functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[];
}

/** Characters that ran. Ranges nest, and the innermost one says whether its characters did. */
export function usedChars(functions: ScriptCoverage["functions"]): { used: number; total: number } {
  const ranges = functions.flatMap((f) => f.ranges);
  const total = Math.max(0, ...ranges.map((r) => r.endOffset));
  const points = ranges.flatMap((r) => [
    { at: r.startOffset, open: true, r },
    { at: r.endOffset, open: false, r },
  ]);
  const length = (r: { startOffset: number; endOffset: number }) => r.endOffset - r.startOffset;
  // At one position: close before opening; open the longest first, close the shortest first.
  points.sort((a, b) => a.at - b.at || (a.open === b.open ? (a.open ? length(b.r) - length(a.r) : length(a.r) - length(b.r)) : a.open ? 1 : -1));
  const stack: number[] = [];
  let used = 0, last = 0;
  for (const p of points) {
    if (stack.length > 0 && stack[stack.length - 1] > 0) used += p.at - last;
    last = p.at;
    if (p.open) stack.push(p.r.count); else stack.pop();
  }
  return { used, total };
}

/** One row per file. Several blocks of the same file add up. */
export function scriptCoverage(scripts: ScriptCoverage[], pageUrl: string): CoverageRow[] {
  const rows = new Map<string, CoverageRow>();
  const page = pageUrl.split(/[?#]/)[0];
  for (const s of scripts) {
    // Code written in the page itself carries the page's address and has no file of its own.
    if (!/^https?:/i.test(s.url) || s.url.split(/[?#]/)[0] === page) continue;
    const { used, total } = usedChars(s.functions);
    const row = rows.get(s.url) ?? { url: s.url, totalChars: 0, usedChars: 0 };
    row.totalChars += total;
    row.usedChars += used;
    rows.set(s.url, row);
  }
  return [...rows.values()];
}

export function styleCoverage(
  sheets: { styleSheetId: string; sourceURL: string; length: number; isInline: boolean }[],
  rules: { styleSheetId: string; startOffset: number; endOffset: number; used: boolean }[],
): CoverageRow[] {
  return sheets.filter((s) => !s.isInline && /^https?:/i.test(s.sourceURL) && s.length > 0).map((s) => {
    const spans = rules.filter((r) => r.used && r.styleSheetId === s.styleSheetId).sort((a, b) => a.startOffset - b.startOffset);
    let used = 0, reach = 0;
    for (const r of spans) {
      used += Math.max(0, r.endOffset - Math.max(reach, r.startOffset));
      reach = Math.max(reach, r.endOffset);
    }
    return { url: s.sourceURL, totalChars: s.length, usedChars: used };
  });
}

/** Marks the library itself leaves in its code. Never a mention of it, such as "requires jQuery". */
const LIBRARIES: { name: string; file: RegExp; mark: RegExp }[] = [
  { name: "jQuery", file: /jquery(?!.*(?:ui|migrate|cookie|validate|form|easing))/i, mark: /jQuery (?:JavaScript Library )?v(\d+\.\d+\.\d+)(?= \||\s*\n|\s*\*)/ },
  { name: "React", file: /react-dom/i, mark: /reconcilerVersion:\s?["'](\d+\.\d+\.\d+[\w.-]*)["']/ },
  { name: "Vue", file: /vue(?!x|-)/i, mark: /(?:Vue\.js v|@vue\/shared v|\* vue v)(\d+\.\d+\.\d+)/ },
  { name: "Lodash", file: /lodash/i, mark: /__lodash_placeholder__[\s\S]*?["'](\d\.\d+\.\d+)["']|["'](4\.17\.\d+)["'](?=[\s\S]{0,4000}__lodash_placeholder__)/ },
  { name: "Moment.js", file: /moment/i, mark: /_isAMomentObject[\s\S]*?\.version\s?=\s?["'](\d+\.\d+\.\d+)["']/ },
  { name: "GSAP", file: /gsap|tweenmax/i, mark: /\* GSAP (\d+\.\d+\.\d+)/ },
  { name: "Bootstrap", file: /bootstrap/i, mark: /\* Bootstrap v(\d+\.\d+\.\d+)/ },
  { name: "Swiper", file: /swiper/i, mark: /\* Swiper (\d+\.\d+\.\d+)/ },
  { name: "three.js", file: /three/i, mark: /__THREE__\s?=\s?["']?(\w{1,8})/ },
];

export function librariesIn(url: string, code: string, bytes: number): LibraryHit[] {
  const name = url.split(/[?#]/)[0].split("/").pop() ?? "";
  return LIBRARIES.flatMap((lib) => {
    const m = lib.mark.exec(code);
    if (!m) return [];
    return [{ name: lib.name, version: m[1] ?? m[2] ?? null, url, bytes, standalone: lib.file.test(name) }];
  });
}
