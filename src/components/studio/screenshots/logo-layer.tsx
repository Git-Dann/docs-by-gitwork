// A set-level brand-logo element composited into a scene — a faint watermark behind the content, or
// a prominent centred lockup. Positioned/sized relative to the canvas; opacity-controlled. The image
// is always a data: URI (resolved + export-safe upstream), so it rasterises cleanly in exports.

import type { LogoBg } from "./config";

export function LogoLayer({ image, logo, canvasW }: { image: string; logo: LogoBg; canvasW: number }) {
  const w = (logo.scale / 100) * canvasW;
  return (
    <div
      style={{
        position: "absolute",
        left: `${logo.xPct}%`,
        top: `${logo.yPct}%`,
        transform: "translate(-50%, -50%)",
        width: w,
        opacity: logo.opacity / 100,
        pointerEvents: "none",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt="" style={{ width: "100%", height: "auto", objectFit: "contain", display: "block" }} />
    </div>
  );
}
