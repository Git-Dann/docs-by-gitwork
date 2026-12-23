// Studio — same-origin logo/image proxy. A client's design-system logo can be a remote URL, which
// html-to-image can't composite into an export without tainting the canvas (and silently dropping
// it). This streams the remote image back SAME-ORIGIN so it rasterises cleanly.
//
// The fetch goes through the shared SSRF guard (fetchScannableUrl). Raster bytes are verified by a
// magic-byte sniff; SVG is accepted too (logos are often SVG) but SANITISED — <script>, event
// handlers, <foreignObject> and javascript: URLs are stripped — even though an <img>-loaded SVG
// can't run script, as defence in depth. requireAuthedUser'd (Studio is internal).

import { NextResponse } from "next/server";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { fetchScannableUrl } from "@/server/pulse-lite/url-guard";
import { MAX_IMAGE_BYTES, sniffImage } from "@/lib/forge-import/images";

export const dynamic = "force-dynamic";

// §430: the regex sanitiser below misses many SVG script vectors, and this route serves
// same-origin, so opening a proxied SVG directly in a tab could run script as Foundry. Every
// proxied response therefore carries a locked-down CSP (no script, sandboxed document) and
// nosniff. A CSP on an image response has no effect on <img> rendering or on html-to-image's
// fetch-to-data-URL export, so Studio is unaffected. The sanitiser stays as defence in depth.
const PROXY_SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
  "x-content-type-options": "nosniff",
};

async function readCapped(res: Response): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// Repeated until nothing changes, so a removal can't splice a new `<script>` together, and end
// tags are matched as browsers read them (`</script >`, `</script foo>`) (§435). Still defence in
// depth only: the CSP above is what stops script.
function sanitizeSvg(svg: string): string {
  let out = svg;
  let prev: string;
  do {
    prev = out;
    out = out
      .replace(/<(?:script|foreignObject)\b[^>]*\/>/gi, "")
      .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, "")
      .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\b[^>]*>/gi, "")
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "") // onload, onclick, …
      .replace(/(href|xlink:href)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "");
  } while (out !== prev);
  return out;
}

export async function GET(req: Request) {
  try {
    await requireAuthedUser(req);
    const url = new URL(req.url).searchParams.get("url");
    if (!url) return new NextResponse(null, { status: 400 });

    const res = await fetchScannableUrl(url, { headers: { accept: "image/*" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return new NextResponse(null, { status: 404 });
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const buf = await readCapped(res);

    // SVG — by content-type or by sniffing the opening tag.
    if (contentType.includes("svg") || /^\s*(<\?xml|<svg[\s>])/i.test(buf.subarray(0, 200).toString("utf8"))) {
      const text = buf.toString("utf8");
      if (!/<svg[\s>]/i.test(text)) return new NextResponse(null, { status: 415 });
      return new NextResponse(sanitizeSvg(text), {
        status: 200,
        headers: {
          "content-type": "image/svg+xml; charset=utf-8",
          "cache-control": "public, max-age=86400",
          ...PROXY_SECURITY_HEADERS,
        },
      });
    }

    // Raster — must sniff as a real PNG/JPEG/GIF/WebP.
    const mime = sniffImage(buf);
    if (!mime) return new NextResponse(null, { status: 415 });
    const body = new ArrayBuffer(buf.byteLength);
    new Uint8Array(body).set(buf);
    return new NextResponse(body, {
      status: 200,
      headers: { "content-type": mime, "cache-control": "public, max-age=86400", ...PROXY_SECURITY_HEADERS },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
