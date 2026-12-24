import { describe, expect, it } from "vitest";
import { escapeRegex } from "@/lib/escape-regex";
import { staticTextWordCount } from "@/server/pulse-lite/spa-detect";
import { findOptionScript } from "@/server/pulse-journeys/page-scripts";
import { detectAiBuilder } from "../vibe-code-hygiene";
import { USE_CLIENT } from "../web-repo-source";

/** What Pulse reads is a stranger's page or repository, so none of it may hang or mislead a scan. */
describe("hostile input", () => {
  it("looks for the client directive in linear time, whatever the comments are", () => {
    const shapes = ["//".repeat(100_000) + "\nx", "/**/".repeat(50_000) + "x", "/* a */ ".repeat(25_000) + "x", "//a\n".repeat(50_000) + "x"];
    const start = performance.now();
    for (const s of shapes) expect(USE_CLIENT.test(s)).toBe(false);
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(USE_CLIENT.test('// a // b\n/* c */ /* d */\n"use client";')).toBe(true);
  });
  it("a script ends where a browser ends it", () => {
    expect(staticTextWordCount("<p>two words</p><script>var hidden = 'not visible words here'</script foo><p>more</p>")).toBe(3);
  });
  it("a builder is named by its whole host, not by part of another", () => {
    expect(detectAiBuilder("acme.com", '<img src="https://static.wixstatic.com/a.png">')).toBe("Wix");
    expect(detectAiBuilder("acme.com", '<a href="https://www.wix.com/">')).toBe("Wix");
    expect(detectAiBuilder("acme.com", '<a href="https://unwix.com/">')).toBeNull();
    expect(detectAiBuilder("acme.com", '<a href="https://wix.com.example/">')).toBeNull();
  });
  it("a name is matched as itself", () => {
    expect(new RegExp(`^${escapeRegex("a.b$c\\d")}$`).test("a.b$c\\d")).toBe(true);
    expect(new RegExp(`^${escapeRegex("a.b")}$`).test("axb")).toBe(false);
  });
  it("a typed value stays a value inside the script that looks for it", () => {
    const script = findOptionScript("</script><b>'\"\u2028`${1}");
    expect(script).not.toMatch(/<\/script>|\u2028/);
    expect(() => new Function(`return ${script.replace(/^\(\(\) =>/, "(() =>").replace(/\)\(\)$/, ")")}`)).not.toThrow();
  });
});
