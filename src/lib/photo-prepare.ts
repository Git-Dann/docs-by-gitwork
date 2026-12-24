/**
 * A chosen photo made ready in the browser before anything is drawn or sent. A phone photo is
 * 5–20MB and tens of millions of pixels; putting that on the page as it was froze it ("Page
 * Unresponsive"). The picture is decoded off the main thread and redrawn at a size a profile
 * photo needs, and everything after that (preview, dragging, zooming, saving) uses the small one.
 */
import { cropSquare, type PhotoCrop } from "@/lib/photo-crop";

/** Long side of the working copy: sharp when zoomed in, light enough to drag about. */
const WORKING_SIDE = 1600;
/** Side of the square that's saved. The page shows it at 152px, so this is sharp on any screen. */
export const SAVED_SIDE = 640;
const MAX_BYTES = 60 * 1024 * 1024;
/** Nothing bigger than this is ever sent or stored as a profile photo. */
export const SAVED_BYTES = 100 * 1000;
/** Tried in order until one fits: a little quality first, then size. */
const SAVE_STEPS = [
  { side: SAVED_SIDE, quality: 0.86 },
  { side: SAVED_SIDE, quality: 0.76 },
  { side: SAVED_SIDE, quality: 0.64 },
  { side: 480, quality: 0.7 },
  { side: 480, quality: 0.55 },
  { side: 360, quality: 0.6 },
  { side: 320, quality: 0.4 },
] as const;

export interface PreparedPhoto {
  canvas: HTMLCanvasElement;
  /** An object URL of the working copy. Revoke it when it's done with. */
  url: string;
  width: number;
  height: number;
}

/** Why a file can't be a profile photo, or null. Checked before reading it, so it's instant. */
export function photoProblem(file: { type: string; name: string; size: number }): string | null {
  const type = file.type.toLowerCase();
  if (type === "image/svg+xml" || /\.svg$/i.test(file.name)) return "An SVG can't be a profile photo. Choose a JPEG or PNG.";
  // Some browsers give a HEIC no type at all, so the name is checked too.
  if (type ? !type.startsWith("image/") : !/\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(file.name)) {
    return "That file isn't a photo. Choose a JPEG or PNG.";
  }
  if (file.size > MAX_BYTES) return "That photo is over 60MB. Choose a smaller one.";
  return null;
}

const isHeic = (file: { type: string; name: string }) => /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error("Your browser couldn't prepare that photo. Try another."))), type, quality),
  );
}

function draw(source: CanvasImageSource, from: [number, number, number, number], width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't prepare that photo. Try another.");
  // White behind a see-through PNG, so it doesn't turn black as a JPEG.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, ...from, 0, 0, width, height);
  return canvas;
}

export async function preparePhoto(file: Blob & { name?: string }): Promise<PreparedPhoto> {
  const named = { type: file.type, name: file.name ?? "", size: file.size };
  const problem = photoProblem(named);
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    // Decoded off the main thread, the right way up.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(
      isHeic(named)
        ? "This browser can't open iPhone HEIC photos. Export it as a JPEG, or add it from your phone."
        : "We couldn't open that photo. It may be damaged. Try a JPEG or PNG.",
    );
  }
  try {
    const scale = Math.min(1, WORKING_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = draw(bitmap, [0, 0, bitmap.width, bitmap.height], width, height);
    const url = URL.createObjectURL(await toBlob(canvas, "image/jpeg", 0.9));
    return { canvas, url, width, height };
  } finally {
    bitmap.close();
  }
}

/** The framed square as a small JPEG `data:` URL, ready to send: always under 100KB. */
export async function cropToDataUrl(photo: PreparedPhoto, crop: PhotoCrop): Promise<string> {
  const s = cropSquare(photo.width, photo.height, crop);
  let blob: Blob | null = null;
  for (const step of SAVE_STEPS) {
    const side = Math.max(1, Math.min(step.side, Math.round(s.size)));
    blob = await toBlob(draw(photo.canvas, [s.left, s.top, s.size, s.size], side, side), "image/jpeg", step.quality);
    if (blob.size <= SAVED_BYTES) break;
  }
  if (!blob || blob.size > SAVED_BYTES) throw new Error("We couldn't make that photo small enough. Try another.");
  const small = blob;
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(new Error("Your browser couldn't prepare that photo. Try another."));
    reader.readAsDataURL(small);
  });
}
