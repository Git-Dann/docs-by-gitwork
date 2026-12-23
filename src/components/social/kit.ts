"use client";

/**
 * Gets a social image's ingredients (§444) and turns it into files: the brand, its typeface and
 * logos, the photographs, then a PNG, a carousel PDF or a zip. All in the browser; nothing is
 * uploaded or stored.
 *
 * PNGs are kept for a short while (`made`), so by the time someone presses Copy the file they are
 * looking at already exists. That matters: a browser only allows a copy within a moment of the click.
 */

import { apiFetch } from "@/lib/api";
import { ensureBrandFonts } from "@/lib/studio-fonts";
import type { SceneKind } from "@/lib/social/scenes";
import type { SocialArt, SocialBrand } from "@/types/social";
import { drawArt, H, plainHead, W, type DrawKit, type LoadedLogo } from "./draw";

/** Families the app already ships, by the name a design system would call them. */
const BUNDLED: Record<string, string> = {
  inter: "Inter Variable",
  archivo: "Archivo Variable",
  fraunces: "Fraunces Variable",
  montserrat: "Montserrat Variable",
  manrope: "Manrope Variable",
  sora: "Sora Variable",
  poppins: "Poppins",
  "space grotesk": "Space Grotesk Variable",
  "playfair display": "Playfair Display Variable",
  "dm serif display": "DM Serif Display",
  "jetbrains mono": "JetBrains Mono Variable",
};

const HOUSE_PHOTOS: Partial<Record<SceneKind, string[]>> = {
  note: ["laptop"],
  desk: ["desk"],
  rain: ["caravans"],
  tracker: ["caravans"],
  launches: ["wedge", "fellas", "ace"],
};

const images = new Map<string, Promise<HTMLImageElement | undefined>>();
function loadImage(src: string): Promise<HTMLImageElement | undefined> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((done) => {
      const i = new Image();
      i.onload = () => done(i);
      i.onerror = () => {
        images.delete(src);
        done(undefined);
      };
      i.src = src;
    });
    images.set(src, p);
  }
  return p;
}

/** How light a logo is and whether it can be recoloured, from its own pixels. */
function studyLogo(img: HTMLImageElement): LoadedLogo {
  const w = 120;
  const h = Math.max(8, Math.round((w * (img.naturalHeight || 30)) / (img.naturalWidth || 120)));
  const k = document.createElement("canvas");
  k.width = w;
  k.height = h;
  const g = k.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0;
  let solid = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    solid++;
    sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  }
  return { img, light: solid ? sum / solid : 0, clear: solid < w * h * 0.92 };
}

type BrandKit = Omit<DrawKit, "photos" | "own">;
const brands = new Map<string, Promise<BrandKit>>();

function loadBrandKit(slug: string, forId: string): Promise<BrandKit> {
  const key = `${forId}:${slug}`;
  let p = brands.get(key);
  if (!p) {
    p = (async () => {
      const b = await apiFetch<SocialBrand>(`/api/social/brands/${encodeURIComponent(slug)}?for=${encodeURIComponent(forId)}`);
      const bundled = b.family ? BUNDLED[b.family.toLowerCase()] : null;
      if (b.family && !bundled) await ensureBrandFonts([{ family: b.family, weights: [b.weight] }]);
      const logos = (await Promise.all(b.logos.map(loadImage))).filter((i): i is HTMLImageElement => !!i).map(studyLogo);
      return {
        name: b.name,
        tones: b.tones,
        weight: b.weight,
        face: b.family ? `"${bundled ?? b.family.replace(/"/g, "")}", "Inter Variable", Arial, sans-serif` : null,
        logos,
      };
    })();
    p.catch(() => brands.delete(key));
    brands.set(key, p);
  }
  return p;
}

let fontsReady: Promise<unknown> | null = null;
function houseFonts(): Promise<unknown> {
  fontsReady ??= Promise.all(
    ['500 40px "Fraunces Variable"', '700 40px "Fraunces Variable"', '700 40px "Caveat Variable"', '500 40px "Inter Variable"', '800 40px "Inter Variable"', '500 40px "JetBrains Mono Variable"'].map((f) =>
      document.fonts.load(f).catch(() => null),
    ),
  );
  return fontsReady;
}

