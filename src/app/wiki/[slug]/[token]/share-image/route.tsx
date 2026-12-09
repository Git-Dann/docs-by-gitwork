/**
 * The image a pasted wiki link previews with (CLAUDE.md §240). A route rather than an
 * opengraph-image file because it reads `?section=`: a link to the Plan shows the next release,
 * not just the client's name. The page's metadata points here (`wikiShareImagePath`).
 */
import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { BrandedCard } from "@/lib/og/card";
import { SIZE } from "@/lib/og/constants";
import { loadOgFonts } from "@/lib/og/fonts";
import { loadFoundryLogo } from "@/lib/og/logo";
import { WikiShareCard } from "@/lib/og/wiki-share-card";
import { loadWikiSharePreview } from "@/server/wiki-share-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; token: string }> }) {
  const { token } = await params;
  const section = req.nextUrl.searchParams.get("section");
  const [preview, fonts, logo] = await Promise.all([
    loadWikiSharePreview(token, section).catch(() => null),
    loadOgFonts(),
    loadFoundryLogo(),
  ]);
  const options = {
    ...SIZE,
    fonts: fonts.length ? fonts : undefined,
    headers: { "Cache-Control": "private, max-age=300" },
  };
  if (!preview) {
    return new ImageResponse(<BrandedCard module="WIKI" title="Client wiki" bottomRight="foundry.gitwork.co.uk" logoDataUri={logo} />, options);
  }
  return new ImageResponse(<WikiShareCard preview={preview} logoDataUri={logo} />, options);
}
