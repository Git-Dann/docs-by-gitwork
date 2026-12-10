// Studio — same-origin logo/image proxy. A client's design-system logo can be a remote URL, which
// html-to-image can't composite into an export without tainting the canvas (and silently dropping
// it). This streams the remote image back SAME-ORIGIN so it rasterises cleanly. It reuses the vetted
// image path (fetchForgeImage): the shared SSRF guard (fetchScannableUrl), a content-type check, a
// magic-byte sniff, and a size cap — so only a real PNG/JPEG/GIF/WebP from a public host comes back.
//
// requireAuthedUser'd (Studio is internal). Raster only by design — an SVG logo isn't proxied (it
// falls back to no logo), because the guard refuses non-raster bytes.

import { NextResponse } from "next/server";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { fetchForgeImage } from "@/server/forge-images";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAuthedUser(req);
    const url = new URL(req.url).searchParams.get("url");
    if (!url) return new NextResponse(null, { status: 400 });
    const { bytes, mime } = await fetchForgeImage(url);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { "content-type": mime, "cache-control": "public, max-age=86400" },
    });
  } catch {
    // SSRF-refused, not an image, unreachable, too big → just 404 so the <img> falls back cleanly.
    return new NextResponse(null, { status: 404 });
  }
}
