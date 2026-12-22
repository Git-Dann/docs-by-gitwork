// Builds the icons and banners the marketplace listings ask for (§426), from Foundry's own
// artwork in public/: the square icon (public/foundry-icon.png) and the wordmark
// (public/foundry-logo.svg). Nothing is redrawn, only resized and placed on white.
//
//   npx tsx scripts/marketplace-icons.ts
//
// Writes docs/marketplaces/icons/:
//   foundry-icon-{512,256,128,96,48,32}.png  square app icons (Slack ≥512; Google 32/48/96/128;
//                                            Claude and ChatGPT take the 512)
//   foundry-banner-220x140.png               Google Workspace Marketplace card banner
//   foundry-banner-440x280.png               the same at twice the size

import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const OUT = join(ROOT, "docs/marketplaces/icons");
const ICON = join(ROOT, "public/foundry-icon.png");
const WORDMARK = join(ROOT, "public/foundry-logo.svg");
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

async function main() {
  mkdirSync(OUT, { recursive: true });
  for (const size of [512, 256, 128, 96, 48, 32]) {
    await sharp(ICON)
      .resize(size, size, { fit: "contain", background: WHITE, kernel: "lanczos3" })
      .flatten({ background: WHITE })
      .png()
      .toFile(join(OUT, `foundry-icon-${size}.png`));
  }
  for (const [w, h] of [
    [220, 140],
    [440, 280],
  ]) {
    // The wordmark is 245×64; give it about 70% of the width, centred.
    const logoWidth = Math.round(w * 0.7);
    const logo = await sharp(WORDMARK, { density: 72 * Math.ceil((logoWidth / 245) * 2) })
      .resize({ width: logoWidth })
      .png()
      .toBuffer();
    const meta = await sharp(logo).metadata();
    await sharp({ create: { width: w, height: h, channels: 4, background: WHITE } })
      .composite([{ input: logo, left: Math.round((w - logoWidth) / 2), top: Math.round((h - (meta.height ?? 0)) / 2) }])
      .flatten({ background: WHITE })
      .png()
      .toFile(join(OUT, `foundry-banner-${w}x${h}.png`));
  }
  console.log(`Wrote icons and banners to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
