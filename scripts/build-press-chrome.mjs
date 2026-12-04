#!/usr/bin/env node
/**
 * Generate `press-chrome.generated.css` — the Press editor's chrome CSS, scoped.
 *
 * WHY THIS EXISTS
 * `@casualoffice/docs/styles.css` opens with a bare `:root { … }` block of 95 custom properties,
 * and 18 of them are names Foundry and Tailwind already own: `--font-display`, `--font-sans`,
 * `--font-mono`, the `--text-*` scale, `--leading-*`, `--tracking-*`, `--radius-*` and the two
 * easings. Importing that sheet therefore re-declares the design system's own primitives at the
 * document root, so every Foundry heading loses its serif and every `text-xs` / `rounded-md` /
 * `ease-out` utility in the app quietly changes — on any page while the editor's CSS is live,
 * not only inside the editor (§216).
 *
 * So this rewrites that one selector to `.ep-root`, the editor's own root element. The tokens
 * still reach the whole editor, including its dialogs, and reach nothing else.
 *
 * Run by hand after upgrading `@casualoffice/docs`; the output is a committed artifact, and
 * `press-chrome.test.ts` fails if it drifts from the installed package.
 *
 *   node scripts/build-press-chrome.mjs
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

export const SOURCE = require.resolve('@casualoffice/docs/styles.css', { paths: [process.cwd()] })
export const OUT = join(process.cwd(), 'src', 'components', 'docs-suite', 'press-chrome.generated.css')

const BANNER = `/*
 * GENERATED — do not edit. Run \`node scripts/build-press-chrome.mjs\` after upgrading
 * @casualoffice/docs. This is that package's styles.css with its bare \`:root\` block rescoped to
 * \`.ep-root\`, so its 95 custom properties cannot re-declare Foundry's and Tailwind's own tokens
 * at the document root. See the script, and §216.
 */
`

/**
 * Where the package's own font files are served from once copied into `public/`.
 *
 * The stylesheet references them RELATIVELY (`url(fonts/Carlito-Regular.woff2)`), which resolves
 * against the sheet's own location — so a copy living under `src/` cannot find them and the build
 * fails with "Can't resolve ./fonts/…". They are copied beside the Press embedding fonts and the
 * urls made absolute. `public/` because the Dockerfile copies it wholesale, where a standalone
 * Next build traces only the files it can see (the same reason §209's .ttf files live there).
 */
export const FONT_DIR = join(process.cwd(), 'public', 'fonts', 'press-chrome')
const FONT_URL = '/fonts/press-chrome/'

/** Rescope every TOP-LEVEL bare `:root` selector. Selectors that merely mention it are left be. */
export function scopeRootBlocks(css) {
  let count = 0
  const out = css.replace(/(^|\})(\s*):root(\s*\{)/g, (whole, before, gap, after) => {
    count += 1
    return `${before}${gap}.ep-root${after}`
  })
  return { css: out, count }
}

/** Point `url(fonts/…)` at the copies in `public/`. */
export function absoluteFontUrls(css) {
  const names = new Set()
  const out = css.replace(/url\((['"]?)fonts\/([^)'"]+)\1\)/g, (whole, quote, file) => {
    names.add(file)
    return `url(${FONT_URL}${file})`
  })
  return { css: out, names: [...names] }
}

<<<<<<< HEAD
/**
 * The faces a Press DOCUMENT asks for by name, copied so the editor's canvas can render them.
 *
 * A .docx names its fonts; the Foundry editor renders those names as CSS. Foundry loads Fraunces
 * under the family "Fraunces **Variable**" (that is what @fontsource-variable calls it), so a run
 * asking for plain "Fraunces" — which is the name Word needs — matched nothing and the cover title
 * came out in the browser's fallback sans (§218). These are published under the exact names the
 * documents use.
 */
export const DOC_FACES = [
  ['@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2', 'Fraunces.woff2'],
  ['@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2', 'Fraunces-Italic.woff2'],
  ['@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'Inter.woff2'],
  ['@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2', 'JetBrainsMono.woff2'],
]

=======
>>>>>>> origin/main
export function generate() {
  const source = readFileSync(SOURCE, 'utf8')
  const { css: scoped, count } = scopeRootBlocks(source)
  if (count === 0) throw new Error('no bare :root block found — has the package changed shape?')
  const { css, names } = absoluteFontUrls(scoped)
  if (names.length === 0) throw new Error('no font urls found — has the package changed shape?')
  return { text: BANNER + css, count, names }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const { text, count, names } = generate()
  mkdirSync(FONT_DIR, { recursive: true })
  for (const name of names) copyFileSync(join(SOURCE, '..', 'fonts', name), join(FONT_DIR, name))
<<<<<<< HEAD
  for (const [from, to] of DOC_FACES) {
    copyFileSync(require.resolve(from, { paths: [process.cwd()] }), join(FONT_DIR, to))
  }
=======
>>>>>>> origin/main
  writeFileSync(OUT, text)
  console.log(
    `press-chrome.generated.css  ${(text.length / 1024).toFixed(0)}KB  ` +
      `(${count} :root block(s) rescoped, ${names.length} font file(s) copied)`,
  )
}
