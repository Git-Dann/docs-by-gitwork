/**
 * A coloured stroke down a card's left side is fine; one that bends round a rounded corner is
 * not (Dan, Nov 2026: "I liked the stroke on the left… just not the rounded edge"; again Dec
 * 2026, on the wiki call card's summary). Wherever a class list draws a left stroke AND rounds
 * the box, it must square the left corners.
 *
 * This used to check two named files, which is how a curved stroke slipped into the wiki's call
 * notes (§202). It now scans every source file under src/.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const LEFT_STROKE = /(?<![\w-])border-l-(?:\[\d+px\]|2|4|8)(?![\w-])/;
const ROUNDED = /(?<![\w-])rounded(?:-[\w[\].]+)?(?![\w-])/;
const SQUARE_LEFT = /(?<![\w-])(?:rounded-l-none|rounded-none|rounded-[st]?[se]?-none|rounded-r(?:-[\w[\].]+)?)(?![\w-])/;

/** Class lists in a source file: any quoted or backticked string on one line. */
export function curvedStrokes(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/["`]([^"`\n]*)["`]/g)) {
    const cls = m[1];
    if (LEFT_STROKE.test(cls) && ROUNDED.test(cls) && !SQUARE_LEFT.test(cls)) out.push(cls);
  }
  return out;
}

function sourceFiles(): string[] {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
  return execFileSync("git", ["ls-files", "src/*.tsx", "src/*.ts"], { encoding: "utf8", env })
    .split("\n")
    .filter((f) => f && !f.includes("__tests__"));
}

describe("side strokes are straight", () => {
  it("catches the curved version and passes the straight one", () => {
    expect(curvedStrokes(`"rounded-[8px] border-l-[3px] border-[var(--brand-500)]"`)).toHaveLength(1);
    expect(curvedStrokes(`"rounded-lg border-l-2 border-blue-500"`)).toHaveLength(1);
    expect(curvedStrokes(`"rounded-[8px] rounded-l-none border-l-[3px]"`)).toHaveLength(0);
    expect(curvedStrokes(`"border-l-[3px] pl-3"`)).toHaveLength(0);
    expect(curvedStrokes(`"rounded-lg border-l border-[var(--border-1)]"`)).toHaveLength(0);
  });

  it("no source file curves a left stroke round a rounded corner", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(100);
    const bad: string[] = [];
    for (const f of files) for (const cls of curvedStrokes(readFileSync(f, "utf8"))) bad.push(`${f}: ${cls}`);
    expect(bad).toEqual([]);
  });
});
