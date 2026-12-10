/*
 * Copyright (c) 2026 Casual Office. All rights reserved.
 */

import { promises as fs } from 'node:fs';

import { defineConfig } from 'tsup';

/*
 * The two `rewriteWorkerUrls` plugins that used to live here are gone with the WASM converter
 * (§247). They existed solely to repoint `new Worker(new URL('./format-converter.worker.ts', …))`
 * at the compiled sibling, once for the JS output and once more for the dts pass. No source in
 * this package constructs a Worker any more, so there is nothing left to rewrite. (`node:fs`
 * stays: the embed-runtime config below still copies `embed.html` with it.)
 */

// Main library entries — code-split as before. Adding the embed-runtime
// here would mean it shares chunks with `dist/`, which is fine for npm
// consumers but awkward for the static-copy contract in doc 16 (the
// consumer wants 2 self-contained files for `/embed/docs/`, not 100+
// shared chunks). The runtime ships from a second config below.
const mainConfig = defineConfig({
  entry: {
    index: 'src/index.ts',
    react: 'src/react.ts',
    ui: 'src/ui.ts',
    'core-reexport': 'src/core-reexport.ts',
    'headless-reexport': 'src/headless-reexport.ts',
    'core-plugins-reexport': 'src/core-plugins-reexport.ts',
    'mcp-reexport': 'src/mcp-reexport.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  splitting: true,
  sourcemap: false,
  clean: true,
  treeshake: true,
  minify: true,
  external: [
    'react',
    'react-dom',
    'prosemirror-commands',
    'prosemirror-dropcursor',
    'prosemirror-history',
    'prosemirror-keymap',
    'prosemirror-model',
    'prosemirror-state',
    'prosemirror-tables',
    'prosemirror-transform',
    'prosemirror-view',
    // Node-only. `core/src/mcp/server.ts` lazily `await import('readline')`
    // inside startStdioServer(), which only ever runs under Node — but a
    // browser-platform build can't resolve the builtin, so it stays external
    // and the import expression is simply never evaluated in a browser.
    'readline',
    'node:readline',
  ],
  // FOUNDRY (§224): this is a BROWSER library, so esbuild must read each
  // dependency's `browser` field. tsup's default platform is 'node', under
  // which esbuild ignores that field — and pizzip (via docxtemplater) then
  // resolves to `js/node-stream.js` / `js/loadFile.js`, which `require('fs')`.
  // Those land in an eagerly-imported chunk, so the editor threw
  // `Dynamic require of "fs" is not supported` on mount and never rendered.
  // The embed config below already sets this for the same reason.
  platform: 'browser',
  // `noExternal: ['@schnsrw/design-system']` was here. That package is not on
  // npm and was empty in the public repo; its three components now live in
  // `src/design-system/`, so there is nothing left to force-bundle.
  injectStyle: false,
});

// Embed-runtime — the in-iframe entry. Doc 16 §6. One self-contained
// file the consumer copies into `{embedBasePath}/embed-runtime.js`
// alongside `embed.html` (also copied below). Splitting OFF so the
// runtime is a single artifact — consumer ships 2 files total.
const embedRuntimeConfig = defineConfig({
  entry: { 'embed-runtime': 'src/embed-runtime/index.tsx' },
  outDir: 'dist/embed',
  format: ['esm'], // browsers serve ESM via <script type="module">; one format
  dts: true,
  splitting: false,
  sourcemap: false,
  clean: false, // mainConfig owns dist/ clean
  treeshake: true,
  minify: true,
  // Bundle EVERYTHING (react, react-dom, prosemirror) into the runtime —
  // the previous externalisation expected an importmap, which consumers
  // like drive (`<iframe src="…/embed.html">`) don't provide. The bare
  // `import 'react'` failed at runtime in the browser. The iframe is
  // its own runtime context — bundling React there doesn't conflict
  // with the host's copy. Trade-off: the runtime grows to ~10MB+,
  // downloaded once per iframe load (cached after).
  external: [],
  noExternal: [/.*/],
  // Browser target: pick the `browser` field from each dep's package.json
  // so packages with Node/browser splits (nanoid, etc.) load the
  // browser variant. Without this, esbuild grabs `from 'crypto'` from
  // Node forks and the iframe load fails at runtime.
  platform: 'browser',
  target: 'es2020',
  injectStyle: false,
  plugins: [
    // Copy the static embed.html as a sibling so consumers ship two
    // files only: embed.html + embed-runtime.js. The HTML's script tag
    // points at `./embed-runtime.js` — the relative path resolves once
    // both are in `{embedBasePath}/`.
    {
      name: 'copy-embed-html',
      async buildEnd() {
        try {
          await fs.mkdir('dist/embed', { recursive: true });
          await fs.copyFile('src/embed-runtime/embed.html', 'dist/embed/embed.html');
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        }
      },
    },
  ],
});

export default [mainConfig, embedRuntimeConfig];
