/**
 * Loads a page with one company's files taken out, then with them left hanging, on the speed
 * lab's phone and connection. Takes the lab's turn, so nothing else is being timed meanwhile.
 * Collect-only: what the loads mean is pulse-speed/without.ts.
 */
import type { Browser } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { assertScannableUrl, rememberedLookup, type UrlLookup } from "@/server/pulse-lite/url-guard";
import { companyFor } from "@/server/pulse-speed/third-parties";
import { changesWithout, LOADS_EACH, MOST_COMPANIES, type QuickLoad } from "@/server/pulse-speed/without";
import type { WithoutCompany } from "@/types/pulse-speed-without";
import { loadOnce, takeTurn, within, type Guard } from "./speed-lab";

const COMPARE_BUDGET_MS = 170_000;
const OUTAGE_BUDGET_MS = 70_000;
const LOAD_CAP_MS = 13_000;
/** Past this a load has jammed. Less than WITHOUT_STALE_MS, so the reason is saved before the run is given up on. */
const HARD_CAP_MS = 330_000;
/** A page that shows nothing for this long has lost the visitor. */
export const OUTAGE_WATCH_MS = 15_000;

interface Company { name: string; purpose: string | null }
/** Refused at once, or accepted and never answered, as in an outage. */
type Treat = "gone" | "silent";

/** The usual address rule on every request, plus one company's files taken out. */
function guardWithout(resolve: UrlLookup, pageUrl: string, company: string | null, treat: Treat, isSafe: (url: string) => Promise<unknown>): Guard {
  return async (page) => {
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = request.url();
      if (/^(?:data|blob|about):/i.test(url)) return void request.continue().catch(() => undefined);
      if (company !== null && companyFor(url, pageUrl)?.name === company) {
        if (treat === "gone") void request.abort().catch(() => undefined);
        return;
      }
      void isSafe(url).then(() => request.continue(), () => request.abort()).catch(() => undefined);
    });
  };
}

export interface WithoutOptions {
  /** Replaced by the browser test, whose pages are on this machine. */
  isSafe?: (url: string) => Promise<unknown>;
  outageWatchMs?: number;
}

export async function measureWithout(browser: Browser, url: string, companies: readonly Company[], options: WithoutOptions = {}): Promise<{ loads: number; results: WithoutCompany[] }> {
  const resolve = rememberedLookup();
  const isSafe = options.isSafe ?? ((u: string) => assertScannableUrl(u, resolve));
  const load = (company: string | null, treat: Treat, capMs: number, blankCapMs?: number) =>
    loadOnce(browser, url, guardWithout(resolve, url, company, treat, isSafe), capMs, blankCapMs);
  const started = Date.now();

  // One load that is not counted: it warms the site's caches and says how long the rest will take.
  const t0 = Date.now();
  await load(null, "gone", LOAD_CAP_MS);
  const each = Date.now() - t0 + 1_000;
  const fits = Math.floor(COMPARE_BUDGET_MS / (each * LOADS_EACH)) - 1;
  const chosen = companies.slice(0, Math.max(1, Math.min(MOST_COMPANIES, fits)));

  const kinds: (string | null)[] = [null, ...chosen.map((c) => c.name)];
  const loads = new Map<string | null, QuickLoad[]>(kinds.map((k) => [k, []]));
  let failed: unknown = null;
  // Taken in turns, starting from a different one each round, so a slow minute is shared by all.
  for (let round = 0; round < LOADS_EACH + 1; round += 1) {
    for (let i = 0; i < kinds.length; i += 1) {
      const kind = kinds[(i + round) % kinds.length];
      const have = loads.get(kind)!;
      // The extra round only replaces loads that failed.
      if (have.length >= LOADS_EACH || Date.now() - started > COMPARE_BUDGET_MS) continue;
      await load(kind, "gone", LOAD_CAP_MS).then((l) => { have.push(l); }, (e: unknown) => { failed = e; });
    }
  }
  const before = loads.get(null)!;
  if (before.length === 0) throw failed ?? new Error("the page could not be loaded");

  const watch = options.outageWatchMs ?? OUTAGE_WATCH_MS;
  const usualFirst = Math.max(0, ...before.map((l) => l.fcpMs ?? Infinity));
  const outageStart = Date.now();
  const results: WithoutCompany[] = [];
  for (const c of chosen) {
    let outage: WithoutCompany["outage"] = null;
    // A page that is slow to draw anyway cannot be told from one that is stuck.
    if (usualFirst < watch / 2) {
      for (let attempt = 0; attempt < 2 && Date.now() - outageStart < OUTAGE_BUDGET_MS; attempt += 1) {
        const l = await load(c.name, "silent", Math.min(watch, usualFirst + 3_000), watch).catch(() => null);
        if (l === null) { outage = null; break; }
        outage = l.fcpMs === null ? "BLANK" : "SHOWS";
        // Blank is a serious thing to say, so it is seen twice before it is said.
        if (outage === "SHOWS") break;
        if (attempt === 0) outage = null;
        if (attempt === 1) outage = "BLANK";
      }
    }
    results.push({ name: c.name, purpose: c.purpose, changes: changesWithout(before, loads.get(c.name)!), outage, outageWatchedMs: outage === "BLANK" ? watch : null });
  }
  return { loads: LOADS_EACH, results };
}

export async function runSpeedWithout(url: string, companies: readonly Company[]): Promise<{ loads: number; results: WithoutCompany[] }> {
  const { done } = await takeTurn();
  let browser: Browser | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const safeUrl = (await assertScannableUrl(url)).url;
    browser = await launchHeadlessBrowser({ defaultViewport: null });
    const work = measureWithout(browser, safeUrl, companies);
    work.catch(() => undefined);
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("The page took too long to load over and over. Try again in a few minutes.")), HARD_CAP_MS); })]);
  } finally {
    clearTimeout(timer);
    const closed = browser ? await within(browser.close().then(() => true), 5_000) : true;
    if (!closed) browser?.process()?.kill("SIGKILL");
    done();
  }
}
