/**
 * Dispatch's own page (§371): which URL opens which tab, and that nothing in the app still links
 * to the Settings tabs it replaced (those redirect, but a link should name where the thing lives).
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DISPATCH_HOME, DISPATCH_TABS, dispatchHref, dispatchTabFor, tuningViewFrom } from "../page";

const ROOT = join(__dirname, "..", "..", "..", "..");

describe("dispatchTabFor", () => {
  it("opens Settings on the bare page, and each other tab on its own segment", () => {
    expect(dispatchTabFor(undefined)).toBe("settings");
    expect(dispatchTabFor([])).toBe("settings");
    expect(dispatchTabFor(["knowledge"])).toBe("knowledge");
    expect(dispatchTabFor(["library"])).toBe("library");
    expect(dispatchTabFor(["tuning"])).toBe("tuning");
  });

  it("404s anything else, and gives Settings one address only", () => {
    expect(dispatchTabFor(["settings"])).toBeNull();
    expect(dispatchTabFor(["chat"])).toBeNull();
    expect(dispatchTabFor(["tuning", "tests"])).toBeNull();
  });

  it("every tab's href opens that tab", () => {
    for (const t of DISPATCH_TABS) {
      const rest = t.href.slice(DISPATCH_HOME.length).split("/").filter(Boolean);
      expect(dispatchTabFor(rest), t.href).toBe(t.id);
      expect(dispatchHref(t.id)).toBe(t.href);
    }
  });
});

describe("tuningViewFrom", () => {
  it("takes a known Tune Dispatch tab and ignores anything else", () => {
    expect(tuningViewFrom("tests")).toBe("tests");
    expect(tuningViewFrom(["vocabulary", "rules"])).toBe("vocabulary");
    expect(tuningViewFrom("nonsense")).toBeUndefined();
    expect(tuningViewFrom(undefined)).toBeUndefined();
  });
});

describe("links into Dispatch", () => {
  it("nothing in src links to the old Settings tabs", () => {
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) {
          if (name === "node_modules" || name === "__tests__") continue;
          walk(p);
        } else if (/\.tsx?$/.test(name)) {
          const rel = relative(ROOT, p);
          // The map of where they went names them on purpose.
          if (rel === "src/lib/dispatch/page.ts") continue;
          if (/\/app\/settings\/(dispatch|knowledge|library|tuning)(?![\w-])/.test(readFileSync(p, "utf8"))) offenders.push(rel);
        }
      }
    };
    walk(join(ROOT, "src"));
    expect(offenders).toEqual([]);
  }, 30_000);
});
