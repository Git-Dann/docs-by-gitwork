/**
 * Draws a social image from its words (§444): SocialArt in, a 1200 × 1500 canvas out. That is
 * LinkedIn's portrait size, the tallest a feed shows, so the image takes as much screen as it can.
 *
 * Everything is drawn here rather than laid out in HTML so one function serves the preview, the
 * copied PNG, the download and the carousel PDF, and all four are the same pixels.
 *
 * `loadKit` (kit.ts) hands it a brand and the pictures it needs; this file never fetches.
 */

import { contrastRatio } from "@/lib/contrast";
import type { SocialArt, SocialTone } from "@/types/social";

export const W = 1200;
export const H = 1500;
const M = 72;
const SANS = '"Inter Variable", Inter, Arial, sans-serif';
const SERIF = '"Fraunces Variable", Fraunces, Georgia, serif';
const MONO = '"JetBrains Mono Variable", "JetBrains Mono", Menlo, monospace';
const HAND = '"Caveat Variable", Caveat, "Bradley Hand", cursive';

export interface LoadedLogo {
  img: HTMLImageElement;
  /** How light its own pixels are, 0 to 1. */
  light: number;
  /** Some of it is see-through, so it can be recoloured and sits on any background. */
  clear: boolean;
}

export interface DrawKit {
  tones: [SocialTone, SocialTone, SocialTone];
  /** A CSS font stack for headlines, or null for the house serif. */
  face: string | null;
  weight: number;
  logos: LoadedLogo[];
  /** The brand's name, set in type when it has no logo. */
  name: string;
  /** House photographs, by file name without its extension. */
  photos: Record<string, HTMLImageElement | undefined>;
  /** The person's own photo, when this image uses one. */
  own?: HTMLImageElement;
}

export interface PageOf {
  page: number;
  pages: number;
}

type Pt = [number, number];
type Stop = [number, string];

/** #RRGGBB plus an alpha, for fades into a background. */
const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const curly = (v: string) => v.replace(/(\w)'/g, "$1’").replace(/'(?=\w)/g, "‘");
export const plainHead = (s: string) => s.replace(/\*/g, "");

let grain: HTMLCanvasElement | null = null;
/** A little film grain, so flat colour doesn't look like a slide. */
function grainTile(): HTMLCanvasElement {
  if (grain) return grain;
  grain = document.createElement("canvas");
  grain.width = grain.height = 300;
  const g = grain.getContext("2d")!;
  const d = g.createImageData(300, 300);
  const r = random(12345);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = r() * 255;
    d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  return grain;
}

interface BlockOptions {
  weight?: number;
  font?: string;
  lh?: number;
  accent?: string;
  em?: number;
  align?: "left" | "center";
  balance?: boolean;
  /** Measure only. */
  dry?: boolean;
}

