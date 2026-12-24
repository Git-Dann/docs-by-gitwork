/**
 * Making a page's picture small enough to keep.
 *
 * Every picture is stored in the database, so each has a budget in bytes and the whole set of a
 * scan (three widths of the scanned page, two each of up to three more) stays under 1.5 MB. The
 * encoder lowers the quality first, because an outline on a softer picture still shows where a
 * problem is, and only then cuts the bottom off.
 */
import sharp from "sharp";

/** CSS pixels down the page. Most of a home page, and well inside WebP's own limit. */
export const SHOT_MAX_HEIGHT = 6_000;

const KB = 1024;
export const SHOT_BYTES = {
  first: { 390: 150 * KB, 768: 200 * KB, 1440: 340 * KB },
  other: { 390: 80 * KB, 768: 100 * KB, 1440: 190 * KB },
} as const;

const QUALITIES = [68, 50, 34, 22];

/**
 * How far down a page faint text is looked for. Past this a picture is too large to take in one
 * go, and nothing is reported that the picture did not confirm.
 */
export const CONFIRM_MAX_HEIGHT = 12_000;

export interface Pixels { data: Buffer; width: number; height: number; channels: number }

export async function readPixels(png: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** The first `height` rows of raw pixels as a stored picture. */
export async function encodePixels(px: Pixels, height: number, maxBytes: number): Promise<{ bytes: Buffer; height: number }> {
  const rows = Math.min(height, px.height);
  const top = px.data.subarray(0, rows * px.width * px.channels);
  let h = rows;
  const encode = (quality: number) => sharp(top.subarray(0, h * px.width * px.channels), { raw: { width: px.width, height: h, channels: px.channels as 3 } }).webp({ quality, effort: 3, smartSubsample: true }).toBuffer();
  for (const quality of QUALITIES) {
    const bytes = await encode(quality);
    if (bytes.byteLength <= maxBytes) return { bytes, height: h };
  }
  for (;;) {
    h = Math.max(Math.min(600, h), Math.round(h * 0.7));
    const bytes = await encode(34);
    if (bytes.byteLength <= maxBytes || h <= 600) return { bytes, height: h };
  }
}
