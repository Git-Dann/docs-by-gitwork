// The one limit on Chromium processes (src/server/headless-browser.ts): six at a time, first come
// first served, and a place always comes back however the browser goes away.
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ fail: false, launched: [] as unknown[] }));
class FakeBrowser extends EventEmitter {
  connected = true;
  killed: string[] = [];
  process() { return { kill: (sig: string) => { this.killed.push(sig); } }; }
  /** What puppeteer does on close(), a crash and a kill alike: the connection ends. */
  gone() { this.connected = false; this.emit("disconnected"); }
  async close() { this.gone(); }
}
vi.mock("puppeteer-core", () => ({
  default: { launch: async () => { if (h.fail) throw new Error("no chrome"); const b = new FakeBrowser(); h.launched.push(b); return b; } },
}));

import { BrowserBusyError, DEFAULT_BROWSER_LIMIT, DEFAULT_WAIT_MS, browserLimit, browserLoad, launchHeadlessBrowser } from "@/server/headless-browser";

const open = (maxWaitMs?: number) => launchHeadlessBrowser({ maxWaitMs }) as unknown as Promise<FakeBrowser>;
const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("PUPPETEER_EXECUTABLE_PATH", "/usr/bin/chromium");
  vi.stubEnv("HEADLESS_BROWSER_LIMIT", "2");
  h.fail = false;
  h.launched = [];
  delete (globalThis as Record<string, unknown>).__headlessBrowsers;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("the browser limit", () => {
  it("lets no more than the limit run, and hands places over in the order they were asked for", async () => {
    const [a, b] = [await open(), await open()];
    const order: string[] = [];
    void open().then(() => order.push("third"));
    void open().then(() => order.push("fourth"));
    await tick();
    expect([h.launched.length, browserLoad()]).toEqual([2, { open: 2, waiting: 2 }]);
    await a.close();
    await tick();
    expect(order).toEqual(["third"]);
    b.gone(); // a crash, not a close
    await tick();
    expect(order).toEqual(["third", "fourth"]);
    expect(browserLoad()).toEqual({ open: 2, waiting: 0 });
  });

  it("gives up with a clear error, and the next in line still gets its turn", async () => {
    const a = await open();
    await open();
    const impatient = open(1_000).catch((e: unknown) => e);
    const patient = open(60_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await impatient).toBeInstanceOf(BrowserBusyError);
    expect(((await impatient) as BrowserBusyError).message).toMatch(/all busy/);
    await a.close();
    await expect(patient).resolves.toBeInstanceOf(FakeBrowser);
  });

  it("two scans each holding one and waiting for a second do not wait for ever", async () => {
    await open();
    await open();
    const seconds = Promise.allSettled([open(), open()]);
    await vi.advanceTimersByTimeAsync(DEFAULT_WAIT_MS);
    expect((await seconds).map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(browserLoad()).toEqual({ open: 2, waiting: 0 });
  });

  it("gives the place back when the browser never started, and only once when it closes twice", async () => {
    h.fail = true;
    await expect(open()).rejects.toThrow("no chrome");
    h.fail = false;
    expect(browserLoad().open).toBe(0);
    const a = await open();
    await open();
    await a.close();
    await a.close();
    expect(browserLoad().open).toBe(1);
  });

  it("kills one nobody closed, so a lost browser can't hold a place for good", async () => {
    const lost = await open();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(lost.killed).toEqual(["SIGKILL"]);
    expect(browserLoad().open).toBe(0);
  });

  it("reads the limit from the environment, and ignores nonsense", () => {
    expect(["3", "0", "-1", "lots", "", undefined].map((v) => browserLimit(v ?? ""))).toEqual([3, ...Array(5).fill(DEFAULT_BROWSER_LIMIT)]);
  });
});
