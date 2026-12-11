// Studio Canvas — pure geometry. No React, no DOM: all the math the on-canvas transformer needs,
// so the interaction code stays declarative and the tricky parts (rotation-aware resize, pointer →
// design-space mapping, snapping) are unit-tested in geometry.test.ts rather than click-tested.
//
// Coordinate model: a layer is an axis-aligned box { x, y, w, h } in DESIGN pixels (top-left
// origin, same space the artboard renders + exports in), rotated by `rotation` degrees about its
// own centre. The editor shows the artboard scaled by `scale` (CSS transform); every pointer delta
// is divided by `scale` to get a design-space delta.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}

/** The eight resize handles + the body. Corners keep aspect by default; edges resize one axis. */
export type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const CORNER_HANDLES: HandleId[] = ["nw", "ne", "se", "sw"];
export const EDGE_HANDLES: HandleId[] = ["n", "e", "s", "w"];
export const ALL_HANDLES: HandleId[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function centreOf(b: Box): Point {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Rotate `p` about `origin` by `deg` degrees (screen convention: +y down, clockwise positive). */
export function rotatePoint(p: Point, origin: Point, deg: number): Point {
  const a = toRad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return { x: origin.x + dx * cos - dy * sin, y: origin.y + dx * sin + dy * cos };
}

/** Clamp a number into [min, max]. */
export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/**
 * Convert a pointer position in the *stage element's* client coordinates to a point in design
 * space. `stageRect` is the stage's getBoundingClientRect(); `scale` is the artboard's display
 * scale. (clientX - rect.left) is the on-screen offset; dividing by scale gives design px.
 */
export function clientToDesign(clientX: number, clientY: number, stageRect: { left: number; top: number }, scale: number): Point {
  return { x: (clientX - stageRect.left) / scale, y: (clientY - stageRect.top) / scale };
}

/** The unit vector a corner handle points along, in the box's local (un-rotated) frame. */
function handleLocalDir(h: HandleId): Point {
  switch (h) {
    case "nw": return { x: -1, y: -1 };
    case "n": return { x: 0, y: -1 };
    case "ne": return { x: 1, y: -1 };
    case "e": return { x: 1, y: 0 };
    case "se": return { x: 1, y: 1 };
    case "s": return { x: 0, y: 1 };
    case "sw": return { x: -1, y: 1 };
    case "w": return { x: -1, y: 0 };
  }
}

/**
 * Resize a rotated box by dragging a handle to design-space point `pointer`, keeping the OPPOSITE
 * corner/edge anchored (the Figma/Canva default). Returns the new axis-aligned box.
 *
 * Method: work in the box's local frame (un-rotate the pointer about the box centre), compute the
 * new half-extents from the fixed anchor, re-centre so the anchor stays put, then the new box's
 * top-left is centre − half-size. Because the anchor is expressed in local coords and rotated back,
 * the on-screen anchor point is preserved for any rotation.
 *
 * - `keepAspect` (corners, default) scales w & h by the same factor (the larger of the two), so the
 *   box never skews. Edge handles always resize a single axis.
 * - `minSize` floors each dimension.
 */
export function resizeBox(
  box: Box,
  handle: HandleId,
  pointer: Point,
  rotation: number,
  opts: { keepAspect?: boolean; minSize?: number } = {},
): Box {
  const minSize = opts.minSize ?? 12;
  const centre = centreOf(box);
  const dir = handleLocalDir(handle);

  // Pointer in the box's local (un-rotated) frame, relative to centre.
  const localPointer = rotatePoint(pointer, centre, -rotation);
  const lx = localPointer.x - centre.x;
  const ly = localPointer.y - centre.y;

  const halfW = box.w / 2;
  const halfH = box.h / 2;

  // New half-extents: for an axis the handle pulls on, the moving edge sits at the pointer, the
  // opposite edge stays fixed at −dir*half, so the new full extent is |pointer − fixedEdge|.
  let newW = box.w;
  let newH = box.h;
  if (dir.x !== 0) {
    const fixedX = -dir.x * halfW; // the anchored edge, local coords
    newW = Math.max(minSize, Math.abs(lx - fixedX));
  }
  if (dir.y !== 0) {
    const fixedY = -dir.y * halfH;
    newH = Math.max(minSize, Math.abs(ly - fixedY));
  }

  if (opts.keepAspect && dir.x !== 0 && dir.y !== 0) {
    // Scale uniformly by the dominant axis so corners never skew the box.
    const sx = newW / box.w;
    const sy = newH / box.h;
    const s = Math.max(sx, sy);
    newW = Math.max(minSize, box.w * s);
    newH = Math.max(minSize, box.h * s);
  }

  // The anchor is the corner/edge opposite the handle; it must stay fixed on screen. Its local
  // position (relative to the OLD centre) is (−dir * half); after resize we want it unchanged, so
  // the new centre shifts by half the size delta along the handle direction.
  const anchorLocal = { x: -dir.x * halfW, y: -dir.y * halfH };
  const newCentreLocal = {
    x: anchorLocal.x + dir.x * (newW / 2),
    y: anchorLocal.y + dir.y * (newH / 2),
  };
  // Shift of the centre in local coords, then rotated back to world.
  const shiftLocal = { x: newCentreLocal.x, y: newCentreLocal.y };
  const shiftWorld = rotatePoint({ x: centre.x + shiftLocal.x, y: centre.y + shiftLocal.y }, centre, rotation);
  const newCentre = shiftWorld;

  return { x: newCentre.x - newW / 2, y: newCentre.y - newH / 2, w: newW, h: newH };
}

/** Angle in degrees from a box centre to a pointer (0° = pointing up, clockwise positive). */
export function angleFromCentre(centre: Point, pointer: Point): number {
  // atan2(dx, -dy): 0 when pointer is directly above the centre, increasing clockwise.
  const deg = (Math.atan2(pointer.x - centre.x, -(pointer.y - centre.y)) * 180) / Math.PI;
  return deg;
}

/** Snap a value to the nearest candidate within `threshold`; returns the snapped value + which line. */
export interface SnapResult {
  value: number;
  line: number | null; // the guide line that was hit (design px), or null if no snap
}
export function snap1d(value: number, candidates: number[], threshold: number): SnapResult {
  let best: SnapResult = { value, line: null };
  let bestDist = threshold;
  for (const c of candidates) {
    const d = Math.abs(value - c);
    if (d <= bestDist) {
      bestDist = d;
      best = { value: c, line: c };
    }
  }
  return best;
}

/**
 * Snap a moving box's centre to the artboard centre/edges and to other boxes' centres/edges.
 * Returns the adjusted top-left + the guide lines to draw. Only applied to un-rotated moves (drag);
 * rotation/resize don't snap in v1.
 */
export interface SnapGuides {
  box: Box;
  vLines: number[]; // vertical guide x positions (design px)
  hLines: number[];
}
export function snapMove(
  box: Box,
  artboard: { w: number; h: number },
  others: Box[],
  threshold: number,
): SnapGuides {
  const c = centreOf(box);
  const xCandidates = [artboard.w / 2, 0, artboard.w, ...others.map((o) => o.x + o.w / 2)];
  const yCandidates = [artboard.h / 2, 0, artboard.h, ...others.map((o) => o.y + o.h / 2)];
  const sx = snap1d(c.x, xCandidates, threshold);
  const sy = snap1d(c.y, yCandidates, threshold);
  const nx = sx.line !== null ? sx.value - box.w / 2 : box.x;
  const ny = sy.line !== null ? sy.value - box.h / 2 : box.y;
  return {
    box: { ...box, x: nx, y: ny },
    vLines: sx.line !== null ? [sx.line] : [],
    hLines: sy.line !== null ? [sy.line] : [],
  };
}

/** The axis-aligned bounding box of a rotated box (used to keep elements loosely on-artboard). */
export function rotatedBounds(box: Box, rotation: number): Box {
  const c = centreOf(box);
  const corners: Point[] = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ].map((p) => rotatePoint(p, c, rotation));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}
