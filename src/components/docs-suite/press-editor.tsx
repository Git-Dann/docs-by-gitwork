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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DocxEditorRef } from "@casualoffice/docs";

import { useTheme } from "@/components/providers/theme-provider";
import { houseBlockHtml, PRESS_HOUSE_BLOCKS, type PressHouseBlock } from "@/lib/press-house-blocks";
import { PRESS_SIGNATURE_CHOICES, signatureBlockHtml, type PressSignatureChoice } from "@/lib/press-signature";
import { textWithPositions, type TextNodeLike } from "@/lib/press-style-check";
import { PRESS_COVER_CHOICES, type PressCover } from "@/types/proposal";

import { PressSignControls } from "./press-sign-controls";
import { PressStyleCheck } from "./press-style-check";

/** "both parties" → "Both parties", for a submenu row. */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
// The package's chrome CSS is a separate entry that neither JS entry imports — until this line
// existed the editor rendered with no chrome styling at all. It is imported HERE, beside the
// dynamic import, so webpack keeps it in this route's chunk rather than the shared Docs CSS.
// Straight from the package again. The rescoped COPY this used to import is gone: the editor is
// vendored now, and its tokens are scoped to `.ep-root` in its own source (§225).
import "@casualoffice/docs/styles.css";
// Foundry's skin: the token remap that turns the above into Foundry's colours, type and radii.
import "./docs-suite.css";

/**
 * The key the editor stores its own light/dark preference under. Read from the vendor bundle —
 * it is not a documented prop, so `press-editor` tests pin it: if a package upgrade renames it,
 * the bridge silently stops working and Press goes back to following the OS.
 */