async function render(art: SocialArt, page: number, pages: number, forId: string): Promise<HTMLCanvasElement> {
  const names = HOUSE_PHOTOS[art.kind] ?? [];
  const [kit, own, ...photos] = await Promise.all([
    // A brand taken away since the post was written: sign it as ourselves rather than show nothing.
    loadBrandKit(art.brand, forId).catch(() => loadBrandKit("house", forId)),
    art.photo ? loadImage(`/api/social/photos/${art.photo}`) : undefined,
    ...names.map((n) => loadImage(`/social/${n}.jpg`)),
    houseFonts(),
  ]);
  if (kit.face) await document.fonts.load(`${kit.weight} 40px ${kit.face.split(",")[0]}`).catch(() => null);
  return drawArt(art, { ...kit, own, photos: Object.fromEntries(names.map((n, i) => [n, photos[i] as HTMLImageElement | undefined])) }, { page, pages });
}

/** The canvas is emptied once its file is made: at 7MB each, a phone runs out if a page of them linger. */
const toBlob = (cv: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((done, fail) =>
    cv.toBlob(
      (b) => {
        cv.width = cv.height = 0;
        if (b) done(b);
        else fail(new Error("The image couldn't be made."));
      },
      type,
      quality,
    ),
  );

const made = new Map<string, Promise<Blob>>();
const KEEP = 40;

/** One image as a PNG. The same promise for the same words, so a preview and a copy share one file. */
export function pngOf(art: SocialArt, page: number, pages: number, forId: string): Promise<Blob> {
  const key = JSON.stringify([art, page, pages, forId]);
  const had = made.get(key);
  if (had) {
    made.delete(key);
    made.set(key, had);
    return had;
  }
  const p = render(art, page, pages, forId).then((cv) => toBlob(cv, "image/png"));
  p.catch(() => made.delete(key));
  made.set(key, p);
  if (made.size > KEEP) made.delete(made.keys().next().value!);
  return p;
}

export function fileName(owner: string, art: SocialArt, date: string | null): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return [date, slug(owner.split(" ")[0] ?? ""), slug(plainHead(art.head)).slice(0, 40)].filter(Boolean).join("-") || "post";
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The pages as one PDF: what LinkedIn turns into a swipeable carousel. JPEG pages keep it small. */
export async function carouselPdf(slides: SocialArt[], title: string, forId: string): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  for (let i = 0; i < slides.length; i++) {
    const cv = await render(slides[i], i + 1, slides.length, forId);
    const jpg = await pdf.embedJpg(await (await toBlob(cv, "image/jpeg", 0.93)).arrayBuffer());
    pdf.addPage([W, H]).drawImage(jpg, { x: 0, y: 0, width: W, height: H });
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

export async function carouselFiles(slides: SocialArt[], name: string, forId: string): Promise<File[]> {
  const blobs = await Promise.all(slides.map((s, i) => pngOf(s, i + 1, slides.length, forId)));
  return blobs.map((b, i) => new File([b], slides.length > 1 ? `${name}-${i + 1}.png` : `${name}.png`, { type: "image/png" }));
}

export async function carouselZip(slides: SocialArt[], name: string, forId: string): Promise<Blob> {
  const { zipSync } = await import("fflate");
  const files = await carouselFiles(slides, name, forId);
  const entries = await Promise.all(files.map(async (f) => [f.name, new Uint8Array(await f.arrayBuffer())] as const));
  // PNGs don't get any smaller, so store them as they are.
  return new Blob([new Uint8Array(zipSync(Object.fromEntries(entries), { level: 0 }))], { type: "application/zip" });
}

/** Shrink a chosen photo to what an image can use, before it is uploaded. */
export async function shrinkPhoto(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((done, fail) => {
      const i = new Image();
      i.onload = () => done(i);
      i.onerror = () => fail(new Error("That file isn't a photo this browser can open. Try a JPEG or PNG."));
      i.src = url;
    });
    const s = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const k = document.createElement("canvas");
    k.width = Math.round(img.naturalWidth * s);
    k.height = Math.round(img.naturalHeight * s);
    k.getContext("2d")!.drawImage(img, 0, 0, k.width, k.height);
    return new File([await toBlob(k, "image/jpeg", 0.86)], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
