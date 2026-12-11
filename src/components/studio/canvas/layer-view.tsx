"use client";

// Studio Canvas — pure layer renderer, split so one render serves three callers (the interactive
// stage, the inline text editor, and the export node): `layerFrameStyle` is the absolute
// position/size/rotation/opacity frame; `LayerVisual` is the frame-filling content with no
// positioning of its own. The stage wraps the visual in a frame div that also carries the pointer
// handler, so the pointer target, the on-screen pixels and the exported pixels are the same element.

import type { CSSProperties } from "react";
import { resolveFill } from "../screenshots/config";
import { fontStack, type Layer, type TextLayer } from "./model";

export function layerFrameStyle(layer: Layer): CSSProperties {
  return {
    position: "absolute",
    left: layer.x,
    top: layer.y,
    width: layer.w,
    height: layer.h,
    transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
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
    return <div style={{ ...textStyle(layer), width: "100%", height: "100%", overflow: "visible" }}>{layer.text}</div>;
  }
  if (layer.type === "image") {
    return (
      <div style={{ width: "100%", height: "100%", overflow: "hidden", borderRadius: layer.radius }}>
        {/* user-supplied image — next/image can't rasterise through html-to-image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={layer.src} alt="" style={{ width: "100%", height: "100%", objectFit: layer.fit, display: "block" }} draggable={false} />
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
