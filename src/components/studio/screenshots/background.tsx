// Full-bleed background layer for a scene — solid or gradient, resolved to CSS via resolveFill.

import { resolveFill, type BackgroundTheme } from "./config";

/** `span` stretches the fill across `count` scenes side by side and shows this scene's slice. */
export function Background({ theme, span }: { theme: BackgroundTheme; span?: { index: number; count: number } }) {
  const css = resolveFill(theme.fill);
  const wide = span && span.count > 1;
  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: wide ? `${-span.index * 100}%` : 0,
        width: wide ? `${span.count * 100}%` : "100%",
        backgroundColor: css.backgroundColor,
        backgroundImage: css.backgroundImage,
      }}
    />
  );
}
