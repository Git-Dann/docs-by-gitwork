import { describe, expect, it } from "vitest";
import type { SpeedLab } from "@/types/pulse-speed";
import { compareSpeed } from "@/lib/pulse-speed-compare";
import { analyseSpeed, boundLab } from "../analyse";
import { usedChars } from "../code";
import { cacheSeconds, neededWidth } from "../findings";
import { bytesToMs, clsOf, median } from "../metrics";
import type { Inspection, TimedRun } from "../raw";
import { companyFor } from "../third-parties";
import { blockingTime, readTrace, type TraceEvent } from "../trace";
import { fileName } from "../words";
import { HOME, inspection, net, run } from "./fixtures";

const analyse = (i: Partial<Inspection>, runs: TimedRun[]) => analyseSpeed({
  url: HOME, measuredAt: "2026-12-23T10:00:00.000Z", inspection: { ...inspection(), ...i }, runs, hostSpeed: 100, frameSize: { width: 206, height: 412 }, notes: [],
});
const ids = (lab: SpeedLab) => lab.findings.map((f) => f.id);

describe("metrics", () => {
  it("takes the middle reading, and a real one when there is an even number", () => {
    expect(median([900, 100, 500])).toBe(500);
    expect(median([100, 900])).toBe(100);
    expect(median([])).toBeNull();
  });
  it("scores layout shift by the worst burst, and ignores moves the visitor caused", () => {
    const at = (atMs: number, score: number, recentInput = false) => ({ atMs, score, recentInput, sources: [] });
    expect(clsOf([at(0, 0.1), at(500, 0.1), at(5000, 0.05)])).toBeCloseTo(0.2);
    expect(clsOf([at(100, 0.5, true), at(200, 0.02)])).toBeCloseTo(0.02);
  });
  it("counts blocking time past 50 ms, and only after the first paint", () => {
    expect(blockingTime([{ startMs: 0, durationMs: 400 }, { startMs: 1000, durationMs: 250 }, { startMs: 2000, durationMs: 40 }], 500)).toBe(200);
  });
  it("turns bytes into time at the emulated speed", () => {
    expect(bytesToMs(184_320)).toBe(1000);
  });
  it("reports the spread across loads", () => {
    const lab = analyse({}, [run({ lcp: 2000 }), run({ lcp: 4200 }), run({ lcp: 2100 })]);
    expect(lab.metrics.lcp).toEqual({ value: 2100, min: 2000, max: 4200, rating: "good" });
    expect(lab.steady).toBe(false);
  });
});

describe("reading files", () => {
  it("reads nested coverage from the inside out", () => {
    const one = (startOffset: number, endOffset: number, count: number) => ({ startOffset, endOffset, count });
    expect(usedChars([{ ranges: [one(0, 100, 1)] }, { ranges: [one(20, 60, 0)] }, { ranges: [one(30, 40, 2)] }])).toEqual({ used: 70, total: 100 });
  });
  it("reads cache lifetimes", () => {
    expect(cacheSeconds({ "cache-control": "public, max-age=600" })).toBe(600);
    expect(cacheSeconds({ "cache-control": "no-cache" })).toBe(0);
    expect(cacheSeconds({})).toBeNull();
  });
  it("needs the pixels the box can show at the phone's sharpness", () => {
    expect(neededWidth(2000, 1000, 400, 200, "fill")).toBe(700);
    expect(neededWidth(300, 150, 400, 200, "fill")).toBe(300);
    // Cropped to a tall box, the height decides.
    expect(neededWidth(2000, 1000, 200, 400, "cover")).toBe(1400);
  });
  it("names files people can recognise", () => {
    expect(fileName("https://www.googletagmanager.com/gtag/js?id=G-1")).toBe("gtag/js");
    expect(fileName("https://a.com/_next/image?url=%2Fhero.png&w=640")).toBe("hero.png");
    expect(fileName("https://a.com/cdn/abc-123/f=auto,fit=cover")).toBe("abc-123");
    expect(fileName("https://a.com/")).toBe("a.com");
  });
  it("knows a site's own host from another company", () => {
    expect(companyFor("https://www.googletagmanager.com/gtm.js", HOME)?.name).toMatch(/Google/);
    expect(companyFor("https://shop.example/app.js", HOME)).toBeNull();
  });
});

