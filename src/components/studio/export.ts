// Client-side export. Rasterizes each artboard's true-size DOM node with html-to-image at
// pixelRatio 1x/2x (so a 1080×1350 node → 2160×2700 at 2x), then downloads a single file or
// a .zip of the batch (via fflate, already a dependency). No server round-trip.

import { toJpeg, toPng } from "html-to-image";
import { zipSync } from "fflate";
import type { ExportFormat, ExportScale } from "./config";

export interface ExportTarget {
  filename: string; // without extension
  node: HTMLElement;
  background: string; // solid fill (JPEG has no alpha)
}

function ext(format: ExportFormat): string {
  return format === "png" ? "png" : "jpg";
}

function mime(format: ExportFormat): string {
  return format === "png" ? "image/png" : "image/jpeg";
}

async function rasterize(node: HTMLElement, format: ExportFormat, scale: ExportScale, background: string): Promise<Uint8Array> {
  const options = { pixelRatio: scale, cacheBust: true, backgroundColor: background };
  const dataUrl = format === "png" ? await toPng(node, options) : await toJpeg(node, { ...options, quality: 0.95 });
  return dataUrlToBytes(dataUrl);
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function downloadBytes(bytes: Uint8Array, filename: string, type: string): void {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  const blob = new Blob([ab], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next tick so the download has a chance to start.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** One artboard as a named file, without downloading it (Save to Drive sends this instead, §408). */
export async function rasterizeOne(target: ExportTarget, format: ExportFormat, scale: ExportScale): Promise<{ name: string; bytes: Uint8Array }> {
  return { name: `${target.filename}__${scale}x.${ext(format)}`, bytes: await rasterize(target.node, format, scale, target.background) };
}

/** Export a single artboard. */
export async function exportOne(target: ExportTarget, format: ExportFormat, scale: ExportScale): Promise<void> {
  const { name, bytes } = await rasterizeOne(target, format, scale);
  downloadBytes(bytes, name, mime(format));
}

/**
 * Export every target into one .zip. Runs serially (yielding between each) so a large
 * carousel × platform batch doesn't lock the tab. `onProgress(done, total)` drives a UI bar.
 */
export async function exportAllZip(
  targets: ExportTarget[],
  format: ExportFormat,
  scale: ExportScale,
  zipName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  downloadZip(await rasterizeAll(targets, format, scale, (done) => onProgress?.(done, targets.length)), zipName);
}

/** Rasterize targets into zip entries without downloading, so several passes can share one zip. */
export async function rasterizeAll(
  targets: ExportTarget[],
  format: ExportFormat,
  scale: ExportScale,
  onEach?: (done: number) => void,
): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  let done = 0;
  for (const t of targets) {
    files[`${t.filename}__${scale}x.${ext(format)}`] = await rasterize(t.node, format, scale, t.background);
    onEach?.(++done);
    await tick();
  }
  return files;
}

/** A zip of the files, stored not deflated: PNG/JPEG are already compressed, so deflate wastes time for no gain. */
export function zipBytes(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(files, { level: 0 });
}

export function downloadZip(files: Record<string, Uint8Array>, zipName: string): void {
  downloadBytes(zipBytes(files), zipName, "application/zip");
}
