#!/usr/bin/env node
/**
 * Round the corners off the Gitwork marks for the Press cover.
 *
 * `public/gitwork-mark*.png` are SQUARE images of a circular mark — the corners are opaque, which
 * is invisible on a white page and reads as a pale box on the Press cover's dark panel. This masks
 * them to a true circle with an alpha channel. Run by hand; the outputs are committed artifacts.
 *
 *   node scripts/build-press-marks.mjs
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pw from '/opt/node-tools/node_modules/playwright/index.js'

const JOBS = [
  ['gitwork-mark-light.png', 'brand/gitwork-mark-round-light.png'],
  ['gitwork-mark.png', 'brand/gitwork-mark-round-dark.png'],
]

const browser = await pw.chromium.launch()
const page = await browser.newPage()
await page.setContent('<!doctype html><title>mask</title>')
for (const [src, out] of JOBS) {
  const b64 = (await import('node:fs')).readFileSync(join(process.cwd(), 'public', src)).toString('base64')
  const data = await page.evaluate(async (raw) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + raw
    await img.decode()
    const size = Math.max(img.width, img.height) * 4
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const ctx = c.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, size, size)
    // Keep only what falls inside the circle; the corners become transparent.
    ctx.globalCompositeOperation = 'destination-in'
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    ctx.fill()
    return c.toDataURL('image/png').split(',')[1]
  }, b64)
  writeFileSync(join(process.cwd(), 'public', out), Buffer.from(data, 'base64'))
  console.log(`${out}  ${(Buffer.from(data, 'base64').length / 1024).toFixed(0)}KB`)
}
await browser.close()
