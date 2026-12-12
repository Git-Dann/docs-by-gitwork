// Studio — App Icons: the file formats beyond iOS and Android (§297). Pure, so they are tested:
// a multi-size favicon.ico (PNG-in-ICO), the web app manifest, and the macOS and watchOS asset
// catalogs' Contents.json. The pixels come from export-icons.ts.

/** macOS AppIcon.appiconset: every point size at 1× and 2×. */
export const MAC_ICONS = [16, 32, 128, 256, 512].flatMap((pt) => [
  { size: `${pt}x${pt}`, scale: "1x", px: pt },
  { size: `${pt}x${pt}`, scale: "2x", px: pt * 2 },
]);
/** The distinct pixel sizes MAC_ICONS needs, one file each. */
export const MAC_PX = [...new Set(MAC_ICONS.map((i) => i.px))].sort((a, b) => a - b);

// Apple's macOS icon grid: the tile is 824 of the 1024 canvas, centred, corner radius ~185.4.
export const MAC_TILE = 824 / 1024;
export const MAC_RADIUS = 185.4 / 824;

/** Favicon sizes inside favicon.ico, and the PNGs a site links to directly. */
export const ICO_PX = [16, 32, 48];
export const WEB_PNGS = [
  { file: "favicon-16x16.png", px: 16 },
  { file: "favicon-32x32.png", px: 32 },
  { file: "apple-touch-icon.png", px: 180 },
  { file: "icon-192.png", px: 192 },
  { file: "icon-512.png", px: 512 },
];
/** A maskable icon keeps its art inside the middle 80% (a circle of radius 40%). */
export const MASKABLE_SAFE = 0.8;

export function macContentsJson(): string {
  const images = MAC_ICONS.map((i) => ({ size: i.size, idiom: "mac", filename: `icon_${i.px}.png`, scale: i.scale }));
  return JSON.stringify({ images, info: { author: "gitwork-foundry-studio", version: 1 } }, null, 2);
}

export function watchContentsJson(): string {
  const images = [{ filename: "Icon-watch-1024.png", idiom: "universal", platform: "watchos", size: "1024x1024" }];
  return JSON.stringify({ images, info: { author: "gitwork-foundry-studio", version: 1 } }, null, 2);
}

export function webManifest(appName: string, themeColor: string, backgroundColor: string): string {
  const name = appName.trim() || "App";
  return JSON.stringify(
    {
      name,
      short_name: name.length > 12 ? name.slice(0, 12).trim() : name,
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      theme_color: themeColor,
      background_color: backgroundColor,
      display: "standalone",
    },
    null,
    2,
  );
}

export const WEB_HEAD = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">`;

/** A Windows ICO holding PNG images (supported everywhere since Vista). Sizes up to 256. */
export function buildIco(images: { px: number; png: Uint8Array }[]): Uint8Array {
  const headerLen = 6 + 16 * images.length;
  const total = headerLen + images.reduce((n, i) => n + i.png.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); // reserved
  dv.setUint16(2, 1, true); // type: icon
  dv.setUint16(4, images.length, true);
  let offset = headerLen;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    out[e] = img.px >= 256 ? 0 : img.px; // 0 means 256
    out[e + 1] = img.px >= 256 ? 0 : img.px;
    out[e + 2] = 0; // palette
    out[e + 3] = 0; // reserved
    dv.setUint16(e + 4, 1, true); // colour planes
    dv.setUint16(e + 6, 32, true); // bits per pixel
    dv.setUint32(e + 8, img.png.length, true);
    dv.setUint32(e + 12, offset, true);
    out.set(img.png, offset);
    offset += img.png.length;
  });
  return out;
}
