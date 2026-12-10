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

function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "") // onload, onclick, …
    .replace(/(href|xlink:href)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, "");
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
        headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=86400" },
      });
    }

    // Raster — must sniff as a real PNG/JPEG/GIF/WebP.
    const mime = sniffImage(buf);
    if (!mime) return new NextResponse(null, { status: 415 });
    const body = new ArrayBuffer(buf.byteLength);
    new Uint8Array(body).set(buf);
    return new NextResponse(body, {
      status: 200,
      headers: { "content-type": mime, "cache-control": "public, max-age=86400" },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
