import { describe, expect, it } from "vitest";
import { isPlainEmailAddress } from "@/lib/email-domains";

// §430: the invite's email check without the polynomial regex it replaced.
const OLD = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

describe("isPlainEmailAddress", () => {
  const cases = [
    "a@b.co", "dan@gitwork.co.uk", "x.y+z@sub.example.com", "a@.b.c", "a@b..c",
    "", "a", "a@b", "a@b.", "a@.b", "@b.co", "a@@b.co", "a@b@c.co", "a b@c.co", "a@b.c o", "a@b.c\n",
    "a@..", "a@...", "a@b.c.", ".@a.b",
  ];
  it.each(cases)("agrees with the old pattern for %j", (v) => {
    expect(isPlainEmailAddress(v)).toBe(OLD.test(v));
  });

  it("is fast on a long adversarial string", () => {
    const evil = "a@" + "!@!.".repeat(50_000) + " ";
    const t = performance.now();
    expect(isPlainEmailAddress(evil)).toBe(false);
    expect(isPlainEmailAddress("a@" + ".".repeat(200_000) + "\u0000")).toBe(true);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
