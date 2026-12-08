"use client";

/**
 * Grid — spreadsheets (.xlsx), inside Foundry.
 *
 * Wraps `@casualoffice/sheets` (Apache-2.0, built on Univer OSS).
 *
 * ⚠️ `ssr: false` and a dynamic import matter MORE here than for Press: the package is ~67 MB
 * unpacked, the largest dependency in this repo by a wide margin. A static import would put it in
 * a shared chunk and every Docs page would pay for it. Dynamic keeps it on the one route that
 * opens a spreadsheet.
 *
 * Storage model is the editor's, and it is the right one: it holds no persistence of its own and
 * emits a debounced workbook snapshot for the host to save wherever it likes.
 */

import { LocaleType, mergeLocales } from "@univerjs/core";
import designEnUS from "@univerjs/design/locale/en-US";
import docsUiEnUS from "@univerjs/docs-ui/locale/en-US";
import sheetsFormulaUiEnUS from "@univerjs/sheets-formula-ui/locale/en-US";
import sheetsNumfmtUiEnUS from "@univerjs/sheets-numfmt-ui/locale/en-US";
import sheetsUiEnUS from "@univerjs/sheets-ui/locale/en-US";
import uiEnUS from "@univerjs/ui/locale/en-US";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/providers/theme-provider";
// One definition of the workbook shape, shared with the server so the editor and the MCP
// cannot drift apart on a format a third party owns (§238).
import { blankWorkbook } from "@/lib/grid-workbook";
// Univer's CSS is a separate entry the host imports (it is six `@univerjs/*` stylesheets behind
// one re-export) and nothing imported it, so the grid rendered unstyled. Imported here, beside
// the dynamic import, so it stays in this route's chunk.
import "@casualoffice/sheets/styles";
import "./docs-suite.css";

/**
 * The editor is rendered into its OWN React root, not as a child of this tree (§229).
 *
 * React StrictMode re-runs effects ON THE SAME DOM NODES, and `@casualoffice/sheets` defers its
 * teardown with `queueMicrotask(() => univer.dispose())`. Mounted as an ordinary child, that
 * sequence is: mount 1 builds Univer into the editor's container → cleanup queues its disposal →
 * mount 2 builds a SECOND Univer into that same container → the queued microtask disposes the
 * first and takes the container down with it. The chrome survives (it is React); the canvas does
 * not; nothing throws. Grid could not be opened in dev at all, and the previous answer was to
 * turn StrictMode off for the whole app.
 *
 * Giving each mount its own container fixes it at the only point the host controls. A fresh
 * `<div>` is created per effect run and a separate root is mounted into it, so the deferred
 * disposal of the first instance can only tear down the element that instance owned. The second
 * root is also outside this tree, so StrictMode does not double-invoke the editor's own effects.
 *
 * The cost is that the editor no longer sees React context from this component — it is passed
 * everything it needs as props, which it already was.
 */

/**
 * Univer's English strings, assembled from the six packages whose UI we render.
 *
 * `CasualSheets`'s own type says `locales` is optional and that "Univer's default English strings
 * load if omitted". They do not: omitted, the grid mounts and immediately throws
 * `[LocaleService]: Locale not initialized` six times over, followed by `Cannot destructure
 * property 'type' of 'e' as it is undefined`, and the editor never paints — which is why Grid
 * appeared not to open at all (§208). The locale is a requirement, not a nicety.
 *
 * Every package that contributes UI has to be in the merge. A missing one does not degrade to
 * English, it throws, because the service looks each key up by path.
 */
const UNIVER_LOCALES = {
  [LocaleType.EN_US]: mergeLocales(
    designEnUS,
    uiEnUS,
    docsUiEnUS,
    sheetsUiEnUS,
    sheetsFormulaUiEnUS,
    sheetsNumfmtUiEnUS,
  ),
};

/**
 * The editor holds the snapshot as a bare object, because that is what Univer's `initialData`
 * takes and what `/api/documents/[id]/file` returns. `GridWorkbook` is the same shape with names
 * on it, so this widens rather than converts — shared with `set_grid_content` over MCP (§238).
 */
const blank = (name?: string) => blankWorkbook(name) as unknown as Record<string, unknown>;


