// Studio — App Screenshots in more than one language (§299). Each headline keeps its default copy
// in `text` and its translations in `i18n[code]`; the design (layout, colours, sizes) is shared.
// Pure, so it is tested. Right-to-left languages are left out until the text layer handles them.

import type { ScreenshotState, TextLayer } from "./config";

/** App Store Connect locale codes; Google Play accepts the same set. */
export const STORE_LANGUAGES: { code: string; label: string }[] = [
  { code: "en-GB", label: "English (UK)" },
  { code: "en-US", label: "English (US)" },
  { code: "de-DE", label: "German" },
  { code: "fr-FR", label: "French" },
  { code: "es-ES", label: "Spanish (Spain)" },
  { code: "es-MX", label: "Spanish (Mexico)" },
  { code: "it", label: "Italian" },
  { code: "nl-NL", label: "Dutch" },
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "pt-PT", label: "Portuguese (Portugal)" },
  { code: "sv", label: "Swedish" },
  { code: "da", label: "Danish" },
  { code: "no", label: "Norwegian" },
  { code: "fi", label: "Finnish" },
  { code: "pl", label: "Polish" },
  { code: "tr", label: "Turkish" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh-Hans", label: "Chinese (Simplified)" },
  { code: "zh-Hant", label: "Chinese (Traditional)" },
];

export function languageLabel(code: string): string {
  return code ? STORE_LANGUAGES.find((l) => l.code === code)?.label ?? code : "Default";
}

/** The copy to show in `lang`: its translation, or the default when there isn't one yet. */
export function textOf(t: TextLayer, lang: string): string {
  const tr = lang ? t.i18n?.[lang] : undefined;
  return tr && tr.trim() ? tr : t.text;
}

/** The design as it reads in `lang`: every headline swapped for its translation. */
export function localize(state: ScreenshotState, lang: string): ScreenshotState {
  if (!lang) return state;
  return { ...state, scenes: state.scenes.map((sc) => ({ ...sc, texts: sc.texts.map((t) => ({ ...t, text: textOf(t, lang) })) })) };
}

/** An edit made while `lang` is showing: a change of words goes to the translation, the rest to the layer. */
export function localizePatch(layer: TextLayer, lang: string, p: Partial<TextLayer>): Partial<TextLayer> {
  if (!lang || p.text === undefined) return p;
  const { text, ...rest } = p;
  return { ...rest, i18n: { ...(layer.i18n ?? {}), [lang]: text } };
}

/** Headlines with no copy of their own in `lang`, as "Scene N" labels. */
export function missingTranslations(state: ScreenshotState, lang: string): string[] {
  if (!lang) return [];
  const out: string[] = [];
  state.scenes.forEach((sc, i) => {
    if (sc.texts.some((t) => t.text.trim() && !t.i18n?.[lang]?.trim())) out.push(`Scene ${i + 1}`);
  });
  return out;
}
