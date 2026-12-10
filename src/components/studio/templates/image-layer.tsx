// A free image layer on a Social slide — the user's own photo/graphic, positioned over the branded
// editorial layout (behind the text). Centre-anchored at (xPct, yPct); width is a % of the artboard
// width; rotated + opacity-controlled. The image is a data URL (export-safe), so it rasterises.

import type { SlideImage } from "../config";

export function SlideImageLayer({ img, artboardW }: { img: SlideImage; artboardW: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: `${img.xPct}%`,
        top: `${img.yPct}%`,
        transform: `translate(-50%, -50%) rotate(${img.rotation}deg)`,
        width: (img.scale / 100) * artboardW,
        opacity: img.opacity / 100,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img.dataUrl} alt="" style={{ width: "100%", height: "auto", objectFit: "contain", display: "block" }} />
    </div>
  );
}
