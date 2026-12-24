/** Starting the browser (§493): the Mac-only switch, and tests that start it the way production does. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { platformArgs } from "@/server/headless-browser";

describe("starting the browser", () => {
  it("stops Chrome on a Mac running from a temporary copy, and changes nothing in production", () => {
    expect(platformArgs("darwin")).toEqual(["--disable-features=MacAppCodeSignClone"]);
    expect(platformArgs("linux")).toEqual([]);
  });

  it("is done one way by every test that needs a browser", () => {
    const files = ["src/server/pulse-agents/__tests__", "src/server/pulse-journeys/__tests__"].flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".test.ts")).map((f) => `${dir}/${f}`));
    const own = files.filter((f) => /puppeteer\.launch|PUPPETEER_EXECUTABLE_PATH|MacOS\/Google Chrome/.test(readFileSync(f, "utf8")));
    expect(files.length).toBeGreaterThan(10);
    expect(own).toEqual([]);
  });
});
