"use client";

// Studio Canvas — a static, scaled thumbnail of a CanvasDoc, built from the same renderer the stage
// and export use (layer-view.tsx). No image capture: the artboard is drawn at true size and scaled
// to the card width with a CSS transform, so previews stay crisp and cost nothing to store.

import { useLayoutEffect, useRef, useState } from "react";
import { resolveFill } from "../screenshots/config";
import { LayerVisual, layerFrameStyle } from "./layer-view";
import { sizeById, type CanvasDoc } from "./model";

export function TemplatePreview({ doc }: { doc: CanvasDoc }) {
  const size = sizeById(doc.sizeId);
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = w ? w / size.w : 0;
  return (
    <div ref={ref} className="relative w-full overflow-hidden bg-[var(--surface-1)]" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
      {scale > 0 ? (
        <div
          aria-hidden="true"
          style={{ position: "absolute", top: 0, left: 0, width: size.w, height: size.h, transform: `scale(${scale})`, transformOrigin: "top left", ...resolveFill(doc.background) }}
        >
          {doc.layers.map((l) => (
            <div key={l.id} style={layerFrameStyle(l)}>
              <LayerVisual layer={l} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