describe("the trace", () => {
  it("gives each script its own time, and charges it for the layout it forced", () => {
    const e = (name: string, ts: number, dur: number, args?: Record<string, unknown>): TraceEvent => ({ name, ph: "X", ts: ts * 1000, dur: dur * 1000, pid: 1, tid: 2, args });
    const start: TraceEvent = { name: "navigationStart", ph: "R", ts: 0, pid: 1, tid: 2, args: { frame: "F", data: { documentLoaderURL: HOME, isOutermostMainFrame: true, isLoadingMainFrame: true } } };
    const read = readTrace([start, e("RunTask", 10, 200), e("EvaluateScript", 20, 150, { data: { url: `${HOME}app.js` } }), e("Layout", 30, 50)], HOME)!;
    expect(read.totalMs).toBe(200);
    expect(read.scripts).toEqual([{ url: `${HOME}app.js`, ms: 150 }]);
    expect(read.tasks[0].url).toBe(`${HOME}app.js`);
  });
});

describe("findings", () => {
  it("says nothing about a page with nothing wrong", () => {
    expect(ids(analyse({}, [run({ lcp: 1200 })]))).toEqual([]);
  });
  it("names the files the first paint waited for, and never claims more than the wait", () => {
    const css = net("/a.css", "style", { blocking: true, startMs: 700, endMs: 2600 });
    const lab = analyse({}, [run({ fcp: 2700, lcp: 3000, net: [css] })]);
    const f = lab.findings.find((x) => x.id === "render-blocking")!;
    expect(f.items[0].label).toBe("a.css");
    expect(f.savedMs).toBe(2000);
    expect(lab.facts.blockingStyles).toEqual([css.url]);
  });
  it("catches a lazy main image, and leaves a prioritised one alone", () => {
    const img = net("/hero.jpg", "image", { startMs: 2200, endMs: 2900 });
    const page = (lazy: boolean, startMs: number) => run({ fcp: 1000, lcp: 3000, lcpUrl: img.url, lazy, net: [{ ...img, startMs }] });
    expect(ids(analyse({}, [page(true, 2200)]))).toContain("lcp-image-late");
    expect(ids(analyse({}, [page(false, 700)]))).not.toContain("lcp-image-late");
  });
  it("measures an oversized picture from its real sizes, and does not count its format twice", () => {
    const img = net("/big.jpg", "image", { bytes: 400_000 });
    const shown = { url: img.url, element: { selector: "img", tag: "img", text: "" }, shownW: 200, shownH: 100, top: 0, fit: "fill", lazy: false, priorityHigh: false, hasSize: true };
    const lab = analyse({ net: [net("/", "html", { mainDocument: true }), img], images: [shown], probes: [{ url: img.url, pixelW: 2000, pixelH: 1000, webpBytes: 300_000, fittedWebpBytes: 20_000 }] }, [run({})]);
    const saved = lab.findings.filter((f) => f.id.startsWith("images-")).reduce((a, f) => a + (f.savedBytes ?? 0), 0);
    expect(ids(lab)).toContain("images-oversized");
    expect(saved).toBeLessThanOrEqual(380_000);
  });
  it("says a cache saving is for return visits, and puts the biggest first-visit saving above it", () => {
    const js = net("/app.js", "script", { bytes: 300_000, decodedBytes: 300_000 });
    const lab = analyse({ net: [net("/", "html", { mainDocument: true }), js], gzipped: [{ url: js.url, bytes: 90_000 }] }, [run({})]);
    expect(lab.findings[0].id).toBe("uncompressed");
    expect(lab.findings.find((f) => f.id === "short-cache")!.repeatVisitsOnly).toBe(true);
  });
  it("keeps the stored result inside its limit", () => {
    const lab = analyse({}, [run({})]);
    const big = { ...lab, filmstrip: { width: 1, height: 1, images: ["x".repeat(50_000), "y".repeat(50_000)], frames: [{ atMs: 1, image: 0 }, { atMs: 2, image: 1 }] } };
    expect(Buffer.byteLength(JSON.stringify(boundLab(big)))).toBeLessThanOrEqual(60_000);
  });
});

describe("compared with the last scan", () => {
  const at = (lcp: number[], more: Partial<SpeedLab> = {}) => ({ ...analyse({}, lcp.map((v) => run({ lcp: v }))), ...more });
  it("calls a change only when it is bigger than the spread", () => {
    expect(compareSpeed(at([2000, 2050]), at([4000, 4100]))).toMatchObject({ verdict: "faster", byMs: 2000 });
    expect(compareSpeed(at([4000, 4100]), at([2000, 2050]))?.verdict).toBe("slower");
    expect(compareSpeed(at([2000, 2600]), at([2500, 2700]))?.verdict).toBe("same");
  });
  it("warns when the server was busier for one, and refuses another page or no reading", () => {
    expect(compareSpeed(at([2000], { hostSpeed: 50 }), at([4000]))?.unequal).toBe(true);
    expect(compareSpeed(at([2000]), at([4000], { url: "https://other.example/" }))).toBeNull();
    expect(compareSpeed(at([2000]), null)).toBeNull();
  });
});