export function drawArt(art: SocialArt, kit: DrawKit, at: PageOf = { page: 1, pages: 1 }): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;
  c.imageSmoothingQuality = "high";

  // A line still being typed at the end shouldn't move the others.
  const items = [...art.items];
  while (items.length && !items[items.length - 1].trim()) items.pop();
  const [dark, bright, light] = kit.tones;
  const tone = Math.abs(art.tone | 0) % 3;
  const isPhoto = ["note", "desk", "tracker", "rain", "portrait", "launches", "photo"].includes(art.kind);
  // The last page of a carousel turns the lights on: the same brand, its brightest background.
  const t = isPhoto ? dark : art.kind === "close" ? (tone === 1 ? dark : bright) : kit.tones[tone];
  const serif = kit.face === null;
  const headFont = kit.face ?? SERIF;
  const headWeight = serif ? 700 : Math.max(700, kit.weight);
  const isDark = (hex: string) => contrastRatio(hex, "#FFFFFF") > contrastRatio(hex, "#000000");
  /** What the logo and page marks sit on. */
  let ground = t.bg;

  // ── Tools ──────────────────────────────────────────────────────────────────
  const box = (x: number, y: number, w: number, h: number, r: number | number[], fill?: string | CanvasGradient | null, stroke?: string, lw = 2) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = lw;
      c.stroke();
    }
  };
  const dot = (x: number, y: number, r: number, fill: string) => {
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fillStyle = fill;
    c.fill();
  };
  const path = (pts: Pt[], col: string, lw: number) => {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
    c.strokeStyle = col;
    c.lineWidth = lw;
    c.lineCap = c.lineJoin = "round";
    c.stroke();
  };
  const tick = (x: number, y: number, s: number, col: string, lw: number) => path([[x - s * 0.5, y], [x - s * 0.12, y + s * 0.38], [x + s * 0.55, y - s * 0.38]], col, lw);
  const inside = (shape: () => void, f: () => void) => {
    c.save();
    c.beginPath();
    shape();
    c.clip();
    f();
    c.restore();
  };
  const turned = (x: number, y: number, a: number, f: () => void) => {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    f();
    c.restore();
  };
  const drop = (blur: number, y: number, a: number, f: () => void) => {
    c.save();
    c.shadowColor = `rgba(4,8,20,${a})`;
    c.shadowBlur = blur;
    c.shadowOffsetY = y;
    f();
    c.restore();
  };
  const fade = (x0: number, y0: number, x1: number, y1: number, stops: Stop[]) => {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([o, col]) => g.addColorStop(o, col));
    return g;
  };
  /** Full-width fade between two heights. */
  const wash = (y0: number, y1: number, stops: Stop[]) => {
    c.fillStyle = fade(0, y0, 0, y1, stops);
    c.fillRect(0, y0, W, y1 - y0);
  };
  const glow = (x: number, y: number, r: number, hex: string, a: number) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alpha(hex, a));
    g.addColorStop(1, alpha(hex, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
  };
  const track = (em: number) => {
    if ("letterSpacing" in c) c.letterSpacing = em ? `${em}px` : "0px";
  };
  /** Fill a box with a photo. fx and fy choose which part shows. */
  const cover = (im: HTMLImageElement | undefined, x: number, y: number, w: number, h: number, fx = 0.5, fy = 0.5) => {
    if (!im) {
      c.fillStyle = dark.bg;
      c.fillRect(x, y, w, h);
      return;
    }
    const s = Math.max(w / im.naturalWidth, h / im.naturalHeight);
    const sw = w / s;
    const sh = h / s;
    c.drawImage(im, (im.naturalWidth - sw) * fx, (im.naturalHeight - sh) * fy, sw, sh, x, y, w, h);
  };
  /** One line, shrunk until it fits. */
  const label = (raw: string, x: number, y: number, max: number, size: number, col: string, weight = 600, align: CanvasTextAlign = "left", font = SANS) => {
    const s = font === MONO ? raw : curly(raw);
    do c.font = `${weight} ${size}px ${font}`;
    while (c.measureText(s).width > max && --size > 14);
    c.fillStyle = col;
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillText(s, x, y);
    c.textAlign = "left";
  };
  /**
   * Wrapped text, shrunk until it fits. Words between *stars* take the accent and stay together on
   * one line where they can. Returns the bottom edge.
   */
  const block = (s: string, x: number, y: number, max: number, maxH: number, size: number, col: string, o: BlockOptions = {}): number => {
    const { weight = 700, font = SANS, lh = 1.04, accent = col, em = 0, align = "left", balance = false, dry = false } = o;
    interface Word {
      w: string;
      hot: boolean;
      start: boolean;
    }
    let on = false;
    const words: Word[] = curly(s)
      .split(/\s+/)
      .filter(Boolean)
      .map((raw) => {
        let w = raw;
        let start = false;
        let end = false;
        if (w.startsWith("*")) {
          start = true;
          w = w.slice(1);
        }
        const k = w.lastIndexOf("*");
        if (k >= 0) {
          end = true;
          w = w.slice(0, k) + w.slice(k + 1);
        }
        if (start) on = true;
        const r = { w, hot: on, start };
        if (end) on = false;
        return r;
      });
    let rows: Word[][] = [];
    let widths: number[] = [];
    let lim = max;
    let longest = 0;
    const fit = () => {
      c.font = `${weight} ${size}px ${font}`;
      track(size * em);
      const sp = c.measureText(" ").width;
      rows = [[]];
      widths = [0];
      words.forEach((w, at) => {
        const n = c.measureText(w.w).width;
        const i = rows.length - 1;
        let run = n;
        if (w.start) {
          for (let k = at + 1; words[k]?.hot && !words[k].start; k++) run += sp + c.measureText(words[k].w).width;
          longest = run;
        }
        if (rows[i].length && (widths[i] + sp + n > lim || (run <= lim && widths[i] + sp + run > lim))) {
          rows.push([w]);
          widths.push(n);
        } else {
          widths[i] += (rows[i].length ? sp : 0) + n;
          rows[i].push(w);
        }
      });
      return sp;
    };
    let sp = fit();
    while ((rows.length * size * lh > maxH || widths.some((w) => w > max)) && size > 20) {
      size -= 2;
      sp = fit();
    }
    if (balance && rows.length > 1) {
      const n = rows.length;
      let ok = lim;
      while (lim > max * 0.45) {
        lim -= 12;
        if (longest <= max && lim < longest) break;
        fit();
        if (rows.length > n || widths.some((w) => w > lim)) break;
        ok = lim;
      }
      lim = ok;
      sp = fit();
    }
    if (!dry) {
      c.textBaseline = "alphabetic";
      c.textAlign = "left";
      rows.forEach((r, i) => {
        let xx = align === "center" ? x + (max - widths[i]) / 2 : x;
        for (const w of r) {
          c.fillStyle = w.hot ? accent : col;
          c.fillText(w.w, xx, y + size * 0.8 + i * size * lh);
          xx += c.measureText(w.w).width + sp;
        }
      });
    }
    track(0);
    return y + rows.length * size * lh;
  };
  const headEm = serif ? -0.022 : -0.038;
  const headLh = serif ? 0.98 : 1.02;
  const headline = (y: number, maxH: number, size: number, o: { col?: string; accent?: string; dry?: boolean; x?: number; max?: number } = {}) => {
    const max = o.max ?? W - M * 2;
    // Drop the size a little if that keeps the accent phrase on one line.
    const run = curly(art.head.match(/\*([^*]+)\*/)?.[1] ?? "").trim();
    if (run) {
      c.font = `${headWeight} ${size}px ${headFont}`;
      track(size * headEm);
      const f = max / (c.measureText(run).width * 1.025);
      track(0);
      if (f < 1 && f > 0.74) size = Math.floor(size * f);
    }
    return block(art.head, o.x ?? M, y, max, maxH, size, o.col ?? t.ink, {
      weight: headWeight,
      font: headFont,
      lh: headLh,
      em: headEm,
      accent: o.accent ?? t.pop,
      balance: true,
      dry: o.dry,
    });
  };
  /** A modern phone. `f` draws the screen inside a 0, 0, w, h space. */
  const phone = (x: number, y: number, w: number, h: number, screen: string | null, f: (w: number, h: number) => void) => {
    const r = w * 0.155;
    drop(110, 50, 0.6, () => box(x, y, w, h, r, "#0a0b0f"));
    box(x, y, w, h, r, fade(x, 0, x + w, 0, [[0, "#8d929d"], [0.04, "#2a2d35"], [0.96, "#1c1e25"], [1, "#a3a8b3"]]));
    box(x + 6, y + 6, w - 12, h - 12, r - 6, "#050609");
    inside(
      () => c.roundRect(x + 20, y + 20, w - 40, h - 40, r - 18),
      () => {
        c.translate(x + 20, y + 20);
        if (screen) {
          c.fillStyle = screen;
          c.fillRect(0, 0, w, h);
        }
        f(w - 40, h - 40);
      },
    );
    box(x + w / 2 - w * 0.145, y + 42, w * 0.29, w * 0.083, 40, "#000");
  };

  /** The logo that reads best on `on`, in a box `max` wide and `tall` high, sat on its left edge. */
  const logo = (on: string, x: number, mid: number, max: number, tall: number) => {
    const onLight = 1 - Number(isDark(on));
    const ranked = [...kit.logos].sort((a, b) => Math.abs(b.light - onLight) - Math.abs(a.light - onLight));
    const best = ranked[0];
    if (!best) {
      label(kit.name, x, mid, max, 50, isDark(on) ? "#FFFFFF" : "#0C0C12", headWeight, "left", headFont);
      return;
    }
    const iw = best.img.naturalWidth || 400;
    const ih = best.img.naturalHeight || 100;
    const s = Math.min(max / iw, tall / ih);
    const w = iw * s;
    const h = ih * s;
    if (!best.clear) {
      // A logo with its own solid background can't be recoloured, so it gets a small white card.
      box(x, mid - h / 2 - 12, w + 24, h + 24, 14, "#FFFFFF");
      c.drawImage(best.img, x + 12, mid - h / 2, w, h);
      return;
    }
    // On the brand's bright background a coloured part of the logo can vanish, so it goes on in one colour.
    if (on !== bright.bg && Math.abs(best.light - onLight) >= 0.45) {
      c.drawImage(best.img, x, mid - h / 2, w, h);
      return;
    }
    // Nothing in the kit reads on this background: use its shape, in white or near-black.
    const k = document.createElement("canvas");
    k.width = Math.ceil(w * 2);
    k.height = Math.ceil(h * 2);
    const g = k.getContext("2d")!;
    g.drawImage(best.img, 0, 0, k.width, k.height);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = isDark(on) ? "#FFFFFF" : "#0C0C12";
    g.fillRect(0, 0, k.width, k.height);
    c.drawImage(k, x, mid - h / 2, w, h);
  };

  c.fillStyle = t.bg;
  c.fillRect(0, 0, W, H);

  // ── Pictures ───────────────────────────────────────────────────────────────
  const scenes: Record<SocialArt["kind"], () => void> = {
    /** The desk nobody is sitting at. items = the handwritten note. */
    note() {
      const im = kit.photos.laptop;
      const w = 1420;
      const h = 1212;
      const x = -80;
      const y = H - h;
      if (im) {
        c.drawImage(im, 0, 0, im.naturalWidth, 14, x, 0, w, y + 4);
        c.drawImage(im, x, y, w, h);
      }
      wash(0, 800, [[0, "rgba(236,243,250,1)"], [0.55, "rgba(236,243,250,.9)"], [1, "rgba(236,243,250,0)"]]);
      wash(1180, H, [[0, alpha(dark.bg, 0)], [1, alpha(dark.bg, 0.88)]]);
      turned(560, 940, -0.055, () => {
        const paper = () => {
          c.beginPath();
          c.moveTo(-215, -205);
          c.lineTo(215, -205);
          c.lineTo(217, 170);
          c.quadraticCurveTo(120, 214, -208, 206);
          c.closePath();
        };
        drop(46, 26, 0.5, () => {
          paper();
          c.fillStyle = "#FFE46B";
          c.fill();
        });
        paper();
        c.fillStyle = fade(0, -205, 0, 206, [[0, "#F3D24B"], [0.16, "#FFE66F"], [0.75, "#FFEA82"], [1, "#F6D95A"]]);
        c.fill();
        const ls = items.length ? items.slice(0, 4) : ["Back in two weeks"];
        c.font = `700 100px ${HAND}`;
        const fs = Math.min(100, (100 * 360) / Math.max(...ls.map((l) => c.measureText(curly(l)).width)), 330 / ls.length);
        ls.forEach((l, i) => turned(-180 + i * 5, -10 + (i - (ls.length - 1) / 2) * fs * 1.02, -0.012 * i, () => label(l, 0, 0, 370, fs, "#1C2747", 700, "left", HAND)));
      });
      const onPale = contrastRatio(light.pop, "#ECF3FA") >= 3 ? light.pop : light.ink;
      headline(76, 400, 148, { col: light.ink, accent: onPale });
      ground = dark.bg;
    },

    /** The office with the paper piles. */
    desk() {
      const im = kit.photos.desk;
      const w = 1390;
      const h = (w * 768) / 1080;
      const y = H - h + 40;
      if (im) c.drawImage(im, -100, y, w, h);
      wash(y - 2, y + 338, [[0, t.bg], [0.35, alpha(t.bg, 0.72)], [1, alpha(t.bg, 0)]]);
      wash(1180, H, [[0, alpha(t.bg, 0)], [1, alpha(t.bg, 0.94)]]);
      headline(80, 520, 184);
    },

    /** items = steps, the last one is happening now. */
    tracker() {
      cover(kit.photos.caravans, 0, 0, W, H, 0.5, 0.6);
      c.fillStyle = alpha(t.bg, 0.42);
      c.fillRect(0, 0, W, H);
      wash(0, 900, [[0, alpha(t.bg, 0.94)], [0.5, alpha(t.bg, 0.72)], [1, alpha(t.bg, 0)]]);
      wash(1200, H, [[0, alpha(t.bg, 0)], [1, alpha(t.bg, 0.92)]]);
      const steps = items.length ? items.slice(0, 6) : ["Started"];
      const n = steps.length;
      const live = contrastRatio(light.pop, "#FFFFFF") >= 3 ? light.pop : "#2563EB";
      phone(290, 452, 620, 1330, "#F3F7FC", (w) => {
        c.fillStyle = t.bg;
        c.fillRect(0, 0, w, 330);
        logo(t.bg, 44, 136, 230, 44);
        label("9:41", 60, 46, 100, 26, "#fff", 600);
        label("Your claim", 44, 214, 400, 50, "#fff", 700);
        label("Updated 4 minutes ago", 44, 268, 460, 27, "rgba(255,255,255,.72)", 500);
        drop(30, 12, 0.12, () => box(26, 302, w - 52, 1000, 32, "#fff"));
        const y0 = 378;
        const step = Math.min(120, 490 / n);
        path([[92, y0], [92, y0 + step * (n - 1)]], "#DCE6F2", 7);
        if (n > 1) path([[92, y0], [92, y0 + step * (n - 1.4)]], live, 7);
        steps.forEach((s, i) => {
          const y = y0 + i * step;
          const now = i === n - 1;
          if (now) dot(92, y, 40, alpha(live, 0.16));
          dot(92, y, 25, live);
          if (now) dot(92, y, 10, "#fff");
          else tick(91, y, 21, "#fff", 5);
          label(s, 146, y - (now ? 13 : 0), w - 200, 37, now ? "#0A1932" : "#44546C", now ? 800 : 600);
          if (now) label("Happening now", 146, y + 27, 300, 25, live, 600);
        });
      });
      wash(1290, H, [[0, alpha(t.bg, 0)], [0.5, alpha(t.bg, 0.9)], [1, t.bg]]);
      headline(76, 360, 156);
    },

    /** Rain on a window, caravans outside. */
    rain() {
      const im = kit.photos.caravans;
      if (im) {
        c.drawImage(im, 0, 0, im.naturalWidth, 60, -150, 0, 1500, 262);
        c.drawImage(im, -150, 250, 1500, 1875);
      }
      c.globalCompositeOperation = "multiply";
      c.fillStyle = "#c3d8cb";
      c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = "source-over";
      wash(0, H, [[0, alpha(t.bg, 0.93)], [0.36, alpha(t.bg, 0.7)], [0.53, alpha(t.bg, 0.08)], [0.8, alpha(t.bg, 0.06)], [0.93, alpha(t.bg, 0.93)], [1, alpha(t.bg, 0.97)]]);
      const r = random(4021);
      const low = (y: number) => Math.min(1, Math.max(0, (y - 520) / 260)) * Math.min(1, Math.max(0, (1370 - y) / 90));
      // Each drop is a tiny upside-down view of the forecourt, bright at the bottom and dark at the top.
      const bead = (x: number, y: number, w: number, h: number, a = 1) => {
        const k = (r() - 0.5) * 0.5;
        const shape = () => {
          c.moveTo(x, y - h);
          c.bezierCurveTo(x + w * (0.8 + k * 0.4), y - h * 0.9, x + w * 1.12, y + h * (0.1 + k * 0.3), x + w * 0.74, y + h * 0.7);
          c.bezierCurveTo(x + w * 0.4, y + h * 1.1, x - w * 0.5, y + h * 1.08, x - w * 0.82, y + h * 0.62);
          c.bezierCurveTo(x - w * 1.12, y + h * 0.05, x - w * (0.75 - k * 0.3), y - h * 0.92, x, y - h);
        };
        c.save();
        c.globalAlpha = a;
        c.shadowColor = "rgba(5,18,12,.45)";
        c.shadowBlur = w * 0.5;
        c.shadowOffsetY = h * 0.22;
        c.beginPath();
        shape();
        c.fillStyle = "#8fa79b";
        c.fill();
        c.restore();
        inside(shape, () => {
          c.globalAlpha = a;
          if (im) {
            c.save();
            c.translate(x, y);
            c.rotate(Math.PI);
            const sx = Math.min(im.naturalWidth - 500, Math.max(0, (x / W) * im.naturalWidth - 250));
            c.drawImage(im, sx, 120, 500, 1080, -w * 1.2, -h * 1.2, w * 2.4, h * 2.4);
            c.restore();
          }
          c.fillStyle = fade(0, y - h, 0, y + h, [[0, "rgba(10,28,20,.80)"], [0.38, "rgba(10,28,20,.30)"], [0.7, "rgba(255,255,255,0)"], [1, "rgba(255,255,255,.55)"]]);
          c.fillRect(x - w * 1.3, y - h * 1.2, w * 2.6, h * 2.5);
        });
        if (w > 7) {
          c.globalAlpha = a * 0.9;
          c.beginPath();
          c.ellipse(x - w * 0.32, y - h * 0.45, w * 0.15, h * 0.09, -0.6, 0, 7);
          c.fillStyle = "#fff";
          c.fill();
        }
        c.globalAlpha = 1;
      };
      for (let i = 0; i < 1500; i++) {
        const y = r() * H;
        const s = 0.9 + r() * 2.2;
        const x = r() * W;
        dot(x, y, s, `rgba(226,240,233,${0.1 + low(y) * 0.55})`);
      }
      for (let i = 0; i < 300; i++) {
        const y = r() * H;
        const x = r() * W;
        const s = 4 + Math.pow(r(), 3) * 21;
        const a = low(y);
        if (a > 0.15 && r() < a) bead(x, y, s, s * (1.05 + r() * 0.4), a);
      }
      for (let i = 0; i < 9; i++) {
        const x = 60 + i * 132 + r() * 60;
        const y = 860 + r() * 400;
        const l = 200 + r() * 260;
        const w = 9 + r() * 7;
        c.beginPath();
        c.moveTo(x - w * 0.3, y - l);
        c.bezierCurveTo(x + 8, y - l * 0.66, x - 9, y - l * 0.33, x - w, y);
        c.lineTo(x + w, y);
        c.bezierCurveTo(x - 9 + w * 1.8, y - l * 0.33, x + 8 + w, y - l * 0.66, x + w * 0.3, y - l);
        c.closePath();
        c.fillStyle = fade(0, y - l, 0, y, [[0, "rgba(238,248,243,0)"], [1, "rgba(238,248,243,.34)"]]);
        c.fill();
        bead(x, y, w * 1.45, w * 2.2);
      }
      headline(80, 620, 176);
    },

    /** The person's own photo, with a line running through it like a pulse. */
    portrait() {
      cover(kit.own, 0, 0, W, 1180, 0.5, 0.25);
      wash(620, 1180, [[0, alpha(t.bg, 0)], [0.62, alpha(t.bg, 0.8)], [1, t.bg]]);
      const y = 965;
      const line: Pt[] = [[-20, y], [628, y], [664, y - 26], [694, y + 16], [728, y - 190], [778, y + 58], [812, y - 34], [846, y], [1220, y]];
      c.save();
      c.shadowColor = t.pop;
      c.shadowBlur = 40;
      path(line, t.pop, 11);
      c.restore();
      path(line, "rgba(255,255,255,.7)", 4);
      headline(1052, 270, 150);
    },

    /** The person's own photo filling the frame, headline low where a face usually isn't. */
    photo() {
      cover(kit.own, 0, 0, W, H, 0.5, 0.3);
      const top = headline(0, 470, 158, { dry: true });
      const y = 1310 - top;
      wash(Math.max(0, y - 420), H, [[0, alpha(t.bg, 0)], [0.45, alpha(t.bg, 0.72)], [0.8, alpha(t.bg, 0.93)], [1, alpha(t.bg, 0.98)]]);
      headline(y, 470, 158);
    },

    /** Three apps we have shipped, already on our public site. */
    launches() {
      const top = 520;
      const k = 90;
      const xs = [-120, 388, 796, 1330];
      const strips: [string, number, number][] = [["wedge", 0, 0], ["fellas", 0.5, 0.3], ["ace", 0.5, 0.45]];
      strips.forEach(([n, fx, fy], i) => {
        const a = xs[i];
        const b = xs[i + 1];
        inside(
          () => {
            c.moveTo(a + k + 7, top);
            c.lineTo(b + k - 7, top);
            c.lineTo(b - k - 7, H);
            c.lineTo(a - k + 7, H);
            c.closePath();
          },
          () => cover(kit.photos[n], Math.max(a - k, -20), top, b - a + k * 2, H - top, fx, fy),
        );
      });
      wash(1200, H, [[0, alpha(t.bg, 0)], [0.75, alpha(t.bg, 0.9)], [1, alpha(t.bg, 0.97)]]);
      headline(74, 400, 164);
    },

    /** A pile of claim forms. items = what each form is for. */
    forms() {
      const cols = ["#0A1932", "#B4232C", "#1F6B4A", "#7A3E9D", "#C2570C", "#0F6E84", "#2B4BC9", "#8A1F5C", "#4B5563", "#956A00"];
      const tint = ["#FFFFFF", "#FFF8DF", "#FFFFFF", "#EEF7F0", "#FFFFFF", "#FDEFF1", "#FFFFFF", "#EFF4FF"];
      c.fillStyle = fade(0, 0, W, H, isDark(t.bg) ? [[0, "rgba(255,255,255,.10)"], [1, "rgba(0,0,20,.28)"]] : [[0, "rgba(255,255,255,.6)"], [1, "rgba(10,25,50,.10)"]]);
      c.fillRect(0, 0, W, H);
      const r = random(97);
      const list = items.length ? items.slice(0, 10) : ["Claim"];
      const n = list.length;
      const P: [number, number, number][] = [[206, 742, -0.1], [478, 706, 0.05], [752, 742, -0.045], [992, 716, 0.1], [214, 1010, 0.08], [990, 984, -0.075], [470, 1012, -0.06], [736, 1108, 0.065], [262, 1296, -0.05], [962, 1300, 0.06], [610, 1276, 0.015]];
      const use = n >= 10 ? [...P.slice(0, 8), P[8], P[10]] : P.slice(-n);
      list.forEach((s, i) => {
        const [x, y, a] = use[i];
        const col = cols[i % 10];
        turned(x, y, a + (r() - 0.5) * 0.03, () => {
          const w = 400;
          const h = 540;
          drop(40, 18, 0.38, () => box(-w / 2, -h / 2, w, h, 4, tint[i % 8]));
          c.save();
          c.translate(-w / 2, -h / 2);
          if (i % 3 === 0) {
            c.fillStyle = col;
            c.fillRect(0, 0, w, 122);
            label(s, 26, 50, w - 52, 52, "#fff", 800);
            label("WARRANTY CLAIM FORM", 27, 95, w - 54, 21, "rgba(255,255,255,.82)", 600, "left", MONO);
          } else if (i % 3 === 1) {
            label(s, 26, 56, w - 130, 52, col, 700, "left", SERIF);
            label("Claim for repair", 27, 100, w - 120, 22, "#5b6577", 500);
            box(w - 92, 26, 66, 66, 33, null, col, 5);
            tick(w - 60, 60, 24, col, 5);
            path([[26, 128], [w - 26, 128]], col, 4);
          } else {
            box(20, 20, w - 40, 92, 0, null, col, 4);
            label(s.toUpperCase(), w / 2, 55, w - 70, 42, col, 700, "center", MONO);
            label(`FORM ${11 + i * 7}B  PART 1 OF 4`, w / 2, 92, w - 70, 19, "#5b6577", 500, "center", MONO);
          }
          let fy = 154;
          for (let q = 0; q < 7 && fy < h - 50; q++) {
            const two = r() > 0.5;
            c.fillStyle = "#8b95a6";
            c.fillRect(26, fy, 70 + r() * 70, 7);
            box(26, fy + 15, two ? 166 : 348, 40, 2, "rgba(255,255,255,.7)", "#b9c2d0", 2);
            if (two) {
              c.fillStyle = "#8b95a6";
              c.fillRect(208, fy, 80, 7);
              box(208, fy + 15, 166, 40, 2, "rgba(255,255,255,.7)", "#b9c2d0", 2);
            }
            fy += 74;
          }
          c.restore();
        });
      });
      wash(1280, H, [[0, alpha(t.bg, 0)], [0.62, alpha(t.bg, 0.95)], [1, t.bg]]);
      headline(76, 370, 160);
    },

    /** A chat with an AI builder. items = [prompt, reply, ...what it left out]. */
    prompt() {
      const onDark = isDark(t.bg);
      glow(1000, 620, 900, dark.pop, onDark ? 0.34 : 0.18);
      const [q = "", a = "", ...miss] = items;
      const y = 560;
      c.font = `600 50px ${SANS}`;
      const qw = Math.min(900, c.measureText(q).width + 96);
      const bubble = tone === 1 ? dark.bg : bright.bg;
      drop(50, 20, 0.35, () => box(W - M - qw, y, qw, 122, 44, bubble));
      label(q, W - M - qw + 48, y + 63, qw - 96, 50, isDark(bubble) ? "#fff" : "#0C0C12", 600);
      dot(M + 38, y + 214, 38, onDark ? "#fff" : "#0C0C12");
      c.fillStyle = onDark ? t.bg : "#fff";
      turned(M + 38, y + 214, 0, () => {
        c.beginPath();
        for (let i = 0; i < 8; i++) {
          const an = (i * Math.PI) / 4;
          const rr = i % 2 ? 7 : 24;
          c.lineTo(Math.cos(an) * rr, Math.sin(an) * rr);
        }
        c.closePath();
        c.fill();
      });
      label(a, M + 100, y + 216, 900, 50, t.ink, 500);
      const left = miss.slice(0, 5);
      const n = Math.max(1, left.length);
      const cy = y + 306;
      const rh = Math.min(104, 440 / n);
      const ch = 46 + rh * n;
      if (left.length === 0) return void headline(80, 420, 186);
      drop(70, 30, 0.4, () => box(M, cy, W - M * 2, ch, 32, onDark ? "#191A24" : "#fff"));
      box(M, cy, W - M * 2, ch, 32, null, onDark ? "rgba(255,255,255,.13)" : "rgba(12,12,18,.14)", 2);
      left.forEach((s, i) => {
        const yy = cy + 23 + rh * (i + 0.5);
        if (i) {
          c.fillStyle = onDark ? "rgba(255,255,255,.10)" : "rgba(12,12,18,.10)";
          c.fillRect(M + 40, yy - rh / 2, W - M * 2 - 80, 2);
        }
        box(M + 42, yy - 23, 46, 46, 11, null, "#FF6B5E", 5);
        label(s, M + 120, yy + 2, 600, 46, onDark ? "#F6F4EE" : "#0C0C12", 600);
        label("Not checked", W - M - 40, yy + 2, 240, 31, onDark ? "#FF8D82" : "#C6362A", 600, "right");
      });
      headline(80, 420, 186);
    },

    /** A number that stops short. items = [number, ...what's missing]. */
    eighty() {
      const [num = "80%", ...miss] = items;
      let size = 760;
      do c.font = `700 ${size}px ${headFont}`;
      while (c.measureText(num).width > 1110 && (size -= 6) > 100);
      const w = c.measureText(num).width;
      const x = (W - w) / 2;
      const base = 1010;
      const cut = Math.min(0.95, Math.max(0.05, (parseFloat(num) || 80) / 100));
      const xx = x + w * cut;
      c.textBaseline = "alphabetic";
      c.lineJoin = "round";
      inside(
        () => c.rect(xx, 0, W, H),
        () => {
          c.strokeStyle = t.ink;
          c.lineWidth = 5;
          c.setLineDash([4, 13]);
          c.lineCap = "round";
          c.strokeText(num, x, base);
        },
      );
      inside(
        () => c.rect(0, 0, xx, H),
        () => {
          c.fillStyle = t.pop;
          c.fillText(num, x, base);
        },
      );
      path([[xx, base - size * 0.84], [xx, base + 36]], t.ink, 6);
      dot(xx, base - size * 0.84, 15, t.ink);
      miss.slice(0, 6).forEach((s, i) => {
        const cx = M + (i % 2) * 540;
        const yy = 1118 + Math.floor(i / 2) * 78;
        box(cx, yy - 23, 46, 46, 11, null, t.ink, 5);
        label(s, cx + 72, yy + 2, 420, 46, t.ink, 600);
      });
      headline(78, 350, 158);
    },

    /** A phone at 3am. items = [time, day label, ...notifications]. */
    alerts() {
      glow(600, 1150, 900, dark.pop, 0.32);
      const [time = "03:12", day = "", ...msgs] = items;
      phone(215, 430, 770, 1500, null, (w, h) => {
        c.fillStyle = fade(0, 0, 0, h, [[0, "#1B1748"], [0.4, "#3B2F86"], [0.75, "#A2527F"], [1, "#E88A5A"]]);
        c.fillRect(0, 0, w, h);
        c.fillStyle = "rgba(8,6,28,.30)";
        c.fillRect(0, 0, w, h);
        label(day, w / 2, 138, 500, 42, "rgba(255,255,255,.92)", 600, "center");
        label(time, w / 2, 264, 640, 196, "#fff", 700, "center");
        msgs.slice(0, 4).forEach((m, i) => {
          const [app, ...rest] = m.split(":");
          const title = rest.length ? app.trim() : "Your app";
          const body = rest.length ? rest.join(":").trim() : m;
          const y = 396 + i * 152;
          box(24, y, w - 48, 138, 36, "rgba(246,245,252,.94)");
          box(48, y + 27, 84, 84, 21, ["#E5484D", "#4F46E5", "#12A150", "#F2994A"][i % 4]);
          label(title[0] ?? "!", 90, y + 71, 60, 46, "#fff", 800, "center");
          label(title, 156, y + 45, 380, 29, "#4a4a5c", 700);
          label("now", w - 52, y + 45, 80, 25, "#77778a", 500, "right");
          label(body, 156, y + 90, w - 216, 38, "#0C0C12", 700);
        });
      });
      wash(1296, H, [[0, alpha(t.bg, 0)], [0.45, alpha(t.bg, 0.96)], [1, t.bg]]);
      headline(74, 340, 156);
    },

    /** Messy code. items = lines of code. */
    code() {
      const lines = items.slice(0, 12);
      const fs = 37;
      const lh = 62;
      const eh = 128 + Math.max(7, lines.length) * lh;
      const word = "const|let|if|else|return|await|async|function|true|false|null|try|catch|import|from";
      const keyword = new RegExp(`^(?:${word})$`);
      const tokens = new RegExp(`//.*|/\\*.*?\\*/|"[^"]*"|'[^']*'|\\b(?:${word})\\b|\\b\\d+\\b|[A-Za-z_$][\\w$]*(?=\\()|\\s+|[^\\s"'/\\w]+|\\w+|.`, "g");
      turned(700, 960, -0.04, () => {
        c.translate(-628, -eh / 2 + 10);
        drop(90, 40, 0.42, () => box(0, 0, 1400, eh, 26, "#12131C"));
        inside(
          () => c.roundRect(0, 0, 1400, eh, 26),
          () => {
            c.fillStyle = "#1C1E2B";
            c.fillRect(0, 0, 1400, 78);
            ["#FF5F57", "#FEBC2E", "#28C840"].forEach((k, i) => dot(46 + i * 38, 39, 12, k));
            box(180, 14, 610, 64, [14, 14, 0, 0], "#12131C");
            label("final_v3_REAL_use_this.tsx", 212, 47, 540, 29, "#E6E6F0", 500, "left", MONO);
            lines.forEach((s, i) => {
              const y = 132 + i * lh;
              label(String(i + 41), 92, y, 60, 29, "#4d5068", 400, "right", MONO);
              const comment = /^\s*(?:\/\/|\{?\/\*)/.test(s);
              if (comment) {
                c.fillStyle = "rgba(255,216,77,.09)";
                c.fillRect(112, y - 30, 1300, 60);
              }
              let x = 132;
              c.font = `500 ${fs}px ${MONO}`;
              c.textBaseline = "middle";
              for (const m of s.matchAll(comment ? /^.*$/g : tokens)) {
                const p = m[0];
                c.fillStyle = /^\s*\{?(?:\/\/|\/\*)/.test(p)
                  ? "#FFD84D"
                  : /^["']/.test(p)
                    ? "#8CE99A"
                    : keyword.test(p)
                      ? "#B4A7FF"
                      : /^\d/.test(p)
                        ? "#FF9E64"
                        : /^[A-Za-z_$]/.test(p) && s[(m.index ?? 0) + p.length] === "("
                          ? "#7CC7FF"
                          : "#DCDDEA";
                c.fillText(p, x, y);
                x += c.measureText(p).width;
              }
            });
          },
        );
      });
      headline(78, 400, 176);
    },

    /** The question small, the answer huge. items = [answer, second answer, closing line]. */
    say() {
      const [a = "", b = "", end = ""] = items;
      if (!a) return void headline(96, 1080, 260);
      const y = block(art.head, M, 84, 980, 230, 88, t.ink, { font: headFont, weight: serif ? 500 : 700, lh: 1.06, em: -0.015, balance: true }) + 44;
      const big: BlockOptions = { font: headFont, weight: headWeight, lh: 0.9, em: -0.035 };
      const floor = end && at.pages > 1 ? 1210 : 1270;
      const mid = block(a, M - 8, y, W - M * 2 + 8, b ? (floor - y) / 2 : floor - y, 330, t.ink, big);
      if (b) block(b, M - 8, mid + 14, W - M * 2 + 8, floor - mid - 14, 330, t.pop, big);
      if (end) label(end, W - M, at.pages > 1 ? 1296 : 1412, at.pages > 1 ? 1056 : 620, 42, t.ink, 600, "right");
    },

    /** One step of a carousel: a huge number, a rule that runs into the next page, the point. */
    point() {
      const n = String(Math.max(1, at.page - 1));
      c.font = `${headWeight} 520px ${headFont}`;
      c.textBaseline = "alphabetic";
      c.fillStyle = t.pop;
      c.fillText(n, M - 20, 470);
      c.fillStyle = alpha(t.ink.length === 7 ? t.ink : "#FFFFFF", 0.28);
      c.fillRect(0, 560, W, 3);
      const body = items[0] ?? "";
      const y = block(art.head, M, 640, W - M * 2, body ? 420 : 620, body ? 152 : 158, t.ink, { font: headFont, weight: headWeight, lh: serif ? 1.02 : 1.05, em: headEm, accent: t.pop, balance: true });
      if (body) block(body, M, y + 48, 1010, 1310 - y - 48, 60, alpha(t.ink, 0.86), { font: SANS, weight: 500, lh: 1.36 });
    },

    /** The last page: the question, and where to answer it. items = [closing line]. */
    close() {
      glow(1080, 1240, 900, t.pop, 0.2);
      headline(110, 860, 230);
      const line = items[0] ?? "";
      if (!line) return;
      c.font = `600 50px ${SANS}`;
      const w = Math.min(W - M * 2, c.measureText(curly(line)).width + 170);
      box(M, 1130, w, 124, 24, t.ink);
      label(line, M + 48, 1193, w - 160, 50, t.bg, 600);
      const ax = M + w - 66;
      path([[ax, 1168], [ax, 1216]], t.bg, 7);
      path([[ax - 20, 1197], [ax, 1217], [ax + 20, 1197]], t.bg, 7);
    },
  };
  scenes[art.kind]();

  c.save();
  c.globalAlpha = 0.075;
  c.globalCompositeOperation = "overlay";
  c.fillStyle = c.createPattern(grainTile(), "repeat")!;
  c.fillRect(0, 0, W, H);
  c.restore();

  // ── Signature and page marks ───────────────────────────────────────────────
  logo(ground, M, 1412, at.pages > 1 ? 380 : 420, 62);
  if (at.pages > 1) {
    const ink = isDark(ground) ? "#FFFFFF" : dark.bg;
    const pop = contrastRatio(t.pop, ground) >= 2 ? t.pop : ink;
    const last = at.page === at.pages;
    label(`${at.page} / ${at.pages}`, last ? W - M : W - M - 96, 1413, 200, 34, alpha(ink, 0.8), 600, "right", MONO);
    if (!last) {
      dot(W - M - 34, 1412, 34, pop);
      const arrow = contrastRatio(pop, "#FFFFFF") >= contrastRatio(pop, "#0C0C12") ? "#FFFFFF" : "#0C0C12";
      path([[W - M - 49, 1412], [W - M - 19, 1412]], arrow, 6);
      path([[W - M - 31, 1400], [W - M - 19, 1412], [W - M - 31, 1424]], arrow, 6);
    }
    c.fillStyle = alpha(ink, 0.18);
    c.fillRect(0, H - 12, W, 12);
    c.fillStyle = pop;
    c.fillRect(0, H - 12, (W * at.page) / at.pages, 12);
  }
  return cv;
}
