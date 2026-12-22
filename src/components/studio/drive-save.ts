"use client";

// Studio → the client's Google Drive (§408): what the Download button makes, sent to the client's
// Drive folder instead (Creatives / Social, or Social at its top). The files are drawn in the
// browser exactly as for a download, then posted to /api/studio/drive in batches that stay under
// the server's upload limit. Only offered when the client has a Drive folder linked.

import { useCallback, useState } from "react";
import { viewAsHeaders } from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { useStudioBrand } from "./brand";

export interface DriveUpload {
  name: string;
  bytes: Uint8Array;
  type: "image/png" | "image/jpeg" | "application/zip";
}

export interface DriveSaveResult {
  count: number;
  folderPath: string;
  folderUrl: string;
}

/** Stay under the route's 24MB a request. */
const BATCH_BYTES = 18 * 1024 * 1024;

export function batchUploads(files: readonly DriveUpload[], limit = BATCH_BYTES): DriveUpload[][] {
  const out: DriveUpload[][] = [];
  let cur: DriveUpload[] = [];
  let size = 0;
  for (const f of files) {
    if (cur.length && size + f.bytes.byteLength > limit) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(f);
    size += f.bytes.byteLength;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The MIME type of a file Studio made, by its extension. */
export function uploadType(name: string): DriveUpload["type"] {
  if (/\.jpe?g$/i.test(name)) return "image/jpeg";
  if (/\.zip$/i.test(name)) return "application/zip";
  return "image/png";
}

export async function saveToClientDrive(clientSlug: string, files: readonly DriveUpload[], onProgress?: (done: number, total: number) => void): Promise<DriveSaveResult> {
  let done = 0;
  let folder: { path: string; url: string } | null = null;
  onProgress?.(0, files.length);
  for (const batch of batchUploads(files)) {
    const form = new FormData();
    form.set("client", clientSlug);
    for (const f of batch) {
      const ab = new ArrayBuffer(f.bytes.byteLength);
      new Uint8Array(ab).set(f.bytes);
      form.append("file", new File([ab], f.name, { type: f.type }));
    }
    const res = await fetch("/api/studio/drive", { method: "POST", body: form, headers: viewAsHeaders() });
    const data = (await res.json().catch(() => ({}))) as { error?: string; folder?: { path: string; url: string } };
    if (!res.ok || !data.folder) throw new Error(typeof data.error === "string" ? data.error : `Drive didn't take it (${res.status}).`);
    folder = data.folder;
    done += batch.length;
    onProgress?.(done, files.length);
  }
  if (!folder) throw new Error("There was nothing to save.");
  return { count: files.length, folderPath: folder.path, folderUrl: folder.url };
}

/** Files keyed by name (as rasterizeAll makes them) as uploads, with any folder in the name flattened. */
export function uploadsFrom(files: Record<string, Uint8Array>): DriveUpload[] {
  return Object.entries(files).map(([name, bytes]) => ({ name: name.replace(/\//g, " - "), bytes, type: uploadType(name) }));
}

/**
 * Save to Drive for the Studio page: `available` only when the picked client has a Drive folder
 * linked (the button is hidden otherwise), `progress` while it runs, and a toast either way.
 */
export function useDriveSave() {
  const { driveSlug, brand } = useStudioBrand();
  const toast = useToast();
  const [progress, setProgress] = useState<string | null>(null);
  const save = useCallback(
    async (files: DriveUpload[]) => {
      if (!driveSlug || !files.length) return;
      setProgress("…");
      try {
        const r = await saveToClientDrive(driveSlug, files, (done, total) => setProgress(`${done}/${total}`));
        toast.success(`Saved ${r.count === 1 ? "1 file" : `${r.count} files`} to ${brand.name}'s Drive`, `In ${r.folderPath}`);
      } catch (e) {
        toast.error("Couldn't save to Drive", e instanceof Error ? e.message : "Try again in a moment.");
      } finally {
        setProgress(null);
      }
    },
    [driveSlug, brand.name, toast],
  );
  return { available: Boolean(driveSlug), saving: progress !== null, progress, save };
}
