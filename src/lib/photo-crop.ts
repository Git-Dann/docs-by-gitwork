/**
 * Framing a profile photo: a square cut from the picture, moved by dragging and tightened by
 * zooming. Pure, so the preview on screen and the image that's saved are the same square.
 */

export interface PhotoCrop {
  /** 1 is the largest square that fits; 3 is a third of it. */
  zoom: number;
  /** The centre of the square, 0–1 across and down the picture. */
  x: number;
  y: number;
}

export const MAX_ZOOM = 4;
export const CENTRED: PhotoCrop = { zoom: 1, x: 0.5, y: 0.5 };

const between = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The square in the picture's own pixels, never outside it. */
export function cropSquare(width: number, height: number, crop: PhotoCrop): { left: number; top: number; size: number } {
  const size = Math.min(width, height) / between(crop.zoom, 1, MAX_ZOOM);
  return {
    size,
    left: between(crop.x * width - size / 2, 0, width - size),
    top: between(crop.y * height - size / 2, 0, height - size),
  };
}

/** The same crop with its centre pulled back to where the square actually sits, so a drag past
 *  the edge doesn't have to be undone before the picture moves the other way. */
export function settleCrop(width: number, height: number, crop: PhotoCrop): PhotoCrop {
  const zoom = between(crop.zoom, 1, MAX_ZOOM);
  const s = cropSquare(width, height, { ...crop, zoom });
  return { zoom, x: (s.left + s.size / 2) / width, y: (s.top + s.size / 2) / height };
}

/** Move the picture by a drag of dx, dy pixels on a frame `frame` pixels wide. */
export function dragCrop(width: number, height: number, crop: PhotoCrop, dx: number, dy: number, frame: number): PhotoCrop {
  const perPixel = cropSquare(width, height, crop).size / Math.max(1, frame);
  return settleCrop(width, height, { ...crop, x: crop.x - (dx * perPixel) / width, y: crop.y - (dy * perPixel) / height });
}

/** How to draw the whole picture inside a square frame so only the crop shows, in percentages of
 *  the frame, so one crop fits a big preview and a small one alike. */
export function cropStyle(width: number, height: number, crop: PhotoCrop): { width: string; height: string; left: string; top: string } {
  const s = cropSquare(width, height, crop);
  const pct = (n: number) => `${((n / s.size) * 100).toFixed(3)}%`;
  return { width: pct(width), height: pct(height), left: pct(-s.left), top: pct(-s.top) };
}

/** An older saved position ("50% 20%", the focus of an uncropped photo) as a crop. */
export function cropFromFocus(width: number, height: number, focus: { x: number; y: number }): PhotoCrop {
  const size = Math.min(width, height);
  return { zoom: 1, x: ((width - size) * focus.x + size / 2) / width, y: ((height - size) * focus.y + size / 2) / height };
}
