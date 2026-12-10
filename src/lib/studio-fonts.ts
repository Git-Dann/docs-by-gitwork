// Studio — runtime brand-font loader. Turns a client's brand font families into real, awaited
// web-font faces so Studio renders (and EXPORTS) the actual typeface rather than a lookalike.
//
// It fetches the same-origin /api/studio/webfont stylesheet (woff2 inlined as data URIs), injects it
// once, then waits for the faces via document.fonts.load so a subsequent `await document.fonts.ready`
// in an exporter is guaranteed to include them. Each unique family set loads once and is shared, so
// the on-screen preview and every export await the same promise.

export interface FontLoadSpec {
  family: string; // e.g. "Poppins"
  weights: number[]; // e.g. [400, 600, 700]
}

const inflight = new Map<string, Promise<void>>();

function specKey(specs: FontLoadSpec[]): string {
  return specs
    .map((s) => `${s.family.toLowerCase()}:${[...s.weights].sort((a, b) => a - b).join(",")}`)
    .sort()
    .join("|");
}

async function load(specs: FontLoadSpec[]): Promise<void> {
  if (typeof document === "undefined") return;
  const qs = specs.map((s) => `f=${encodeURIComponent(s.family)}:${s.weights.join(",")}`).join("&");
  let css = "";
  try {
    const res = await fetch(`/api/studio/webfont?${qs}`);
    css = await res.text();
  } catch {
    return; // network failure → degrade to the fallback font
  }
  // Empty / comment-only response means the proxy found nothing (proprietary font) — fall back.
  if (!css.includes("@font-face")) return;

  const style = document.createElement("style");
  style.dataset.studioFonts = specKey(specs);
  style.textContent = css;
  document.head.appendChild(style);

  // Actually kick off loading each face so document.fonts.ready will include them.
  await Promise.all(
    specs.flatMap((s) => s.weights.map((w) => document.fonts.load(`${w} 16px "${s.family}"`).catch(() => null))),
  );
}

/** Ensure the given brand font families are loaded. Safe to call repeatedly / concurrently. */
export function ensureBrandFonts(specs: FontLoadSpec[] | undefined): Promise<void> {
  if (!specs || !specs.length) return Promise.resolve();
  const key = specKey(specs);
  let p = inflight.get(key);
  if (!p) {
    p = load(specs);
    inflight.set(key, p);
  }
  return p;
}