export const EDITOR_THEME_KEY = "casual-editor:color-theme";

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
  documentId,
  author,
  toolbarExtra,
  canSign = false,
}: {
  /** Send for signature through DocuSeal (§344): `docs.share`, and only with a document behind it. */
  canSign?: boolean;
  /** Controls at the end of the toolbar: Share and Analytics for a library document (§338). */
  toolbarExtra?: React.ReactNode;
  /**
   * The Foundry document this edits. Omitted for the scratch editor at `/app/docs/press`, which
   * opens blank and saves through the editor's own download — useful for a quick look at a
   * client's file without filling the library with it.
   */
  documentId?: string;
  /** Shown on comments and tracked changes. */
  author?: string;
}) {
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Press follows Foundry's theme, not the OS's (§215). The editor has no appearance prop the way
  // the grid does; it reads its own preference out of localStorage ONCE, at mount, so the bridge
  // is to write that key before it boots and then remount it (via `key`) whenever Foundry's theme
  // changes. `resolved` is the theme Foundry actually applied — `system` is already folded in.
  const { resolved } = useTheme();
  useEffect(() => {
    try {
      window.localStorage.setItem(EDITOR_THEME_KEY, resolved);
    } catch {
      // A blocked localStorage only costs the editor its theme; it must not stop the editor.
    }
  }, [resolved]);
  // Held in a ref so the save callback can stay referentially stable — the editor registers it
  // once, and a changing identity is how a stale closure gets captured (see the editor-staleness
  // note in the Blocks editor for the version of this that shipped broken).
  const idRef = useRef(documentId);
  idRef.current = documentId;

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    void (async () => {
      const response = await fetch(`/api/documents/${documentId}/file`);
      if (!response.ok || cancelled) return;
      // A brand-new Press document has no bytes yet and answers with JSON `{ press: null }`
      // rather than a .docx, which is a blank document, not a failure.
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("application/json")) return;
      const bytes = await response.arrayBuffer();
      if (!cancelled) setBuffer(bytes);
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  // The last save in flight, so Send for signature can wait for the file it is about to read.
  const lastSaveRef = useRef<Promise<void>>(Promise.resolve());
  const handleSave = useCallback((next: ArrayBuffer) => {
    const id = idRef.current;
    // No document behind this editor — let the package do its own blob download.
    if (!id) return;
    setStatus("saving");
    lastSaveRef.current = (async () => {
      try {
        const response = await fetch(`/api/documents/${id}/file`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: next,
        });
        setStatus(response.ok ? "saved" : "error");
      } catch {
        setStatus("error");
      }
    })();
  }, []);

  // The editor's own handle (§344). Signatures and house blocks go in at the cursor through the
  // editor's paste path, so they become ordinary styled runs and nothing unsaved is lost, which
  // a server-side insert like the cover's could not promise.
  const editorRef = useRef<DocxEditorRef | null>(null);
  const insertHtml = useCallback((html: string) => {
    const view = editorRef.current?.getEditorRef()?.getView();
    if (!view) return;
    view.focus();
    view.pasteHTML(html);
  }, []);
  const saveNow = useCallback(async () => {
    await editorRef.current?.save();
    await lastSaveRef.current;
  }, []);
  const readText = useCallback(() => {
    const view = editorRef.current?.getEditorRef()?.getView();
    return view ? textWithPositions(view.state.doc as unknown as TextNodeLike) : null;
  }, []);
  const goTo = useCallback((pos: number) => editorRef.current?.scrollToPosition(pos), []);

  // Insert → Cover (§224). The cover is a page-anchored picture plus `titlePg`, neither of which
  // the editor's document model can express, so the work happens on the server against the PACKED
  // file and the editor is handed the result. Page one changes, so the whole buffer is replaced
  // rather than patched. The editor could not be extended like this before it was ours (§225) —
  // `insertMenuExtras` is the hook added for it.
  const applyCover = useCallback(async (cover: PressCover) => {
    const id = idRef.current;
    if (!id) return;
    setStatus("saving");
    try {
      const response = await fetch(`/api/documents/${id}/cover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cover }),
      });
      if (!response.ok) {
        setStatus("error");
        return;
      }
      setBuffer(await response.arrayBuffer());
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, []);

  // Foundry's own Insert entries, under one heading and each set behind an arrow, so the menu
  // stays short (it was twelve flat rows). Cover needs a document behind the editor (a scratch
  // file has nothing to write the cover back to); Signature and the house blocks (§344) insert at
  // the cursor, so they work in the scratch editor too.
  const insertMenuExtras = useMemo(
    () => [
      { label: "Ready-made", heading: true },
      ...(documentId
        ? [
            {
              icon: "auto_stories",
              label: "Cover",
              children: PRESS_COVER_CHOICES.map((choice) => ({ label: choice.label, onClick: () => void applyCover(choice.value) })),
            },
          ]
        : []),
      {
        icon: "edit_note",
        label: "Signature",
        children: PRESS_SIGNATURE_CHOICES.map((choice) => ({
          label: sentence(choice.label.replace(/^Signature:\s*/, "")),
          onClick: () => insertHtml(signatureBlockHtml(choice.value as PressSignatureChoice)),
        })),
      },
      {
        icon: "auto_awesome",
        label: "House block",
        children: PRESS_HOUSE_BLOCKS.map((block) => ({
          label: sentence(block.label.replace(/^House:\s*/, "")),
          onClick: () => insertHtml(houseBlockHtml(block.value as PressHouseBlock)),
        })),
      },
    ],
    [documentId, applyCover, insertHtml],
  );

  // File → New replaces the loaded document with a blank one. Without this the menu item is
  // inert, because the editor asks the host to do it rather than doing it itself.
  const handleNew = useCallback(() => setBuffer(null), []);

  return (
    <div className="relative h-full min-h-0 w-full">
      {documentId && status !== "idle" ? (
        <span
          role="status"
          className="absolute right-3 top-3 z-10 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]"
        >
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Not saved"}
        </span>
      ) : null}
      <DocxEditor
        ref={editorRef}
        key={resolved}
        documentBuffer={buffer}
        author={author}
        onSave={documentId ? handleSave : undefined}
        onNew={handleNew}
        insertMenuExtras={insertMenuExtras}
        toolbarExtra={
          <>
            <span className="ml-2 inline-flex items-center gap-1.5">
              <PressStyleCheck readText={readText} goTo={goTo} />
              {documentId && canSign ? (
                <PressSignControls documentId={documentId} saveNow={saveNow} insertBoth={() => insertHtml(signatureBlockHtml("both"))} />
              ) : null}
            </span>
            {toolbarExtra}
          </>
        }
      />
    </div>
  );
}
