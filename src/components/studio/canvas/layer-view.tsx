"use client";

// Studio Canvas — pure layer renderer, split so one render serves three callers (the interactive
// stage, the inline text editor, and the export node): `layerFrameStyle` is the absolute
// position/size/rotation/opacity frame; `LayerVisual` is the frame-filling content with no
// positioning of its own. The stage wraps the visual in a frame div that also carries the pointer
// handler, so the pointer target, the on-screen pixels and the exported pixels are the same element.

import type { CSSProperties, Ref } from "react";
import { resolveFill } from "../screenshots/config";
import { frameTransform, highlightStyle, visibleLayers } from "./tools";
import { fontStack, imageFilter, imageLook, sizeById, type CanvasDoc, type Layer, type TextLayer } from "./model";

export function layerFrameStyle(layer: Layer): CSSProperties {
  return {
    position: "absolute",
    left: layer.x,
    top: layer.y,
    width: layer.w,
    height: layer.h,
    transform: frameTransform(layer),
    transformOrigin: "center center",
    opacity: layer.opacity / 100,
  };
}

/** The text styles for a text layer (shared by the static render and the inline editor). */
export function textStyle(layer: TextLayer): CSSProperties {
  return {
    fontFamily: fontStack(layer.font),
    fontSize: layer.sizePx,
    fontWeight: layer.weight,
    color: layer.color,
    textAlign: layer.align,
    lineHeight: layer.lineHeight,
    letterSpacing: `${layer.letterSpacing}em`,
    textTransform: layer.uppercase ? "uppercase" : "none",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    textShadow: layer.shadow ? "0 6px 24px rgba(0,0,0,0.35)" : undefined,
  };
}

export function LayerVisual({ layer }: { layer: Layer }) {
  if (layer.type === "text") {
    const hl = highlightStyle(layer);
    return (
      <div style={{ ...textStyle(layer), width: "100%", height: "100%", overflow: "visible" }}>
        {hl ? <span style={hl}>{layer.text}</span> : layer.text}
      </div>
    );
  }
  if (layer.type === "image") {
    const k = imageLook(layer);
    const origin = `${k.focusX}% ${k.focusY}%`;
    return (
      <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", borderRadius: k.mask === "circle" ? "50%" : layer.radius }}>
        {/* user-supplied image — next/image can't rasterise through html-to-image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={layer.src}
          alt=""
          draggable={false}
          style={{
            width: "100%",
            height: "100%",
            objectFit: layer.fit,
            objectPosition: origin,
            display: "block",
            transform: k.zoom !== 100 ? `scale(${k.zoom / 100})` : undefined,
            transformOrigin: origin,
            filter: imageFilter(layer),
          }}
        />
        {k.wash.opacity > 0 ? <div style={{ position: "absolute", inset: 0, backgroundColor: k.wash.color, opacity: k.wash.opacity / 100 }} /> : null}
      </div>
    );
  }
  const fill = resolveFill(layer.fill);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: fill.backgroundColor,
        backgroundImage: fill.backgroundImage,
        borderRadius: layer.shape === "ellipse" ? "50%" : layer.radius,
        border: layer.stroke.on ? `${layer.stroke.width}px solid ${layer.stroke.color}` : undefined,
      }}
    />
  );
}

/**
 * A whole design drawn at its true size with nothing interactive: the node "Download all sizes"
 * rasterises for each size, off-screen (§294).
 */
export function ArtboardView({ doc, nodeRef }: { doc: CanvasDoc; nodeRef?: Ref<HTMLDivElement> }) {
  const size = sizeById(doc.sizeId);
  return (
    <div ref={nodeRef} style={{ position: "relative", width: size.w, height: size.h, overflow: "hidden", ...resolveFill(doc.background) }}>
      {visibleLayers(doc.layers).map((layer) => (
        <div key={layer.id} style={layerFrameStyle(layer)}>
          <LayerVisual layer={layer} />
        </div>
      ))}
    </div>
  );
}
