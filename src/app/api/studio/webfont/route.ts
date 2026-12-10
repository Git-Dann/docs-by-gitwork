// Studio — same-origin web-font proxy. Given one or more brand font families (from a client's
// design system), it fetches the matching Google Fonts faces and returns a SELF-CONTAINED CSS
// stylesheet with each woff2 inlined as a `data:` URI. Studio injects this stylesheet so a client's
// real brand typeface renders on screen AND embeds cleanly in html-to-image exports — with zero
// cross-origin fetch at render time (which is what otherwise taints/breaks the rasterised export).
//
// Why a proxy and not a direct <link> to fonts.googleapis.com: html-to-image inlines fonts by
// re-fetching the stylesheet + files at export time; a cross-origin font there is flaky and can
// silently drop. Serving the faces same-origin, already inlined, removes that failure entirely.

import { NextResponse } from "next/server";
import { requireAuthedUser } from "@/server/auth/effective-user";

export const dynamic = "force-dynamic";

const GOOGLE_CSS = "https://fonts.googleapis.com/css2";
// A modern UA makes Google return woff2 (its best format) rather than legacy ttf.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FAMILY_RE = /^[A-Za-z0-9 ]{1,50}$/; // letters/digits/space only — blocks injection + SSRF via the family name
const MAX_FAMILIES = 4;
const MAX_WEIGHTS = 6;

function emptyCss(reason: string): NextResponse {
  // 200 + empty CSS so the client degrades gracefully to its fallback font.
  return new NextResponse(`/* studio webfont: ${reason} */\n`, {
    status: 200,
    headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=86400" },
  });
}

/** Parse ?f=Family%20Name:400,600,700 (repeatable) into validated specs. */
function parseFamilies(params: URLSearchParams): { family: string; weights: number[] }[] {
  const out: { family: string; weights: number[] }[] = [];
  for (const raw of params.getAll("f").slice(0, MAX_FAMILIES)) {
    const [namePart, weightPart] = raw.split(":");
    const family = (namePart ?? "").trim();
    if (!FAMILY_RE.test(family)) continue;
    const weights = (weightPart ?? "")
      .split(",")
      .map((w) => parseInt(w.trim(), 10))
      .filter((w) => Number.isFinite(w) && w >= 100 && w <= 900)
      .slice(0, MAX_WEIGHTS);
    out.push({ family, weights: weights.length ? [...new Set(weights)].sort((a, b) => a - b) : [400, 600, 700] });
  }
  // De-dupe families (case-insensitive).
  const seen = new Set<string>();
  return out.filter((s) => {
    const k = s.family.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Keep only the Latin / Latin-Extended subsets — enough for brand copy, and keeps the payload small
// (Google ships a @font-face per subset per weight). An empty range or one covering basic Latin wins.
function isLatinFace(unicodeRange: string): boolean {
  if (!unicodeRange) return true;
  return /U\+0{2,3}0?-|U\+0000|U\+0100|U\+0131|U\+0152/i.test(unicodeRange);
}

export async function GET(req: Request) {
  try {
    // Internal-only utility: identify the caller (Studio is an authed, admin-gated surface). It
    // authorises nothing beyond "is a signed-in user" — it only serves public Google-font bytes.
    await requireAuthedUser(req);
    const url = new URL(req.url);
    const specs = parseFamilies(url.searchParams);
    if (!specs.length) return emptyCss("no valid families");

    const familyParams = specs
      .map((s) => `family=${s.family.replace(/ /g, "+")}:wght@${s.weights.join(";")}`)
      .join("&");
    const cssUrl = `${GOOGLE_CSS}?${familyParams}&display=swap`;

    const cssRes = await fetch(cssUrl, { headers: { "user-agent": UA } });
    if (!cssRes.ok) return emptyCss(`google css ${cssRes.status}`);
    const css = await cssRes.text();

    const blockRe = /@font-face\s*\{([^}]+)\}/g;
    const familyRe = /font-family:\s*['"]([^'"]+)['"]/;
    const weightRe = /font-weight:\s*(\d+)/;
    const styleRe = /font-style:\s*(\w+)/;
    const unicodeRe = /unicode-range:\s*([^;]+)/;
    const urlRe = /url\((https:\/\/[^)]+\.woff2)\)/;

    const out: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(css)) !== null) {
      const block = m[1];
      const fam = familyRe.exec(block)?.[1];
      const woff2 = urlRe.exec(block)?.[1];
      if (!fam || !woff2) continue;
      const unicodeRange = unicodeRe.exec(block)?.[1]?.trim() ?? "";
      if (!isLatinFace(unicodeRange)) continue;

      // SSRF guard: only ever fetch Google's own font CDN.
      let host = "";
      try {
        host = new URL(woff2).host;
      } catch {
        continue;
      }
      if (host !== "fonts.gstatic.com") continue;

      const fontRes = await fetch(woff2);
      if (!fontRes.ok) continue;
      const buf = Buffer.from(await fontRes.arrayBuffer());
      const dataUri = `data:font/woff2;base64,${buf.toString("base64")}`;

      const weight = weightRe.exec(block)?.[1] ?? "400";
      const style = styleRe.exec(block)?.[1] ?? "normal";
      out.push(
        `@font-face{font-family:'${fam}';font-style:${style};font-weight:${weight};font-display:swap;` +
          `src:url(${dataUri}) format('woff2');` +
          (unicodeRange ? `unicode-range:${unicodeRange};` : "") +
          `}`,
      );
    }

    if (!out.length) return emptyCss("no faces");
    return new NextResponse(out.join("\n"), {
      status: 200,
      headers: {
        "content-type": "text/css; charset=utf-8",
        // Deterministic per family set → cache hard.
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return emptyCss("error");
  }
}