export function GridEditor({
  documentId,
}: {
  /**
   * The Foundry document this edits. Omitted for the scratch editor at `/app/docs/grid`, which
   * opens blank and keeps nothing.
   */
  documentId?: string;
}) {
  // The editor reads `initialData` ONCE on mount by design (remount via `key` to load another
  // workbook). So the saved snapshot has to arrive BEFORE the editor mounts — hence the loading
  // gate below rather than passing it in later, which the editor would ignore.
  const [initial, setInitial] = useState<Record<string, unknown> | null>(
    documentId ? null : blank(),
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Univer is not token-driven — its stylesheets are Tailwind-compiled with literal colours and a
  // `.univer-dark` class — so there is no CSS remap to write for the grid itself, the way there is
  // for Press. `appearance` is the supported hook, and `resolved` is the theme Foundry actually
  // applied (it already accounts for `system` and for forced-light routes).
  const { resolved } = useTheme();

  // The feature plugins are registered by US, not by the vendor's lazy loader (§229) — see
  // `grid-plugins.ts` for why. `onBeforeCreateUnit` is synchronous, so the module has to be in
  // memory before the editor mounts; it is imported dynamically to keep it out of this route's
  // chunk, and the editor simply waits for it the way it already waits for the document.
  const [registerPlugins, setRegisterPlugins] = useState<
    ((univer: never) => void) | null
  >(null);
  useEffect(() => {
    let cancelled = false;
    void import("@/components/docs-suite/grid-plugins").then((m) => {
      // Stored via the updater form: React calls a bare function argument, and this IS a function.
      if (!cancelled) setRegisterPlugins(() => m.registerGridPlugins as (u: never) => void);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const idRef = useRef(documentId);
  idRef.current = documentId;

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/documents/${documentId}/file`);
        const body = response.ok ? await response.json() : null;
        // `grid: null` is a brand-new sheet, not a failure — open a blank workbook.
        if (!cancelled) setInitial((body?.grid as Record<string, unknown>) ?? blank());
      } catch {
        if (!cancelled) setInitial(blank());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  const handleChange = useCallback(async (snapshot: unknown) => {
    const id = idRef.current;
    if (!id) return;
    setStatus("saving");
    try {
      const response = await fetch(`/api/documents/${id}/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grid: snapshot }),
      });
      setStatus(response.ok ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  }, []);

  // Props the editor is given. Held in a ref so the mount effect does not re-run (and rebuild the
  // whole workbook) every time a callback identity changes; the render effect below pushes
  // updates into the live root instead.
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<{ render: (n: React.ReactNode) => void; unmount: () => void } | null>(
    null,
  );
  const propsRef = useRef({ initial, resolved, handleChange, registerPlugins });
  propsRef.current = { initial, resolved, handleChange, registerPlugins };

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !initial || !registerPlugins) return;

    // A FRESH element per effect run — this is the whole point. The vendor's deferred disposal
    // can only reach the element its own instance was built into.
    const mountPoint = document.createElement("div");
    mountPoint.style.cssText = "height:100%;width:100%;min-height:0";
    host.appendChild(mountPoint);

    let cancelled = false;
    let root: { render: (n: React.ReactNode) => void; unmount: () => void } | null = null;

    void (async () => {
      const [{ CasualSheets }, { createRoot }] = await Promise.all([
        import("@casualoffice/sheets"),
        import("react-dom/client"),
      ]);
      if (cancelled) return;
      root = createRoot(mountPoint);
      rootRef.current = root;
      const p = propsRef.current;
      root.render(
        <CasualSheets
          initialData={p.initial as never}
          onChange={p.handleChange as never}
          appearance={p.resolved}
          // §226. The default is `chrome="none"` — a bare grid — which is why Grid had no menu
          // bar, toolbar, formula bar or sheet tabs while Press had all of them. It was never a
          // missing feature: the prop was simply never set.
          chrome="full"
          // The vendor's lazy loader is off, so its module-level plugin cache is never populated
          // and a second mount is not starved of plugins (§229). We register the same set.
          lazyPlugins={false}
          onBeforeCreateUnit={p.registerPlugins as never}
          locale={LocaleType.EN_US}
          locales={UNIVER_LOCALES}
        />,
      );
    })();

    return () => {
      cancelled = true;
      rootRef.current = null;
      // Unmount off the React render phase: unmounting a root synchronously from inside another
      // root's cleanup warns, and the vendor defers its own disposal for the same reason.
      const dying = root;
      queueMicrotask(() => {
        dying?.unmount();
        mountPoint.remove();
      });
    };
    // Deliberately mount-once per document: the editor owns the workbook after that, and a
    // re-render would discard unsaved edits. Live prop changes go through the effect below.
  }, [initial, registerPlugins]);

  // Foundry's theme is reactive, and the editor re-themes itself from `appearance` without a
  // remount. Pushed into the LIVE root so switching theme never rebuilds the workbook.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !initial || !registerPlugins) return;
    void (async () => {
      const { CasualSheets } = await import("@casualoffice/sheets");
      if (rootRef.current !== root) return;
      const p = propsRef.current;
      root.render(
        <CasualSheets
          initialData={p.initial as never}
          onChange={p.handleChange as never}
          appearance={p.resolved}
          chrome="full"
          lazyPlugins={false}
          onBeforeCreateUnit={p.registerPlugins as never}
          locale={LocaleType.EN_US}
          locales={UNIVER_LOCALES}
        />,
      );
    })();
  }, [resolved, initial, registerPlugins]);

  if (!initial || !registerPlugins) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">
          Loading Grid…
        </p>
      </div>
    );
  }

  return (
    <div className="foundry-grid relative h-full min-h-0 w-full">
      {documentId && status !== "idle" ? (
        <span
          role="status"
          className="absolute right-3 top-3 z-10 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-4)]"
        >
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Not saved"}
        </span>
      ) : null}
      <div ref={hostRef} className="h-full min-h-0 w-full" />
    </div>
  );
}
