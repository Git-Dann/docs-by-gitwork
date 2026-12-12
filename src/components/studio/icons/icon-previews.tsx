// Studio — App Icons previews beyond the bare shapes (§297): the icon on a home screen among
// other apps, at the small sizes it is really seen at, and Android's safe zone. Preview only;
// the export is unchanged by any of it.

import { ShapePreview } from "./shape-preview";
import { ANDROID_SAFE_IN_VISIBLE, type Fill, type ShapeId } from "./config";

export interface IconLook {
  fill: Fill;
  image: string | null;
  fgScale: number;
  imageFilter?: string;
  grayscale?: boolean;
}

const WALLPAPER = {
  light: "linear-gradient(160deg, #6F86B8 0%, #9583B8 55%, #C2968C 100%)",
  dark: "linear-gradient(160deg, #1B2236 0%, #0B0E16 60%, #1A1426 100%)",
};

/** The icon in the top-left of a home screen, among neutral placeholder apps. */
export function HomeScreenPreview({ look, appName, dark, shape = "squircle" }: { look: IconLook; appName: string; dark: boolean; shape?: ShapeId }) {
  const icon = 52;
  const label = dark ? "rgba(255,255,255,0.92)" : "#FFFFFF";
  const placeholder = dark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.3)";
  return (
    <div className="w-[300px] rounded-[30px] p-5" style={{ background: dark ? WALLPAPER.dark : WALLPAPER.light }}>
      <div className="grid grid-cols-4 gap-x-3 gap-y-3">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col items-center gap-1.5">
            {i === 0 ? (
              <ShapePreview size={icon} shape={shape} {...look} />
            ) : (
              <div style={{ width: icon, height: icon, borderRadius: icon * 0.225, background: placeholder }} />
            )}
            {i === 0 ? (
              <span className="max-w-[64px] truncate text-[11px] font-medium" style={{ color: label, textShadow: "0 1px 2px rgba(0,0,0,0.35)" }}>
                {appName.trim() || "App"}
              </span>
            ) : (
              <span className="h-[6px] w-9 rounded-full" style={{ background: placeholder }} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Where an icon is actually seen small: Settings, Spotlight, notifications, a browser tab. */
export const SMALL_SIZES = [
  { px: 16, label: "Tab" },
  { px: 20, label: "Notification" },
  { px: 29, label: "Settings" },
  { px: 40, label: "Spotlight" },
  { px: 60, label: "Home" },
];

export function SmallSizes({ look, shape = "squircle" }: { look: IconLook; shape?: ShapeId }) {
  return (
    <div className="flex flex-wrap items-end gap-6">
      {SMALL_SIZES.map((s) => (
        <div key={s.px} className="flex flex-col items-center gap-2">
          <ShapePreview size={s.px} shape={shape} {...look} />
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--text-4)]">
            {s.px}px · {s.label}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Android's 66dp safe circle, drawn over a full-bleed (72dp visible) preview of `size`. */
export function SafeZoneOverlay({ size }: { size: number }) {
  const d = size * ANDROID_SAFE_IN_VISIBLE;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute rounded-full"
      style={{
        width: d,
        height: d,
        left: (size - d) / 2,
        top: (size - d) / 2,
        border: "1.5px dashed rgba(239,68,68,0.95)",
        boxShadow: "0 0 0 1px rgba(255,255,255,0.6)",
      }}
    />
  );
}
