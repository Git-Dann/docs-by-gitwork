/*
 * Copyright (c) 2026 Casual Office. All rights reserved.
 */

/**
 * Foreign-format handling for File → Open and File → Export As.
 *
 * ⚠️ Gitwork (§247): the WASM converter behind this is GONE from this fork.
 *
 * It was `@schnsrw/core` — ~7MB of WebAssembly, one maintainer, last released May 2026 — run
 * from a worker to turn `.odt` / `.md` / `.txt` into DOCX and back. It was also **the only
 * reason this repo had a `webpack()` hook in `next.config.ts`**: its worker does
 * `import "…_bg.wasm"`, which needs `experiments.asyncWebAssembly` + `layers`, and its compiled
 * output resolves the binary relative to the wrong directory, so it needed an alias on top. A
 * webpack hook is what keeps Next off Turbopack, and Turbopack is where Next 16's build-memory
 * wins are — on an image build that already needs an 8GB heap, that is not a small thing.
 *
 * What it bought: opening a client's `.odt`, and "Export as" to those three formats. Foundry's
 * Press documents are `.docx` from the Gitwork template; nothing in Foundry calls any export
 * below, and a client sending an `.odt` has not happened.
 *
 * So the module keeps its SHAPE — the same exports, the same signatures — and the editor's three
 * call sites are untouched. DOCX still passes through exactly as before (it never went near the
 * worker). A foreign format now fails with a sentence a person can act on, instead of silently
 * being fed to the DOCX zip parser and rendering as garbage, which is the bug this module was
 * written to fix in the first place.
 *
 * Bringing it back: restore the worker from history, re-add `@schnsrw/core`, its tsup entry and
 * the two `rewriteWorkerUrls` plugins, and the webpack experiments + alias. Better: convert
 * `.md`/`.txt` with `src/server/documents/press-body.ts`, which is OURS and already turns
 * markdown into OOXML (§238) — no WASM, and no bundler hook.
 */

/** The formats the editor knows about. Was `@schnsrw/core`'s own union; now stated here. */
export type Format = 'docx' | 'odt' | 'md' | 'txt' | 'pdf';

/** Format that is NOT the native path. DOCX stays on it. */
export type ForeignFormat = Exclude<Format, 'docx' | 'pdf'>;

const FOREIGN_FORMATS: ReadonlySet<ForeignFormat> = new Set(['odt', 'md', 'txt']);

export function isForeignFormat(ext: string): ext is ForeignFormat {
  return FOREIGN_FORMATS.has(ext as ForeignFormat);
}

/** One message, so the three call sites all say the same thing. */
function unsupported(format: string): Error {
  return new Error(
    `This build opens and saves Word documents (.docx) only — ${format} conversion was removed with its WebAssembly converter. Convert the file to .docx first.`,
  );
}

/**
 * Convert from a foreign format to DOCX bytes. File → Open routes here when the file is not a
 * `.docx`. Always refuses now; see the note at the top of this file.
 */
export async function convertToDocx(_bytes: Uint8Array, from: ForeignFormat): Promise<Uint8Array> {
  throw unsupported(`.${from}`);
}

/**
 * Bytes for the editor to parse.
 *
 * DOCX (and anything with no recognised foreign extension) passes through untouched — which is
 * what happened before too: "DOCX passes through, no worker spun up".
 */
export async function toDocxBytes(bytes: ArrayBuffer, fileName?: string): Promise<ArrayBuffer> {
  const fmt = fileName ? formatFromFilename(fileName) : null;
  if (fmt && isForeignFormat(fmt)) throw unsupported(`.${fmt}`);
  return bytes;
}

/** Convert DOCX bytes to a foreign format, for File → Export As. Always refuses now. */
export async function exportDocxAs(
  _docxBytes: Uint8Array,
  to: ForeignFormat,
): Promise<Uint8Array | string> {
  throw unsupported(`.${to}`);
}

/**
 * Sniff a file's format from its bytes.
 *
 * The WASM core did this; a zip magic number is enough for the one case that matters, since a
 * `.docx` is a zip. Anything else is left to `formatFromFilename`.
 */
export async function detectFormat(bytes: Uint8Array): Promise<Format | null> {
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  return zip ? 'docx' : null;
}

/** Viewer-only formats, which never went through the converter. */
export type ViewerFormat = 'rtf' | 'eml';

/** Best-effort guess of the format from a filename. */
export function formatFromFilename(name: string): Format | ViewerFormat | null {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === 'docx' || ext === 'odt' || ext === 'md' || ext === 'txt' || ext === 'pdf') {
    return ext;
  }
  if (ext === 'markdown') return 'md';
  if (ext === 'rtf') return 'rtf';
  if (ext === 'eml') return 'eml';
  // Structured-config / plain-source files open in the source editor (no
  // markdown preview). They're highlighted per-extension by CodeMirror; here
  // they just need to route like .txt rather than the DOCX zip parser.
  if (
    ext === 'yml' ||
    ext === 'yaml' ||
    ext === 'toml' ||
    ext === 'conf' ||
    ext === 'cfg' ||
    ext === 'ini' ||
    ext === 'env' ||
    ext === 'properties'
  ) {
    return 'txt';
  }
  return null;
}
