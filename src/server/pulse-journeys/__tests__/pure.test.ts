import { describe, expect, it } from "vitest";
import { withBrowserSlot } from "../browser-slot";
import { isDue, worthRetrying } from "../due";
import { sameSite } from "../origins";
import { makeScrub, scrubDeep } from "../scrub";
import { createJourneySchema } from "../schema";

describe("scrub", () => {
  it("takes a secret out however it is written", () => {
    const secret = `p@ss "w&rd/9`;
    const scrub = makeScrub({ Password: secret });
    for (const form of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString("base64"), secret.toUpperCase(), secret.replace(/&/g, "&amp;").replace(/"/g, "&quot;")]) {
      expect(scrub(`before ${form} after`), form).toBe("before [Password] after");
    }
    expect(JSON.stringify(scrubDeep({ a: [{ b: `x${secret}` }] }, scrub))).toBe('{"a":[{"b":"x[Password]"}]}');
  });
});

describe("sites", () => {
  it("knows one site from another, shared hosts included", () => {
    expect(sameSite("https://shop.example.co.uk", "https://www.example.co.uk")).toBe(true);
    expect(sameSite("https://example.com", "https://example.com.evil.test")).toBe(false);
    expect(sameSite("https://one.vercel.app", "https://two.vercel.app")).toBe(false);
  });
});

describe("schedule", () => {
  const now = Date.UTC(2026, 11, 23, 12);
  const ago = (min: number) => new Date(now - min * 60_000);
  it("is due when its hour or day has passed, and never when off", () => {
    expect(isDue({ frequency: "HOURLY", claimedAt: ago(50) }, now)).toBe(false);
    expect(isDue({ frequency: "HOURLY", claimedAt: ago(56) }, now)).toBe(true);
    expect(isDue({ frequency: "DAILY", claimedAt: ago(20 * 60) }, now)).toBe(false);
    expect(isDue({ frequency: "DAILY", claimedAt: null }, now)).toBe(true);
    expect(isDue({ frequency: "OFF", claimedAt: null }, now)).toBe(false);
  });
  it("retries only something that worked, broke, and hasn't been reported", () => {
    const passed = { lastPassedAt: ago(60), alertedAt: null };
    expect(worthRetrying(passed, "FAILED")).toBe(true);
    expect(worthRetrying(passed, "COULD_NOT_RUN")).toBe(false);
    expect(worthRetrying({ ...passed, alertedAt: ago(5) }, "FAILED")).toBe(false);
    expect(worthRetrying({ lastPassedAt: null, alertedAt: null }, "FAILED")).toBe(false);
  });
});

describe("the browser slot", () => {
  it("lets one in at a time, and one that gives up doesn't hold up the next", async () => {
    let inside = 0, most = 0;
    const work = (ms: number) => async () => { inside++; most = Math.max(most, inside); await new Promise((r) => setTimeout(r, ms)); inside--; return "done"; };
    const results = await Promise.all([withBrowserSlot(work(80), 500), withBrowserSlot(work(10), 20), withBrowserSlot(work(10), 500)]);
    expect(results).toEqual(["done", null, "done"]);
    expect(most).toBe(1);
    await expect(withBrowserSlot(async () => { throw new Error("x"); }, 100)).rejects.toThrow("x");
    expect(await withBrowserSlot(work(1), 100)).toBe("done");
  });
});

describe("what the API takes", () => {
  it("refuses a secret too short to hide", () => {
    const base = { project: "url%3Aexample.com", name: "Sign in", steps: [{ id: "a", kind: "open", value: "/" }] };
    expect(createJourneySchema.safeParse({ ...base, secrets: { Pin: "123" } }).success).toBe(false);
    expect(createJourneySchema.safeParse({ ...base, secrets: { Password: "1234" } }).success).toBe(true);
  });
});
