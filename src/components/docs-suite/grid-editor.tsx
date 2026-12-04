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
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/providers/theme-provider";
// Univer's CSS is a separate entry the host imports (it is six `@univerjs/*` stylesheets behind
// one re-export) and nothing imported it, so the grid rendered unstyled. Imported here, beside
// the dynamic import, so it stays in this route's chunk.
import "@casualoffice/sheets/styles";
import "./docs-suite.css";

const CasualSheets = dynamic(
  () => import("@casualoffice/sheets").then((m) => ({ default: m.CasualSheets })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center p-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-4)]">
          Loading Grid…
        </p>
      </div>
    ),
  },
);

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

/** An empty workbook — one sheet, no cells. Univer's minimum viable snapshot. */
function blankWorkbook() {
  return {
    id: "grid-workbook",
    sheetOrder: ["sheet-1"],
    name: "Untitled",
    sheets: {
      "sheet-1": { id: "sheet-1", name: "Sheet1", cellData: {}, rowCount: 100, columnCount: 26 },
    },
  };
}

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
    documentId ? null : blankWorkbook(),
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Univer is not token-driven — its stylesheets are Tailwind-compiled with literal colours and a
  // `.univer-dark` class — so there is no CSS remap to write for the grid itself, the way there is
  // for Press. `appearance` is the supported hook, and `resolved` is the theme Foundry actually
  // applied (it already accounts for `system` and for forced-light routes).
  const { resolved } = useTheme();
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
        if (!cancelled) setInitial((body?.grid as Record<string, unknown>) ?? blankWorkbook());
      } catch {
        if (!cancelled) setInitial(blankWorkbook());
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

  if (!initial) {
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
      <CasualSheets
        initialData={initial as never}
        onChange={handleChange as never}
        appearance={resolved}
        // §226. The default is `chrome="none"` — a bare grid — which is why Grid had no menu
        // bar, no toolbar, no formula bar and no sheet tabs while Press had all of them. It was
        // never a missing feature: the prop was simply never set. `full` is the package's own
        // Office shell (menus, formatting toolbar, formula bar + name box, sheet tab strip,
        // status bar), themed through `--cs-chrome-*`, which docs-suite.css maps onto Foundry's
        // tokens the same way it does for Press.
        chrome="full"

        locale={LocaleType.EN_US}
        locales={UNIVER_LOCALES}
      />
    </div>
  );
}
