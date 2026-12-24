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
import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";

import type { DocxEditorRef } from "@casualoffice/docs";

import { useTheme } from "@/components/providers/theme-provider";
import { Button } from "@/components/ui/button";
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

/** The header the file route carries the stored file's version in (§430). */
export const PRESS_VERSION_HEADER = "X-Press-Version";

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
  // Loading the stored file (§430). The editor is not mounted until this is "ready": a failed GET
  // used to leave a blank, editable document that autosaved over the real file.
  const [load, setLoad] = useState<"loading" | "ready" | "error">(documentId ? "loading" : "ready");
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Saving stops for good once the server refuses a write on principle (§430): "conflict" when
  // the file changed elsewhere since this tab loaded it, "locked" when it is signed or out for
  // signature. Mirrored in a ref because the save callback is registered once.
  const [blocked, setBlocked] = useState<{ kind: "conflict" | "locked"; message: string } | null>(null);
  const blockedRef = useRef(false);
  const blockedKindRef = useRef<"conflict" | "locked" | null>(null);
  // The version of the stored file this tab last loaded or saved, sent back as `If-Match`.
  const versionRef = useRef<string | null>(null);
  // Press follows Foundry's theme, not the OS's (§215). The editor reads its own preference out
  // of localStorage once, at mount, and applies it as `data-theme` on <html> — the same attribute
  // Foundry's theme provider sets on every change. So writing the key before it boots is enough;
  // it is NOT remounted on a theme change any more (§430): a remount reloaded the buffer it was
  // opened with, dropping every edit since, and the next save wrote that stale file back.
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
    setLoad("loading");
    void (async () => {
      try {
        const response = await fetch(`/api/documents/${documentId}/file`);
        if (cancelled) return;
        if (!response.ok) throw new Error(`Press file ${response.status}`);
        versionRef.current = response.headers.get(PRESS_VERSION_HEADER);
        // A brand-new Press document has no bytes yet and answers with JSON `{ press: null }`
        // rather than a .docx, which is a blank document, not a failure.
        const type = response.headers.get("content-type") ?? "";
        if (type.includes("application/json")) {
          const body = (await response.json().catch(() => ({}))) as { version?: string };
          versionRef.current = versionRef.current ?? body.version ?? null;
          if (!cancelled) setLoad("ready");
          return;
        }
        const bytes = await response.arrayBuffer();
        if (cancelled) return;
        setBuffer(bytes);
        setLoad("ready");
      } catch {
        if (!cancelled) setLoad("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, loadAttempt]);

  const stopSaving = useCallback((kind: "conflict" | "locked", message: string) => {
    blockedRef.current = true;
    blockedKindRef.current = kind;
    setBlocked({ kind, message });
  }, []);

  // Withdrawing a signature request lifts the lock it put on. A conflict is a different refusal and
  // stays: the file on the server isn't the one on screen.
  const unlock = useCallback(() => {
    if (blockedKindRef.current !== "locked") return;
    blockedRef.current = false;
    blockedKindRef.current = null;
    setBlocked(null);
  }, []);

  // The last save in flight, so Send for signature and Cover can wait for the file they are about
  // to read. Saves are chained, not concurrent: each sends the version the one before it got back,
  // so two in flight would otherwise refuse each other (§430). Resolves true when it saved.
  const lastSaveRef = useRef<Promise<boolean>>(Promise.resolve(true));
  // A save that failed for a passing reason (offline, a restart) is kept and tried again: the
  // editor counts the document as saved once it has handed the bytes over, so nothing else would.
  const unsavedRef = useRef<ArrayBuffer | null>(null);
  const inFlightRef = useRef(0);
  const saveCountRef = useRef(0);
  const [problem, setProblem] = useState<string | null>(null);
  const handleSave = useCallback(
    (next: ArrayBuffer) => {
      const id = idRef.current;
      // No document behind this editor — let the package do its own blob download.
      if (!id) return;
      if (blockedRef.current) return;
      setStatus("saving");
      const mine = ++saveCountRef.current;
      unsavedRef.current = next;
      inFlightRef.current += 1;
      const settled = () => {
        if (saveCountRef.current === mine) unsavedRef.current = null;
      };
      lastSaveRef.current = lastSaveRef.current.then(async () => {
        if (blockedRef.current) return false;
        try {
          const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
          if (versionRef.current) headers["If-Match"] = versionRef.current;
          const response = await fetch(`/api/documents/${id}/file`, { method: "PUT", headers, body: next });
          if (response.ok) {
            versionRef.current = response.headers.get(PRESS_VERSION_HEADER) ?? versionRef.current;
            settled();
            setProblem(null);
            setStatus("saved");
            return true;
          }
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          // Refused for what it is (too big, not a Word file): the same bytes would be refused again.
          const final = [400, 403, 404, 409, 413, 415, 423].includes(response.status);
          if (final) settled();
          setProblem(final ? (body.error ?? null) : null);
          if (response.status === 409 || response.status === 423) {
            stopSaving(
              response.status === 409 ? "conflict" : "locked",
              body.error ??
                (response.status === 409
                  ? "This document changed elsewhere. Reload it to see the latest version."
                  : "This document is locked for signature."),
            );
          }
          setStatus("error");
          return false;
        } catch {
          setProblem(null);
          setStatus("error");
          return false;
        }
      }).finally(() => {
        inFlightRef.current -= 1;
      });
    },
    [stopSaving],
  );

  useEffect(() => {
    const retry = () => {
      if (unsavedRef.current && !inFlightRef.current) handleSave(unsavedRef.current);
    };
    const guard = (event: BeforeUnloadEvent) => {
      if (!unsavedRef.current || blockedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const timer = window.setInterval(retry, 15_000);
    window.addEventListener("online", retry);
    window.addEventListener("beforeunload", guard);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
      window.removeEventListener("beforeunload", guard);
    };
  }, [handleSave]);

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
  // Serialise what is on screen, hand it to `handleSave`, and wait for that PUT. True when the
  // stored file now matches the screen.
  const flush = useCallback(async (): Promise<boolean> => {
    await editorRef.current?.save();
    return (await lastSaveRef.current) && !blockedRef.current;
  }, []);
  // The editor saves itself every 30 seconds, and nothing catches a click on a link inside
  // Foundry. Saving as soon as typing pauses leaves only the last moment to lose, and leaving the
  // page saves that.
  const pauseRef = useRef<number | null>(null);
  const saveSoon = useCallback(() => {
    if (!idRef.current || blockedRef.current) return;
    if (pauseRef.current) window.clearTimeout(pauseRef.current);
    pauseRef.current = window.setTimeout(() => {
      pauseRef.current = null;
      void editorRef.current?.save();
    }, 3_000);
  }, []);
  useLayoutEffect(
    () => () => {
      if (!pauseRef.current) return;
      window.clearTimeout(pauseRef.current);
      void editorRef.current?.save();
    },
    [],
  );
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
    if (!id || blockedRef.current) return;
    // The cover is put on the STORED file, so what is on screen is saved first (§430). Without
    // this, edits since the last autosave were discarded when the covered file came back.
    if (!(await flush())) return;
    setStatus("saving");
    try {
      const response = await fetch(`/api/documents/${id}/cover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cover }),
      });
      if (response.status === 423) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        stopSaving("locked", body.error ?? "This document is locked for signature.");
      }
      if (!response.ok) {
        if (response.status !== 423) {
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          setProblem(body.error ?? "The cover couldn't be added.");
        }
        setStatus("error");
        return;
      }
      setProblem(null);
      versionRef.current = response.headers.get(PRESS_VERSION_HEADER) ?? versionRef.current;
      setBuffer(await response.arrayBuffer());
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, [flush, stopSaving]);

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

  if (load !== "ready") {
    return (
      <div className="flex h-full items-center justify-center p-10">
        {load === "loading" ? (
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">Loading Press…</p>
        ) : (
          <div role="alert" className="flex flex-col items-center gap-3 text-center">
            <p className="text-[14px] text-[var(--text-2)]">This document couldn&apos;t be loaded.</p>
            <Button onClick={() => setLoadAttempt((n) => n + 1)}>Retry</Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-full min-h-0 w-full">
      {blocked ? (
        <div
          role="alert"
          className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2 text-[13px] text-[var(--text-2)] shadow-sm"
        >
          <span>
            {blocked.message} Changes made here are not being saved.
          </span>
          {blocked.kind === "conflict" ? (
            <Button size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          ) : null}
        </div>
      ) : null}
      {documentId && status !== "idle" && !blocked ? (
        <span
          role="status"
          className="absolute right-3 top-3 z-10 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]"
        >
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : (problem ?? "Not saved")}
        </span>
      ) : null}
      <DocxEditor
        ref={editorRef}
        documentBuffer={buffer}
        author={author}
        onSave={documentId ? handleSave : undefined}
        // No onNew: a new document is New in the library, not this one emptied.
        documentKey={documentId}
        onChange={documentId ? saveSoon : undefined}
        insertMenuExtras={insertMenuExtras}
        toolbarExtra={
          <>
            <span className="ml-2 inline-flex items-center gap-1.5">
              <PressStyleCheck readText={readText} goTo={goTo} />
              {documentId && canSign ? (
                <PressSignControls documentId={documentId} saveNow={flush} insertBoth={() => insertHtml(signatureBlockHtml("both"))} onWithdrawn={unlock} />
              ) : null}
            </span>
            {toolbarExtra}
          </>
        }
      />
    </div>
  );
}
