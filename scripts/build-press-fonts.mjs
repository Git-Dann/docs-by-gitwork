#!/usr/bin/env node
/**
 * Regenerate the Press embedding fonts in `public/fonts/press`.
 *
 * Run by hand, not by the build: the .ttf files are committed artifacts, so neither CI nor the
 * running server needs a WOFF2 decoder. This only has to run when a face changes.
 *
 *   npm i --no-save wawoff2 @fontsource/inter @fontsource/jetbrains-mono @fontsource/fraunces
 *   node scripts/build-press-fonts.mjs
 *
 * Foundry's own fonts come from `@fontsource*`, which ships WOFF2 only, and Word reads TrueType —
 * hence the conversion. Inter is taken from the NON-variable package on purpose: the variable font
 * Foundry uses on the web would embed as a variable TTF, which Word handles poorly.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decompress } from 'wawoff2'

const OUT = join(process.cwd(), 'public', 'fonts', 'press')
const JOBS = [
  ['@fontsource/inter/files/inter-latin-400-normal.woff2', 'Inter-Regular.ttf'],
  ['@fontsource/inter/files/inter-latin-700-normal.woff2', 'Inter-Bold.ttf'],
  ['@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', 'JetBrainsMono-Regular.ttf'],
  ['@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2', 'DMSerifDisplay-Regular.ttf'],
  // Fraunces is the face the house Gitwork template sets its cover title in (§214). Three cuts:
  // the title is bold, its accent continuation is italic, and the regular is the fallback Word
  // uses if a run asks for neither.
  ['@fontsource/fraunces/files/fraunces-latin-400-normal.woff2', 'Fraunces-Regular.ttf'],
  ['@fontsource/fraunces/files/fraunces-latin-700-normal.woff2', 'Fraunces-Bold.ttf'],
  ['@fontsource/fraunces/files/fraunces-latin-400-italic.woff2', 'Fraunces-Italic.ttf'],
]

for (const [source, out] of JOBS) {
  const ttf = await decompress(readFileSync(join(process.cwd(), 'node_modules', source)))
  writeFileSync(join(OUT, out), Buffer.from(ttf))
  // `00010000` is the sfnt version tag; anything else means the decode went wrong.
  const tag = Buffer.from(ttf.slice(0, 4)).toString('hex')
  if (tag !== '00010000') throw new Error(`${out} is not TrueType (${tag})`)
  console.log(`${out}  ${(ttf.length / 1024).toFixed(0)}KB`)
}
