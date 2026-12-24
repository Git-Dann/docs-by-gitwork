/** Reading a scan's evidence: which places belong to a finding, and what part of a picture to show. Pure. */
import type { EvidenceItem, EvidenceMark, EvidenceShot, ScanEvidence } from "@/types/pulse-evidence";

export const itemsFor = (evidence: ScanEvidence | null | undefined, checkKeys: string[]): EvidenceItem[] =>
  (evidence?.items ?? []).filter((i) => checkKeys.includes(i.checkKey));

export const markOn = (item: EvidenceItem, shot: string): EvidenceMark | null => item.marks.find((m) => m.shot === shot) ?? null;

/** Pictures with at least one of these places on them. */
export const shotsWith = (evidence: ScanEvidence, items: EvidenceItem[]): EvidenceShot[] => {
  const keys = new Set(items.flatMap((i) => i.marks.map((m) => m.shot)));
  return evidence.shots.filter((s) => keys.has(s.key));
};

export const shotName = (s: Pick<EvidenceShot, "width">) => (s.width < 600 ? "Phone" : s.width < 1100 ? "Tablet" : "Desktop");

export interface Crop { x: number; y: number; w: number; h: number }

/**
 * The part of the picture to show around one element: wide enough to see where it sits, close
 * enough to read it, and never past the picture's edge.
 */
export function cropAround(mark: EvidenceMark, shot: Pick<EvidenceShot, "width" | "height">, ratio = 16 / 9): Crop {
  const w = Math.min(shot.width, Math.max(360, mark.w * 1.5, mark.h * 1.8 * ratio));
  const h = Math.min(shot.height, w / ratio);
  const place = (middle: number, size: number, limit: number) => Math.round(Math.min(Math.max(0, middle - size / 2), Math.max(0, limit - size)));
  // Something taller than the crop is shown from its top, where it starts.
  const y = mark.h > h ? Math.min(mark.y - 8, shot.height - h) : place(mark.y + mark.h / 2, h, shot.height);
  return { x: place(mark.x + mark.w / 2, w, shot.width), y: Math.max(0, Math.round(y)), w: Math.round(w), h: Math.round(h) };
}
