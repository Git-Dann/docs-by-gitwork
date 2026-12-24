import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cookieTableHtml } from "@/lib/pulse-cookie-table";
import type { CookieInventory, StoredItem } from "@/types/pulse-privacy";
import { CookiesCard } from "../scan/cookies-card";

const item = (name: string, more: Partial<StoredItem> = {}): StoredItem => ({
  kind: "cookie", name, domain: "shop.co.uk", party: "first", owner: null, setBy: null, use: null, lifetimeSeconds: 86_400,
  when: "BEFORE_CHOICE", purpose: null, source: null, inPolicy: false, ...more,
});
const inventory = (items: StoredItem[], more: Partial<CookieInventory> = {}): CookieInventory => ({
  v: 1, items, pagesRead: 4, acceptSeen: true, rejectPressed: false, policyUrl: "https://shop.co.uk/cookies", notes: [], ...more,
});

const text = (i: CookieInventory) => renderToStaticMarkup(<CookiesCard num="03" inventory={i} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the cookie table", () => {
  it("says which the policy leaves out, and that cookies set after accepting are not here", () => {
    const out = text(inventory([item("_ga", { inPolicy: true, owner: "Google Analytics" }), item("mystery_id")]));
    expect(out).toContain("leaves out 1 of them: mystery_id");
    expect(out).toContain("never accepted cookies");
    expect(out).toContain("Unknown, ask your developer");
    expect(out.match(/Missing/g)).toHaveLength(1);
  });

  it("does not accuse a policy it never read, or a site that stores nothing", () => {
    const unread = text(inventory([item("sid", { inPolicy: null })], { policyUrl: null }));
    expect(unread).toContain("did not find a cookie policy it could read");
    expect(unread).not.toContain("Missing");
    const none = text(inventory([], { policyUrl: null }));
    expect(none).toContain("Nothing was stored");
    expect(none).not.toContain("Copy as");
  });

  it("shows eight rows and copies them all", () => {
    const many = inventory(Array.from({ length: 12 }, (_, i) => item(`cookie_${i}`)));
    expect(text(many)).toContain("Show all 12");
    expect(text({ ...many, policyUrl: null })).not.toContain("cookie_11");
    expect(cookieTableHtml(many)).toContain("cookie_11");
  });
});
