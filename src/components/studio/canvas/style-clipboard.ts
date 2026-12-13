// Studio Canvas — the copied style (§330), kept in localStorage so it survives a reload and can be
// pasted onto a layer of another design or slide. One style at a time, as in Figma.

import { parseStyle, styleOf, type CopiedStyle } from "./tools";
import type { Layer } from "./model";

const KEY = "gitwork.studio.canvas.style.v1";

export function copyStyle(l: Layer): CopiedStyle {
  const s = styleOf(l);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the copy just isn't kept */
  }
  return s;
}

export function readCopiedStyle(): CopiedStyle | null {
  try {
    return parseStyle(window.localStorage.getItem(KEY));
  } catch {
    return null;
  }
}
