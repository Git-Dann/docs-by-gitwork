/**
 * Faint text, checked against the picture.
 *
 * The contrast check reads colours from the page's styles and works out what is behind the text.
 * That is right almost always, and wrong where a blend, a filter or an overlay that ignores the
 * pointer changes what is painted: stripe.com's headline computes to pale green on white and is
 * drawn in dark blue. So before faint text is reported, the pixels are asked. A finding stands
 * only when the background the styles gave is really there, some ink is really there, and none of
 * the ink is dark enough (or light enough) to pass. Pure.
 */

import { contrastRatio, parseColor, type ContrastFailure, type PageBox } from "./rendered-a11y";

export interface PixelGrid { data: Uint8Array; width: number; height: number; channels: number }

export type PixelVerdict = "confirmed" | "different" | "unseen";

export interface PixelReading {
  verdict: PixelVerdict;
  /** The strongest contrast any drawn part of the text reaches against its background. */
  painted: number | null;
}

/** Colours this far apart per channel are the same colour, painted. */
const SAME = 14;

export function confirmFaintText(grid: PixelGrid, failure: Pick<ContrastFailure, "bg" | "ratio" | "required">, line: PageBox | undefined): PixelReading {
  const bg = parseColor(failure.bg);
  if (!bg || !line) return { verdict: "unseen", painted: null };
  const x0 = Math.max(0, line.x), y0 = Math.max(0, line.y);
  const x1 = Math.min(grid.width, line.x + line.w), y1 = Math.min(grid.height, line.y + line.h);
  // More than half of it has to be in the picture to say anything about it.
  if ((x1 - x0) * (y1 - y0) < line.w * line.h * 0.5 || x1 - x0 < 3 || y1 - y0 < 3) return { verdict: "unseen", painted: null };

  let background = 0;
  let total = 0;
  const ink: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * grid.width + x) * grid.channels;
      const r = grid.data[i], g = grid.data[i + 1], b = grid.data[i + 2];
      total++;
      if (Math.abs(r - bg.r) <= SAME && Math.abs(g - bg.g) <= SAME && Math.abs(b - bg.b) <= SAME) { background++; continue; }
      ink.push(contrastRatio({ r, g, b, a: 1 }, bg));
    }
  }
  // Text covers at most half or so of its own line, so the background should be most of it.
  if (background / total < 0.25) return { verdict: "different", painted: null };
  if (ink.length === 0) {
    // Fainter than the sameness above allows for: on the page, and all but invisible.
    return failure.ratio < 1.35 ? { verdict: "confirmed", painted: 1 } : { verdict: "different", painted: 1 };
  }
  ink.sort((a, b) => b - a);
  // Not the single strongest pixel: one speck of a neighbour's border would speak for the text.
  const painted = ink[Math.min(ink.length - 1, Math.floor(ink.length * 0.03))];
  // Edges are blended with the background, so thin text paints weaker than its colour, never stronger.
  if (painted > Math.max(failure.ratio * 1.12, failure.ratio + 0.2)) return { verdict: "different", painted };
  if (painted < 1 + (failure.ratio - 1) * 0.3) return { verdict: "different", painted };
  return { verdict: "confirmed", painted };
}
