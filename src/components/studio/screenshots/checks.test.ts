import { describe, expect, it } from "vitest";
import { storeChecks } from "./checks";
import { DEFAULT_SCREENSHOT_STATE, newScene, newTextLayer, type ScreenshotState } from "./config";

const PNG = "data:image/png;base64,AAAA";
function state(over: Partial<ScreenshotState> = {}): ScreenshotState {
  const s = { ...DEFAULT_SCREENSHOT_STATE, ...over };
  return { ...s, scenes: (over.scenes ?? s.scenes).map((sc) => ({ ...sc, screenImage: sc.screenImage ?? PNG })) };
}
const texts = (r: ReturnType<typeof storeChecks>) => r.map((c) => `${c.level}: ${c.text}`);

describe("storeChecks", () => {
  it("passes the default design once it has a screenshot", () => {
    expect(storeChecks(state())).toEqual([]);
  });

  it("flags too many shots for a store and too few for Google Play", () => {
    const many = Array.from({ length: 11 }, () => newScene("text-top"));
    expect(texts(storeChecks(state({ scenes: many }))).some((t) => t.startsWith("error: iPhone 6.9\": 11 screenshots"))).toBe(true);
    const play = storeChecks(state({ targets: ["play-phone"] }));
    expect(play.find((c) => c.level === "error")?.text).toMatch(/at least 2 phone screenshots/);
    expect(play.some((c) => /feature graphic/.test(c.text))).toBe(true);
    expect(storeChecks(state({ targets: ["play-phone", "play-feature"], scenes: [newScene("text-top"), newScene("text-top")] }))).toEqual([]);
  });

  it("flags a missing screenshot only where the layout shows one", () => {
    const blank = { ...DEFAULT_SCREENSHOT_STATE };
    expect(storeChecks(blank).map((c) => c.text)).toContain("Scene 1 has no app screenshot.");
    expect(storeChecks({ ...blank, targets: ["play-feature"] }).some((c) => /no app screenshot/.test(c.text))).toBe(false);
  });

  it("lists each language's untranslated scenes", () => {
    const sc = newScene("text-top");
    sc.texts = [newTextLayer("text-top", { text: "Hello", i18n: { "de-DE": "Hallo" } })];
    const r = storeChecks(state({ scenes: [sc, newScene("text-top")], languages: ["de-DE", "fr-FR"] }));
    expect(r.map((c) => c.text)).toEqual(expect.arrayContaining(["German: Scene 2 still shows the default headline.", "French: Scene 1, Scene 2 still show the default headline."]));
  });

  it("flags long, small, off-edge and low-contrast text", () => {
    const sc = newScene("text-top");
    sc.texts = [
      newTextLayer("text-top", { text: "x".repeat(70) }),
      newTextLayer("text-top", { text: "Tiny", sizePx: 30 }),
      newTextLayer("text-top", { text: "Edge of the world", xPct: 95, widthPct: 40 }),
      newTextLayer("text-top", { text: "Short", xPct: 80, widthPct: 82 }),
      newTextLayer("text-top", { text: "Faint", color: "#FFFFFF" }),
    ];
    const r = storeChecks(state({ scenes: [sc], background: { fill: { kind: "solid", color: "#F5F5F5" } } }));
    const t = r.map((c) => c.text).join("\n");
    expect(t).toMatch(/is long for a store thumbnail/);
    expect(t).toMatch(/text at 30px/);
    expect(t).toMatch(/"Edge of the world" runs off the edge/);
    expect(t).not.toMatch(/"Short" runs off/);
    expect(t).toMatch(/"Faint" is hard to read/);
  });
});
