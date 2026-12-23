// @vitest-environment node
/**
 * Every codeclear route that answers with a developer says whether the caller may see rates
 * (`code.viewRates`). Four of them left it out, so creating, moving or scoring someone returned
 * the rate their own profile page hides.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src/app/api/codeclear");
const routes = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith("route.ts"))
  // Draws a PDF of the scores; it prints no rate.
  .filter((f) => !f.includes("scorecard"));

describe("rates in codeclear responses", () => {
  it("is decided on every call that returns a developer", () => {
    const calls = routes.flatMap((f) =>
      [...readFileSync(join(ROOT, f), "utf8").matchAll(/serializeCandidate(?:ListItem|Details)\([^;]*/g)].map((m) => ({ f, call: m[0] })),
    );
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.filter((c) => !c.call.includes("canViewRates"))).toEqual([]);
  });
});
