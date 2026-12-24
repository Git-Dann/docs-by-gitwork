import { describe, expect, it } from "vitest";
import { cookieTableHtml, cookieTableMarkdown, sayLifetime } from "@/lib/pulse-cookie-table";
import { setCookieLife, type StoredRaw } from "@/server/pulse-agents/stored-items";
import { buildCookieInventory, evaluateCookieLifetimes, namedInPolicy, plainName, type StoredReading } from "../cookies";
import { KNOWN_COOKIES } from "../known-cookies";

const HOME = "https://www.shop.test/";
const DAY = 86_400;
const cookie = (name: string, life: number | null, more: Partial<StoredRaw> = {}): StoredRaw => ({ kind: "cookie", name, domain: "shop.test", life, setBy: null, ...more });
const build = (readings: StoredReading[], policy: string | null = null) =>
  buildCookieInventory(readings, { policy: policy === null ? null : { url: `${HOME}cookies`, text: policy }, acceptSeen: true, rejectPressed: true })!;
const before = (...items: StoredRaw[]): StoredReading => ({ url: HOME, when: "BEFORE_CHOICE", items });
const after = (...items: StoredRaw[]): StoredReading => ({ url: HOME, when: "AFTER_REJECT", items });

describe("the cookie table", () => {
  it("says who set each one, whose it is, how long it lasts and when", () => {
    const inv = build([
      after(cookie("_ga", 730 * DAY), cookie("consent_saved", 180 * DAY)),
      before(cookie("_ga", 730 * DAY, { setBy: "https://www.googletagmanager.com/gtag/js" }), cookie("IDE", 390 * DAY, { domain: "doubleclick.net", setBy: "server" }), cookie("basket", 0, { setBy: "server" })),
    ]);
    const find = (n: string) => inv.items.find((i) => i.name === n)!;
    expect(find("_ga")).toMatchObject({ party: "first", owner: "Google Analytics", setBy: "A script from Google Tag Manager", when: "BEFORE_CHOICE", use: "analytics" });
    expect(find("IDE")).toMatchObject({ party: "third", owner: "Google Ads" });
    expect(find("basket")).toMatchObject({ owner: null, purpose: null, setBy: "This site's server" });
    expect(find("consent_saved").when).toBe("AFTER_REJECT");
    expect(cookieTableMarkdown(inv)).toContain("Unknown, ask your developer");
  });

  it("has a published source for every purpose it states", () => {
    for (const k of KNOWN_COOKIES) expect(k.source, k.owner).toMatch(/^https:\/\//);
  });

  it("takes ids out of names, so nobody is in the table", () => {
    expect(plainName("ph_phc_abc_posthog")).toBe("ph_phc_abc_posthog");
    expect(plainName("ab_9f86d081884c7d659a2feaa0c55ad015")).toBe("ab_*");
    expect(plainName("user:someone@example.com")).not.toContain("example.com");
    expect(plainName("s_6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("s_*");
  });

  it("is safe to paste, whatever a site calls its cookies", () => {
    const inv = build([before(cookie("<img src=x onerror=alert(1)>|a", 0))]);
    expect(cookieTableHtml(inv)).not.toContain("<img");
    const row = cookieTableMarkdown(inv).split("\n")[2];
    expect(row).not.toMatch(/(?<!\\)</);
    expect(row.match(/(?<!\\)\|/g)).toHaveLength(8);
  });

  it("compares with the policy, and does not guess without one", () => {
    const inv = build([before(cookie("_ga", 1), cookie("_ga_ABC123DEF4", 1), cookie("sid", 1))], "We use _ga_<container-id> to count visits. Outside the shop.");
    expect(inv.items.map((i) => [i.name, i.inPolicy])).toEqual([["_ga", false], ["_ga_ABC123DEF4", true], ["sid", false]]);
    expect(build([before(cookie("_ga", 1))]).items[0].inPolicy).toBeNull();
    expect(namedInPolicy("my_sid", "The my_sid cookie")).toBe(true);
    expect(namedInPolicy("cart", "What you put in your cart")).toBeNull();
    expect(namedInPolicy("cart", "What you buy")).toBe(false);
  });

  it("does not make a table from nothing", () => {
    expect(buildCookieInventory([], { policy: null, acceptSeen: false, rejectPressed: false })).toBeNull();
  });

  it("says lifetimes in words", () => {
    const say = (s: number | null) => sayLifetime({ kind: "cookie", lifetimeSeconds: s });
    expect([0, 1800, DAY, 30 * DAY, 90 * DAY, 365 * DAY, 730 * DAY, null].map(say)).toEqual(["Until the browser closes", "30 minutes", "24 hours", "30 days", "3 months", "12 months", "2 years", "Not known"]);
  });

  it("reads the life a server asked for", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(setCookieLife("a=secret; Max-Age=60; Path=/", now)).toEqual({ name: "a", life: 60 });
    expect(setCookieLife("a=secret; expires=Fri, 02 Jan 2026 00:00:00 GMT", now)).toEqual({ name: "a", life: DAY });
    expect(setCookieLife("a=secret; HttpOnly", now)).toEqual({ name: "a", life: 0 });
  });
});

describe("lifetimes over 13 months", () => {
  it("warns about the site's own long analytics cookie, and says whose figure it is", () => {
    const r = evaluateCookieLifetimes(build([before(cookie("_ga", 730 * DAY))]));
    expect(r.status).toBe("WARN");
    expect(r.detail).toMatch(/_ga \(Google Analytics\) lasts 24 months.*CNIL/);
  });
  it("leaves alone short ones, unknown ones and other companies' own", () => {
    expect(evaluateCookieLifetimes(build([before(cookie("_ga", 395 * DAY), cookie("mystery", 3650 * DAY))])).status).toBe("PASS");
    expect(evaluateCookieLifetimes(build([before(cookie("MUID", 800 * DAY, { domain: "bing.com" }), cookie("mystery", 3650 * DAY))])).status).toBe("NOT_APPLICABLE");
  });
  it("says so when nothing could be read", () => { expect(evaluateCookieLifetimes(null).status).toBe("INCONCLUSIVE"); });
});
