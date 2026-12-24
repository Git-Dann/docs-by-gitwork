// @vitest-environment node
//
// Known faults at known places, drawn by a real browser: the box on the picture has to be where
// the fault is. And the same page put right: nothing outlined.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { Browser } from "puppeteer-core";
import { launchHeadlessBrowser } from "@/server/headless-browser";
import { evaluateLayout, evidenceItems } from "@/server/pulse-checks/rendered-layout";
import { contrastFailures } from "@/server/pulse-checks/rendered-a11y";
import { collectPage } from "../rendered-a11y-agent";

const suite = process.env.PUPPETEER_EXECUTABLE_PATH ? describe : describe.skip;

const page = (body: string, css = "") => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixture</title><style>
*{box-sizing:border-box}body{margin:0;font:16px/24px Arial,sans-serif;color:#111;background:#fff}.at{position:absolute}${css}</style></head><body><main style="height:1400px;position:relative">${body}</main></body></html>`;

const FAULTS = page(`
  <h1 class="at" style="left:20px;top:10px;margin:0">Fixture page</h1>
  <p class="at" id="faint" style="left:20px;top:100px;margin:0;color:#aaa">Faint words here</p>
  <div class="at" id="clip" style="left:20px;top:200px;width:120px;height:24px;overflow:hidden;white-space:nowrap">These words are cut</div>
  <button class="at" id="under" style="left:20px;top:300px;width:120px;height:40px">Under</button>
  <a class="at" id="over" href="/x" style="left:30px;top:290px;width:120px;height:60px;background:#eee">Over</a>
  <div class="at" id="wide" style="left:0;top:500px;width:900px;height:30px;background:#def">Wide band</div>
  <a class="at" id="small1" href="/a" style="left:20px;top:600px;width:12px;height:12px;font-size:10px;line-height:12px">a</a>
  <a class="at" id="small2" href="/b" style="left:34px;top:600px;width:12px;height:12px;font-size:10px;line-height:12px">b</a>
  <p class="at" id="low" style="left:20px;top:1300px;margin:0;color:#bbb">Faint and far down</p>`);

const CLEAN = page(`
  <h1 class="at" style="left:20px;top:10px;margin:0">Fixture page</h1>
  <p class="at" style="left:20px;top:100px;margin:0">Plain words here</p>
  <div class="at" style="left:20px;top:200px;width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">These words end in an ellipsis on purpose</div>
  <button class="at" style="left:20px;top:300px;width:120px;height:40px">Alone</button>
  <a class="at" href="/x" style="left:20px;top:360px;height:40px">Also alone</a>
  <div class="at" style="left:0;top:500px;width:100%;height:30px;background:#def">Band</div>
  <div class="at" style="left:-9999px;top:0">For screen readers</div>`);

suite("where a problem is on the picture", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launchHeadlessBrowser({}); }, 30_000);
  afterAll(async () => { await browser?.close(); });

  async function look(html: string, imageAnswers?: Map<string, { status: number; type: string }>) {
    const p = await browser.newPage();
    await p.setContent(html, { waitUntil: "load" });
    const got = await collectPage(p, "https://fixture.test/", { capture: true, imageAnswers });
    await p.close();
    const shots = got.images.map(({ key, page: n, width, height, pageHeight }) => ({ key, page: n, width, height, pageHeight }));
    return { ...got, ...evidenceItems([got.read], shots, got.observation), checks: evaluateLayout([got.read]) };
  }

  const near = (got: { x: number; y: number; w: number; h: number } | undefined, want: number[], by = 4) => {
    expect(got).toBeDefined();
    [got!.x, got!.y, got!.w, got!.h].forEach((v, i) => expect(Math.abs(v - want[i]), `${JSON.stringify(got)} against ${want}`).toBeLessThanOrEqual(by));
  };

  it("outlines each fault within a few pixels, at the width it happens", async () => {
    const { items, images, checks, observation } = await look(FAULTS);
    expect(observation.stepErrors).toEqual({});
    expect(images.map((i) => i.width).sort((a, b) => a - b)).toEqual([390, 768, 1440]);
    const find = (key: string, id: string) => items.find((i) => i.checkKey === key && i.selector.includes(id));
    const on = (key: string, id: string, width: number) => find(key, id)?.marks.find((m) => m.shot === `0-${width}`);

    near(on("rendered_text_contrast", "faint", 1440), [20, 102, 122, 19]);
    near(on("rendered_text_contrast", "low", 390), [20, 1302, 132, 19]);
    near(on("rendered_text_not_cut_off", "clip", 1440), [20, 200, 120, 24]);
    near(on("rendered_controls_not_covered", "under", 768), [20, 300, 120, 40]);
    near(on("touch_target_size", "small1", 390), [20, 600, 12, 12]);
    // 900px of band sticks out of a phone and a tablet, and fits a desktop.
    expect(find("rendered_no_sideways_scroll", "wide")?.marks.map((m) => m.shot).sort()).toEqual(["0-390", "0-768"]);
    expect(find("rendered_no_sideways_scroll", "wide")?.value).toContain("sticks out 510px at 390px wide");
    expect(Object.fromEntries(checks.map((c) => [c.checkKey, c.status]))).toMatchObject({ rendered_no_sideways_scroll: "FAIL", rendered_text_not_cut_off: "WARN", rendered_controls_not_covered: "WARN" });

    // The picture itself: the band's colour where the box says the band is, and not above it.
    const shot = images.find((i) => i.key === "0-1440")!;
    const { data, info } = await sharp(shot.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const blue = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return data[i + 2] - data[i]; };
    expect(blue(700, 515)).toBeGreaterThan(20);
    expect(blue(700, 480)).toBeLessThan(8);
  }, 60_000);

  it("outlines nothing on the same page put right", async () => {
    const { items, checks } = await look(CLEAN);
    expect(items).toEqual([]);
    expect(checks.filter((c) => c.status === "FAIL" || c.status === "WARN")).toEqual([]);
  }, 60_000);

  it("does not report faint colours that something drawn on top has changed", async () => {
    // As on stripe.com: the styles say pale text on white, the blend paints it dark.
    const { read } = await look(page(`<h1 class="at" style="left:20px;top:10px;margin:0">T</h1>
      <p class="at" id="blend" style="left:20px;top:100px;margin:0;font-size:40px;line-height:48px;color:#ccc">Blended words</p>
      <div class="at" style="left:0;top:80px;width:600px;height:90px;background:#334;mix-blend-mode:multiply;pointer-events:none"></div>`));
    for (const w of read.widths) expect(contrastFailures(w.contrast?.samples ?? []).failures).toEqual([]);
  }, 60_000);

  it("leaves a folded-away panel alone: its link has a size, but nobody can reach it", async () => {
    const { items } = await look(page(`<h1>T</h1><p>Enough words here to count as a real page.</p><button style="height:44px;width:200px;display:block">Open the story</button><div style="height:0;overflow:hidden"><a href="/story" style="display:block;height:20px;width:100px">Read it</a></div><a href="/next" style="display:block;height:44px;width:200px">Next</a>`));
    expect(items.map((i) => `${i.checkKey} ${i.text}`)).toEqual([]);
  }, 60_000);

  it("takes the caret in a text field as showing focus, and a silent button as not", async () => {
    const { items } = await look(page(`<h1>T</h1><p>Enough words here to count as a real page.</p><label>Email <input type="email" id="mail"></label><button id="quiet">Go</button>`, "input,button{outline:none;min-height:40px;min-width:60px}"));
    const quiet = items.filter((i) => i.checkKey === "rendered_focus_visible").map((i) => i.selector);
    expect(quiet).toHaveLength(1);
    expect(quiet[0]).toContain("quiet");
  }, 60_000);

  it("counts a picture as broken only when a visitor would miss it too", async () => {
    const html = page(`<h1>T</h1><img src="https://img.test/gone.png" width="80" height="60" alt="Gone"><img src="https://img.test/refused.png" width="80" height="60" alt="Refused">`);
    const { checks, items } = await look(html, new Map([["https://img.test/gone.png", { status: 404, type: "text/html" }], ["https://img.test/refused.png", { status: 403, type: "" }]]));
    const row = checks.find((c) => c.checkKey === "rendered_images_load")!;
    expect(row.status).toBe("WARN");
    expect(row.detail).toContain("gone.png");
    expect(row.detail).not.toContain("refused.png");
    expect(items.filter((i) => i.checkKey === "rendered_images_load")).toHaveLength(1);
  }, 60_000);
});
