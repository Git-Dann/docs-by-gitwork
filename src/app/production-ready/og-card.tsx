import { ImageResponse } from "next/og";
import { loadFont } from "@/lib/og/fonts";
import { SIZE } from "@/lib/og/constants";
import { GITWORK } from "@/lib/gitwork";
import { CTA, HERO } from "./content";

/**
 * The share image for /production-ready (opengraph-image.tsx and twitter-image.tsx both
 * render this). In the page's own Gitwork palette — cream, ink, one purple — rather than the
 * Foundry card the in-app pages use, because this is a Gitwork page and the preview should
 * look like the thing it links to. Static: prerendered at build.
 *
 * Satori renders it: no `gap`, explicit font families, flex everywhere.
 */
const PAPER = "#F2EDE4";
const INK = "#1A1A1E";
const MUTED = "#6B6B6B";
const ACCENT = "#6B52FF";

export const OG_ALT = `${HERO.h1Lead} ${HERO.h1Question} ${CTA.bookLong} with Gitwork.`;

export async function renderProductionReadyCard(): Promise<ImageResponse> {
  const [display, mono] = await Promise.all([loadFont("Fraunces", 700), loadFont("JetBrains Mono", 600)]);
  const fonts = [
    display && { name: "Fraunces", data: display, weight: 700 as const, style: "normal" as const },
    mono && { name: "JetBrains Mono", data: mono, weight: 600 as const, style: "normal" as const },
  ].filter(Boolean) as { name: string; data: ArrayBuffer; weight: 700 | 600; style: "normal" }[];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between",
          padding: "72px 80px", background: PAPER, color: INK, fontFamily: "Fraunces, Georgia, serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 700, letterSpacing: "-0.02em" }}>
            Gitwork<span style={{ color: ACCENT }}>.</span>
          </div>
          <div style={{ display: "flex", fontFamily: "JetBrains Mono, monospace", fontSize: 20, letterSpacing: 3, textTransform: "uppercase", color: ACCENT }}>
            Production-readiness audit
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.03em" }}>
            {HERO.h1Lead}
          </div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.03em", color: ACCENT }}>
            {HERO.h1Question}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", fontFamily: "JetBrains Mono, monospace", fontSize: 20, letterSpacing: 2, textTransform: "uppercase", color: MUTED }}>
          <div style={{ display: "flex" }}>Free scan · then book an audit</div>
          <div style={{ display: "flex" }}>{GITWORK.website}</div>
        </div>
      </div>
    ),
    { ...SIZE, fonts: fonts.length ? fonts : undefined },
  );
}
