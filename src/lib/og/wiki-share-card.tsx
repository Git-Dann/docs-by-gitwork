/* eslint-disable @next/next/no-img-element */
/**
 * A wiki link's share image (src/app/wiki/[slug]/[token]/share-image, CLAUDE.md §240): the client
 * and page in the header, the page's headline large ("v2.0.5"), its facts as chips and, for a
 * release, a progress bar. Drawn by Satori, so: explicit sizes on <img>, no `gap`, every font
 * declared. Pure, so it can be rendered and checked without a database.
 */
import { MONO_FAMILY, SERIF_FAMILY } from "./fonts";
import type { WikiSharePreview } from "@/lib/wiki-share-preview";

const BG = "#F6F1E7";
const INK = "#0E0E10";
const MUTED = "#5B5849";
const RULE = "rgba(14,14,16,0.12)";
const TRACK = "#E7DFCF";

/** Long titles step down so they stay on one or two lines. */
const titleSize = (t: string) => (t.length <= 10 ? 128 : t.length <= 18 ? 108 : t.length <= 30 ? 88 : 68);

const caps = { fontFamily: MONO_FAMILY, fontWeight: 600, textTransform: "uppercase", letterSpacing: 3 } as const;

export function WikiShareCard({ preview, logoDataUri }: { preview: WikiSharePreview; logoDataUri: string | null }) {
  const { clientName, sectionLabel, section, kicker, title, subtitle, facts, progress } = preview;
  const pct = progress === null ? null : Math.max(0, Math.min(1, progress));
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: BG,
        color: INK,
        padding: "56px 72px",
        fontFamily: SERIF_FAMILY,
      }}
    >
      {/* Header: Foundry, then the client and the page the link opens on. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 28, borderBottom: `2px solid ${RULE}` }}>
        {logoDataUri ? (
          <img src={logoDataUri} alt="Foundry by Gitwork" width={199} height={52} style={{ width: 199, height: 52 }} />
        ) : (
          <div style={{ display: "flex", fontSize: 40 }}>Foundry</div>
        )}
        <div style={{ display: "flex", alignItems: "center", ...caps, fontSize: 22, color: MUTED }}>
          <div style={{ display: "flex", color: INK }}>{clientName}</div>
          <div style={{ display: "flex", margin: "0 14px" }}>{"//"}</div>
          <div style={{ display: "flex" }}>{section ? sectionLabel : "Wiki"}</div>
        </div>
      </div>

      {/* The headline. */}
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", paddingBottom: 18 }}>
        {kicker ? <div style={{ display: "flex", ...caps, fontSize: 24, color: MUTED, marginBottom: 10 }}>{kicker}</div> : null}
        <div style={{ display: "flex", fontSize: titleSize(title), lineHeight: 1.0, letterSpacing: "-0.02em" }}>{title}</div>
        {subtitle ? (
          <div style={{ display: "flex", fontSize: 36, lineHeight: 1.2, color: MUTED, marginTop: 12, maxWidth: 1050 }}>{subtitle}</div>
        ) : null}
        {facts.length ? (
          <div style={{ display: "flex", marginTop: 26 }}>
            {facts.map((f, i) => (
              <div
                key={f}
                style={{
                  display: "flex",
                  ...caps,
                  fontSize: 22,
                  letterSpacing: 2,
                  padding: "12px 20px",
                  borderRadius: 999,
                  marginRight: 14,
                  background: i === 0 ? INK : "transparent",
                  color: i === 0 ? BG : INK,
                  border: `2px solid ${INK}`,
                }}
              >
                {f}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* A release's progress, then where the link goes. */}
      {pct !== null ? (
        <div style={{ display: "flex", height: 14, borderRadius: 999, background: TRACK, marginBottom: 26 }} data-progress={Math.round(pct * 100)}>
          <div style={{ display: "flex", width: `${Math.round(pct * 100)}%`, minWidth: pct > 0 ? 14 : 0, height: 14, borderRadius: 999, background: INK }} />
        </div>
      ) : null}
      <div style={{ display: "flex", justifyContent: "space-between", ...caps, fontSize: 18, letterSpacing: 2, color: MUTED }}>
        <div style={{ display: "flex" }}>foundry.gitwork.co.uk</div>
        <div style={{ display: "flex" }}>Client wiki · sign in to open</div>
      </div>
    </div>
  );
}
