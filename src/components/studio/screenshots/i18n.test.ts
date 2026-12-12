import { describe, expect, it } from "vitest";
import { DEFAULT_SCREENSHOT_STATE, newScene, newTextLayer } from "./config";
import { languageLabel, localize, localizePatch, missingTranslations, textOf } from "./i18n";

const layer = newTextLayer("text-top", { text: "Ship faster", i18n: { "de-DE": "Schneller liefern", "fr-FR": "  " } });

describe("screenshot languages", () => {
  it("shows a translation, falling back to the default when there is none", () => {
    expect(textOf(layer, "")).toBe("Ship faster");
    expect(textOf(layer, "de-DE")).toBe("Schneller liefern");
    expect(textOf(layer, "fr-FR")).toBe("Ship faster");
    expect(textOf(layer, "ja")).toBe("Ship faster");
  });

  it("sends a change of words to the translation and everything else to the layer", () => {
    expect(localizePatch(layer, "", { text: "New" })).toEqual({ text: "New" });
    expect(localizePatch(layer, "de-DE", { text: "Neu", sizePx: 80 })).toEqual({ sizePx: 80, i18n: { "de-DE": "Neu", "fr-FR": "  " } });
    expect(localizePatch(layer, "de-DE", { xPct: 40 })).toEqual({ xPct: 40 });
  });

  it("localizes the whole design and lists what is still untranslated", () => {
    const sc1 = { ...newScene("text-top"), texts: [layer] };
    const sc2 = newScene("text-top");
    const state = { ...DEFAULT_SCREENSHOT_STATE, scenes: [sc1, sc2] };
    expect(localize(state, "de-DE").scenes[0].texts[0].text).toBe("Schneller liefern");
    expect(localize(state, "")).toBe(state);
    expect(missingTranslations(state, "de-DE")).toEqual(["Scene 2"]);
    expect(missingTranslations(state, "fr-FR")).toEqual(["Scene 1", "Scene 2"]);
    expect(languageLabel("de-DE")).toBe("German");
    expect(languageLabel("")).toBe("Default");
  });
});
