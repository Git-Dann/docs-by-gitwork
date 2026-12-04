/**
 * Two things `npm run verify` could not see, and both shipped.
 *
 * 1. A merge left `<<<<<<< HEAD` markers in CLAUDE.md. The marker check that was run by hand
 *    covered `src/`, `docs/` and `scripts/` — not the repo root — so the file was committed and
 *    pushed with them in. Nothing in the gate reads a markdown file.
 * 2. Four comments cited `§214`, a section that was never written: the history landed as §215
 *    after a renumber and the citations were not moved with it. CLAUDE.md opens by promising
 *    "Every §N in this codebase resolves here", and nothing enforced it.
 *
 * Neither is a compile error, a lint error or a behaviour change, which is exactly why they
 * needed a test rather than more care (§216).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** Every file git tracks, as repo-relative paths. */
function tracked(): string[] {
  return execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter(Boolean);
}

describe("no unresolved merge", () => {
  it("leaves no conflict marker in any tracked text file", () => {
    // Deliberately EVERY tracked file, not a directory list — the one that got through was at
    // the repo root, outside the three directories that were checked by hand.
    const textish = /\.(md|ts|tsx|js|mjs|cjs|css|json|ya?ml|prisma|sql|sh|html)$/;
    const offenders: string[] = [];

    for (const file of tracked().filter((f) => textish.test(f))) {
      let body: string;
      try {
        body = readFileSync(join(ROOT, file), "utf8");
      } catch {
        continue;
      }
      if (/^<{7} |^={7}$|^>{7} /m.test(body)) offenders.push(file);
    }

    expect(offenders, `conflict markers left in: ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("every §N citation resolves", () => {
  /**
   * Every number a `§N` can legitimately mean.
   *
   * Two kinds, both in CLAUDE.md: the history index's `**§N**` rows, and CLAUDE.md's OWN numbered
   * headings (`## 4. Module Map`) — `§4` and `§11` are cited all over the codebase and mean those.
   */
  function indexed(): Set<number> {
    const index = readFileSync(join(ROOT, "CLAUDE.md"), "utf8");
    return new Set([
      ...[...index.matchAll(/\*\*§(\d+)\*\*/g)].map((m) => Number(m[1])),
      ...[...index.matchAll(/^##+ (\d+)[.a-z]/gm)].map((m) => Number(m[1])),
    ]);
  }

  /** Section numbers that a month file defines, for the index's own completeness. */
  function written(): Set<number> {
    const dir = join(ROOT, "docs", "history");
    const numbers = new Set<number>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      for (const m of readFileSync(join(dir, file), "utf8").matchAll(/^##+ §(\d+)\b/gm)) {
        numbers.add(Number(m[1]));
      }
    }
    return numbers;
  }

  it("points every citation in the code at a section the index lists", () => {
    const known = indexed();
    const dangling = new Map<number, string[]>();

    for (const file of tracked().filter((f) => /^(src|scripts|prisma)\/.*\.(ts|tsx|mjs|cjs|js)$/.test(f))) {
      // `git ls-files` reads the INDEX, so a file deleted but not yet staged is still listed.
      // That is an ordinary working state, and reading it blind made this test die with an
      // ENOENT that named the citations test rather than the deletion — confusing, and nothing
      // to do with citations.
      if (!existsSync(join(ROOT, file))) continue;
      for (const line of readFileSync(join(ROOT, file), "utf8").split("\n")) {
        // `§3` next to an RFC number is RFC 7591 §3, not Foundry's §3. The codebase cites OAuth,
        // DMARC and DNS specs the same way, so the symbol alone does not mean the history.
        if (/\bRFC\s?\d|\brfc\d/i.test(line)) continue;
        for (const m of line.matchAll(/§(\d+)/g)) {
          const n = Number(m[1]);
          if (!known.has(n)) dangling.set(n, [...(dangling.get(n) ?? []), file]);
        }
      }
    }

    expect(
      [...dangling].map(([n, files]) => `§${n} (${[...new Set(files)].join(", ")})`),
      "cited but not in the CLAUDE.md index",
    ).toEqual([]);
  });

  it("lists every section the history files actually define", () => {
    // The other direction: a section written up but never indexed is unreachable from the code
    // that cites it, which is the one thing the index exists to prevent.
    const missing = [...written()].filter((n) => !indexed().has(n)).sort((a, b) => a - b);

    expect(missing, `written up but missing from the CLAUDE.md index: ${missing.join(", ")}`).toEqual([]);
  });
});
