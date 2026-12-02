"use client";

/**
 * Press — Word-compatible documents (.docx), inside Foundry.
 *
 * Wraps `@casualoffice/docs` (Apache-2.0 / MIT, ProseMirror-based). Foundry is already on
 * ProseMirror via TipTap, and this package's peer range is satisfied by the versions we ship, so
 * it shares the same document engine as the block editor's rich text rather than adding a second.
 *
 * ⚠️ `ssr: false` and a dynamic import are REQUIRED, not stylistic:
 *   · The editor touches `window`/`document` at module scope (it is a browser editor), so it
 *     cannot be server-rendered at all.
 *   · The package is ~11.7 MB unpacked. `/app/docs/[id]` is already 441 kB of First Load JS;
 *     a static import would put this in a shared chunk and make every Docs page pay for it.
 *     Dynamic keeps it on the route that actually opens a .docx.
 */

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";

const DocxEditor = dynamic(
  () => import("@casualoffice/docs").then((m) => ({ default: m.DocxEditor })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center p-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">
          Loading Press…
        </p>
      </div>
    ),
  },
);

export function PressEditor({
  initialDocument,
  author,
  onSave,
}: {
  /** An existing .docx to open. Omitted for a new, blank document. */
  initialDocument?: ArrayBuffer | null;
  /** Shown on comments and tracked changes. */
  author?: string;
  /** Receives the serialised .docx. Absent → the editor's own download. */
  onSave?: (buffer: ArrayBuffer) => void;
}) {
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(initialDocument ?? null);

  // File → New replaces the loaded document with a blank one. Without this the menu item is
  // inert, because the editor asks the host to do it rather than doing it itself.
  const handleNew = useCallback(() => setBuffer(null), []);

  return (
    <div className="h-full min-h-0 w-full">
      <DocxEditor
        documentBuffer={buffer}
        author={author}
        onSave={onSave}
        onNew={handleNew}
      />
    </div>
  );
}
