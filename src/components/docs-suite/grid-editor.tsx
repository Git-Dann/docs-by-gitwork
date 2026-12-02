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

import dynamic from "next/dynamic";
import { useCallback, useRef } from "react";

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
  initialData,
  onSnapshot,
}: {
  /** An existing workbook snapshot. Omitted for a new, blank one. */
  initialData?: Record<string, unknown> | null;
  /** Debounced workbook snapshots, after edits settle. The host decides where they go. */
  onSnapshot?: (snapshot: unknown) => void;
}) {
  // The editor reads `initialData` ONCE on mount by design (remount via `key` to load another
  // workbook), so this is held in a ref rather than passed through on every render.
  const initial = useRef(initialData ?? blankWorkbook());
  const handleChange = useCallback(
    (snapshot: unknown) => onSnapshot?.(snapshot),
    [onSnapshot],
  );

  return (
    <div className="h-full min-h-0 w-full">
      <CasualSheets
        initialData={initial.current as never}
        onChange={handleChange as never}
      />
    </div>
  );
}
