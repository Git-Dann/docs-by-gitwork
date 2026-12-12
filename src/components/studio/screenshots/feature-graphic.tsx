// Google Play feature graphic (1024×500, no device frame) — background + optional contained
// artwork/logo (the scene's uploaded image) + the scene's text layers on top.

import { Background } from "./background";
import { LogoLayer } from "./logo-layer";
import { TextLayer } from "./text-layer";
import type { BackgroundTheme, LogoBg, Scene } from "./config";

export function FeatureGraphic({
  size,
  background,
  scene,
  u,
  logo,
  logoImage,
  editingTextId,
  onCommitText,
}: {
  size: { w: number; h: number };
  background: BackgroundTheme;
  scene: Scene;
  u: number;
  logo?: LogoBg | null;
  logoImage?: string | null;
  editingTextId?: string | null;
  onCommitText?: (textId: string, text: string | null) => void;
}) {
  return (
    <div style={{ position: "relative", width: size.w, height: size.h, overflow: "hidden" }}>
      <Background theme={background} />
      {logo && logoImage ? <LogoLayer image={logoImage} logo={logo} canvasW={size.w} /> : null}
      {scene.screenImage ? (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: size.h * 0.12 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={scene.screenImage} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block" }} />
        </div>
      ) : null}
      {scene.texts.map((t) => (
        <TextLayer key={t.id} layer={t} u={u} editing={editingTextId === t.id} onCommit={(text) => onCommitText?.(t.id, text)} />
      ))}
    </div>
  );
}
