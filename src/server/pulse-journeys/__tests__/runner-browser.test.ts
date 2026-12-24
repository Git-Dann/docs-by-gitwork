// The journey runner against a real (local) shop in real Chromium.
//
// Runs only where a browser exists. CI has none, so there it is skipped; the pure halves
// (origins, scrub, steps, templates) are tested without one.
import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { step, type JourneyStep, type JourneyStepResult, type Viewport } from "@/lib/pulse-journeys/steps";
import { runJourney, type JourneyOptions } from "../runner";
import { EMAIL, PASSWORD, startShop, type Shop } from "./fixture-shop";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const executable = process.env.PUPPETEER_EXECUTABLE_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : "");
if (executable) process.env.PUPPETEER_EXECUTABLE_PATH = executable;

describe.skipIf(!executable)("the journey runner in Chromium", () => {
  let shop: Shop;
  beforeAll(async () => { shop = await startShop(); });
  afterAll(async () => { await shop?.close(); });
  beforeEach(() => { shop.posts.length = 0; Object.assign(shop.set, { basketBroken: false, addLabel: "Add to basket", slowMs: 1200 }); });

  const run = (steps: JourneyStep[], more: { secrets?: Record<string, string>; viewport?: Viewport } & JourneyOptions = {}) => {
    const { secrets = {}, viewport = "DESKTOP", ...options } = more;
    return runJourney({ baseUrl: shop.origin, steps: steps.map((s) => ({ seconds: 3, ...s })), viewport, secrets }, { allowOriginsForTest: [shop.origin], online: async () => true, ...options });
  };
  const signIn = [
    step("open", { value: "/login" }), step("secret", { target: "Email address", secret: "Email" }), step("secret", { target: "Password", secret: "Password" }),
    step("click", { target: "Sign in", submits: true }), step("expectText", { value: "Sign out" }),
  ];

  it("signs in with the right password, using the form's button and not the link in the header", async () => {
    const seen: string[] = [];
    const out = await run(signIn, { secrets: { Email: EMAIL, Password: PASSWORD }, onProgress: (s: JourneyStepResult[]) => { seen.push(s.map((x) => x.status[0]).join("")); } });
    expect(out.message).toBeNull();
    expect(out.status).toBe("PASSED");
    expect(out.steps.every((s) => s.status === "passed" && s.ms !== null)).toBe(true);
    expect(out.endShot!.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(out.finalUrl).toBe(`${shop.origin}/account`);
    expect(seen[0]).toBe("rwwww");
    expect(seen.length).toBeGreaterThan(4);
  }, 40_000);

  it("fails on the wrong password, and the password is nowhere in what is kept", async () => {
    const wrong = "Wr0ng&pass/word=1";
    const out = await run(signIn, { secrets: { Email: EMAIL, Password: wrong } });
    expect(out.status).toBe("FAILED");
    expect(out.failedStep).toBe(5);
    expect(out.message).toContain("Step 5: The page doesn't say \"Sign out\"");
    // The page really did log it, fetch it and throw it, so the scrubber had work to do.
    expect(out.consoleErrors.map((e) => e.text).join(" ")).toContain("[Password]");
    expect(out.failedRequests.length).toBeGreaterThan(0);
    const { failureShot, endShot, ...stored } = out;
    const text = JSON.stringify(stored).toLowerCase();
    for (const form of [wrong, encodeURIComponent(wrong), Buffer.from(wrong).toString("base64"), wrong.replace(/&/g, "&amp;"), EMAIL]) expect(text).not.toContain(form.toLowerCase());
    expect(failureShot).not.toBeNull();
    expect(endShot).toBeNull();
  }, 40_000);

  it("adds to the basket and reaches the checkout without paying", async () => {
    const out = await run([
      step("open", { value: "/products/red-kettle" }), step("click", { target: "Add to basket" }), step("waitFor", { target: "Added to your basket" }),
      step("open", { value: "/basket" }), step("expectText", { value: "red kettle" }), step("click", { target: "Checkout" }), step("expectAddress", { value: "/checkout" }), step("expectVisible", { target: "Place order" }),
    ]);
    expect(out.message).toBeNull();
    expect(shop.posts.map((p) => p.path)).toEqual(["/api/basket", "/checkout"]);
  }, 40_000);

  it("says which step broke when the basket stops working, with the failed request and the console error", async () => {
    shop.set.basketBroken = true;
    const out = await run([step("open", { value: "/products/red-kettle" }), step("click", { target: "Add to basket" }), step("waitFor", { target: "Added to your basket" }), step("open", { value: "/basket" })]);
    expect(out.status).toBe("FAILED");
    expect(out.failedStep).toBe(3);
    expect(out.steps.map((s) => s.status)).toEqual(["passed", "passed", "failed", "not_reached"]);
    expect(out.failedRequests).toEqual([{ step: 2, method: "POST", url: `${shop.origin}/api/basket`, reason: "answered 500 (server error)" }]);
    expect(out.consoleErrors[0]).toMatchObject({ step: 2, text: "basket failed 500" });
    expect(out.failureShot!.length).toBeGreaterThan(1000);
  }, 40_000);

  it("names the nearest button when one was renamed", async () => {
    shop.set.addLabel = "Add to bag";
    const out = await run([step("open", { value: "/products/red-kettle" }), step("click", { target: "Add to basket" })]);
    expect(out.message).toBe("Step 2: No button or link says \"Add to basket\". The closest was \"Add to bag\".");
  }, 40_000);

  it("waits for a slow page and a late button, and gives up in plain words on one that is too slow", async () => {
    const ok = await run([step("open", { value: "/slow" }), step("click", { target: "Late button" })]);
    expect(ok.message).toBeNull();
    shop.set.slowMs = 5000;
    const slow = await run([step("open", { value: "/slow" })]);
    expect(slow.message).toBe("Step 1: The page had not loaded after 3 seconds.");
    expect(slow.status).toBe("FAILED");
  }, 60_000);

  it("closes a message box, says what it was, and answers a question with Cancel", async () => {
    const out = await run([step("open", { value: "/dialog" }), step("click", { target: "Show offer" }), step("expectText", { value: "after the message" }), step("click", { target: "Empty list" }), step("expectText", { value: "kept" })]);
    expect(out.message).toBeNull();
    expect(out.steps[1].note).toContain("Special offer today");
  }, 40_000);

  it("stops at another site, follows a new-tab link in the same tab, refuses a download, reports a dead link", async () => {
    const away = await run([step("open", { value: "/away" }), step("click", { target: "Our partner" })]);
    expect(away.message).toContain(`This went to localhost:${shop.port}, which is a different site`);
    const tab = await run([step("open", { value: "/away" }), step("click", { target: "New tab" }), step("expectAddress", { value: "/login" })]);
    expect(tab.message).toBeNull();
    const file = await run([step("open", { value: "/away" }), step("click", { target: "Price list" })]);
    expect(file.message).toContain("Pulse doesn't download files");
    const dead = await run([step("open", { value: "/away" }), step("click", { target: "Old page" })]);
    expect(dead.message).toBe("Step 2: Click \"Old page\" opened a page that answered 404 (page not found).");
  }, 60_000);

  it("works inside an iframe", async () => {
    const out = await run([step("open", { value: "/frame" }), step("type", { target: "Postcode", value: "LS1 4AP" }), step("click", { target: "Check area" }), step("expectText", { value: "We come to LS1 4AP" })]);
    expect(out.message).toBeNull();
  }, 40_000);

  it("says what is in the way, and gets past a cookie banner", async () => {
    const stuck = await run([step("open", { value: "/covered" }), step("click", { target: "Continue" })]);
    expect(stuck.message).toContain("something is on top of it: \"We use cookies to improve things");
    expect(stuck.message).toContain("Close the cookie banner");
    const past = await run([step("open", { value: "/covered" }), step("cookies"), step("click", { target: "Continue" }), step("expectText", { value: "pressed" })]);
    expect(past.message).toBeNull();
    expect(past.steps[1].note).toBe("Pressed \"Reject all\"");
    const off = await run([step("open", { value: "/covered" }), step("cookies"), step("click", { target: "Finish" })]);
    expect(off.message).toContain("switched off");
  }, 60_000);

  describe("never sends anything by accident", () => {
    const fill = [step("open", { value: "/contact" }), step("type", { target: "Your name", value: "Pulse Test" }), step("type", { target: "Email", value: "test@example.com" }), step("type", { target: "Message", value: "Hello there" }), step("choose", { target: "Topic", value: "Returns" }), step("tick", { target: "I agree to be contacted" })];

    it("fills a contact form in and stops at the button", async () => {
      const out = await run([...fill, step("expectVisible", { target: "Send message" })]);
      expect(out.message).toBeNull();
      expect(shop.posts).toEqual([]);
    }, 40_000);

    it("refuses an unticked send button before pressing it, and sends when it is ticked", async () => {
      const out = await run([...fill, step("click", { target: "Send message" })]);
      expect(out.message).toBe("Step 7: \"Send message\" would send something, so Pulse didn't press it. If you mean to, tick \"This submits something\" on this step.");
      expect(shop.posts).toEqual([]);
      const meant = await run([...fill, step("click", { target: "Send message", submits: true })]);
      expect(meant.message).toBeNull();
      expect(shop.posts.map((p) => p.path)).toEqual(["/api/contact"]);
    }, 60_000);

    it("stops the request itself when an innocent-looking control tries to send the form", async () => {
      const out = await run([...fill, step("click", { target: "Quick send" })]);
      expect(out.status).toBe("FAILED");
      expect(out.message).toMatch(/would (have sent|send)/);
      expect(shop.posts).toEqual([]);
    }, 40_000);

    it("refuses Enter in a form, allows it in a search box, and never places an order", async () => {
      const enter = await run([step("open", { value: "/signup" }), step("type", { target: "Email", value: "test@example.com" }), step("press", { value: "Enter" })]);
      expect(enter.message).toContain("would send something");
      const search = await run([step("open", { value: "/" }), step("type", { target: "Search the shop", value: "kettle" }), step("press", { value: "Enter" }), step("expectText", { value: "Results for kettle" })]);
      expect(search.message).toBeNull();
      const order = await run([step("open", { value: "/checkout" }), step("click", { target: "Place order" })]);
      expect(order.message).toContain("\"Place order\" would send something");
      expect(shop.posts).toEqual([]);
    }, 60_000);

    it("won't type an ordinary value into a password box", async () => {
      const out = await run([step("open", { value: "/signup" }), step("type", { target: "Choose a password", value: "hunter22" })]);
      expect(out.message).toContain("is a password box");
    }, 40_000);
  });

  it("answers couldn't check, never broken, when it was Pulse that was stopped", async () => {
    for (const path of ["/human", "/blocked", "/wall"]) {
      const out = await run([step("open", { value: path }), step("expectText", { value: "Welcome" })]);
      expect([path, out.status]).toEqual([path, "COULD_NOT_RUN"]);
    }
    const noBrowser = await run([step("open", { value: "/" })], { launch: async () => { throw new Error("no chromium"); } });
    expect(noBrowser.status).toBe("COULD_NOT_RUN");
    expect(noBrowser.steps[0].status).toBe("not_reached");
    const missing = await run([step("open", { value: "/login" }), step("secret", { target: "Password", secret: "Password" })]);
    expect(missing.status).toBe("COULD_NOT_RUN");
  }, 60_000);

  it("blames the site when it is down, and itself when it is offline", async () => {
    const dead = "http://127.0.0.1:9";
    const go = (online: boolean) => runJourney({ baseUrl: dead, steps: [step("open", { value: "/", seconds: 3 })], viewport: "DESKTOP", secrets: {} }, { allowOriginsForTest: [dead], online: async () => online });
    expect(await go(true)).toMatchObject({ status: "FAILED" });
    expect(await go(false)).toMatchObject({ status: "COULD_NOT_RUN" });
  }, 40_000);

  it("keeps private addresses out of reach, for the page and for the journey", async () => {
    const out = await run([step("open", { value: "/inner" }), step("expectText", { value: "could not reach it" })]);
    expect(out.message).toBeNull();
    // Without the test's own allowance the fixture itself is refused.
    const refused = await runJourney({ baseUrl: shop.origin, steps: [step("open", { value: "/" })], viewport: "DESKTOP", secrets: {} });
    expect(refused.status).toBe("COULD_NOT_RUN");
    expect(refused.endShot).toBeNull();
  }, 40_000);

  it("runs as a phone", async () => {
    const out = await run([step("open", { value: "/" }), step("expectTitle", { value: "tiny shop" }), step("click", { target: "Contact us" }), step("expectNoText", { value: "Kettles for small" })], { viewport: "PHONE" });
    expect(out.message).toBeNull();
  }, 40_000);

  it("stops at the total time limit", async () => {
    const out = await run([step("open", { value: "/" }), step("waitFor", { target: "Never", seconds: 30 }), step("expectText", { value: "x" })], { totalMs: 5_000 });
    expect(out.status).toBe("FAILED");
    expect(out.durationMs).toBeLessThan(12_000);
  }, 40_000);
});
