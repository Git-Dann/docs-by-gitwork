import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKS_REGISTRY } from "@/server/checks-registry";
import { RETIRED_CHECKS } from "@/server/pulse-checks/catalogue-compat";
import { CRITICAL_KEYS } from "@/server/pulse-checks/confidence";
import { NICE_TO_HAVE } from "@/server/pulse-checks/nice-to-have";
import { computePriority } from "@/server/pulse-checks/priority";
import { GUIDANCE, GUIDANCE_TABLES, guidanceFor } from "@/server/pulse-checks/guidance";

/**
 * Categories whose guidance has not been written yet. A check here still works and shows its
 * own label; it just cannot say why it matters. Empty this list, never add to it.
 */
const NOT_WRITTEN_YET = new Set(["Payments", "Email Deliverability"]);

const active = CHECKS_REGISTRY.filter((r) => !r.key.startsWith("standards_") && !(r.key in RETIRED_CHECKS));

describe("guidance", () => {
  it("every check says what is wrong, why it matters and how to fix it", () => {
    expect(active.filter((r) => !GUIDANCE.has(r.key) && !NOT_WRITTEN_YET.has(r.category)).map((r) => r.key)).toEqual([]);
  });

  it("a category stays on the not-written list only while something in it is missing", () => {
    for (const category of NOT_WRITTEN_YET) expect(active.some((r) => r.category === category && !GUIDANCE.has(r.key))).toBe(true);
  });

  it("no entry is for a check that does not exist, and none is written twice", () => {
    const registered = new Set(CHECKS_REGISTRY.map((r) => r.key));
    const keys = GUIDANCE_TABLES.flatMap((t) => Object.keys(t));
    expect(keys.filter((k) => !registered.has(k))).toEqual([]);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("reads like a person wrote it: short headline, no em dashes, none of the house's banned words", () => {
    const banned = /—|–|\b(crucial|vital|uncover|journey|embark|unleash|dive|delve|discover|plethora|unlock|unveil|elevate|navigate|daunting|seamless|leverage|robust)\b/i;
    const bad: string[] = [];
    for (const [key, g] of GUIDANCE) {
      if (g.problem.length > 80 || g.problem.endsWith(".")) bad.push(`${key}: headline "${g.problem}"`);
      for (const text of [g.problem, g.why, g.fix]) if (banned.test(text.replace(/`[^`]*`/g, ""))) bad.push(`${key}: ${text.match(banned)![0]}`);
      if (g.why.length < 20 || g.fix.length < 20) bad.push(`${key}: too thin`);
      if (!["S", "M", "L"].includes(g.effort)) bad.push(`${key}: effort ${g.effort}`);
    }
    expect(bad).toEqual([]);
  });

  it("what the guidance calls nice to have, the ranking does too", () => {
    const said = [...GUIDANCE].filter(([, g]) => g.why.startsWith("Nice to have")).map(([k]) => k).sort();
    expect([...NICE_TO_HAVE].sort()).toEqual(said);
    for (const key of NICE_TO_HAVE) {
      expect(computePriority({ checkKey: key, label: "", category: "Security", status: "FAIL", trustBucket: "CONFIRMED" } as never).tier).toBe("P3");
      expect(CRITICAL_KEYS.has(key)).toBe(false);
    }
  });

  it("is only attached to a problem: a passing check has nothing to fix", () => {
    const key = [...GUIDANCE.keys()][0]!;
    expect(guidanceFor({ checkKey: key, status: "PASS" })).toBeNull();
    expect(guidanceFor({ checkKey: key, status: "FAIL" })).toBe(GUIDANCE.get(key));
  });

  it("never reaches the browser bundle: it is over half a megabyte of text", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) { if (name !== "__tests__") walk(path); continue; }
        if (!/\.tsx?$/.test(name)) continue;
        const src = readFileSync(path, "utf8");
        // Types are erased, so importing them is fine.
        if (/^import (?!type)[^;]*pulse-checks\/guidance/m.test(src)) offenders.push(path);
      }
    };
    for (const dir of ["src/components", "src/hooks", "src/lib"]) walk(join(process.cwd(), dir));
    expect(offenders).toEqual([]);
  });
});
