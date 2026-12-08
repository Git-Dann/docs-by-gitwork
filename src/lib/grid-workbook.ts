/**
 * The Grid workbook snapshot — the shape `Document.gridDoc` holds.
 *
 * ONE definition, imported by the editor and by the server (§237). The editor had its own
 * `blankWorkbook()` and the MCP needed the same thing; two copies of a format that a third party
 * owns is a drift waiting to happen.
 *
 * It is deliberately minimal. A workbook the editor saves carries dozens more keys (freeze,
 * rowHeader, zoomRatio, resources…) — those are Univer's own defaults, filled in on load. What
 * has to be right is the spine: an id, the sheet order, and a sheet per entry with `cellData`.
 */

/** A cell as Univer stores it: a literal value, or a formula. */
export interface GridCell {
  /** The literal value. */
  v?: string | number | boolean | null;
  /** A formula, including the leading `=`. Univer computes `v` from it on load. */
  f?: string;
}

export interface GridSheet {
  id: string;
  name: string;
  /** row index → column index → cell. Both are STRINGS, and both are zero-based. */
  cellData: Record<string, Record<string, GridCell>>;
  rowCount: number;
  columnCount: number;
}

export interface GridWorkbook {
  id: string;
  name: string;
  sheetOrder: string[];
  sheets: Record<string, GridSheet>;
}

/** Enough rows and columns to look like a spreadsheet rather than a box. Univer grows on demand. */
export const GRID_MIN_ROWS = 100;
export const GRID_MIN_COLUMNS = 26;

export function blankWorkbook(name = "Untitled"): GridWorkbook {
  return {
    id: "grid-workbook",
    name,
    sheetOrder: ["sheet-1"],
    sheets: {
      "sheet-1": {
        id: "sheet-1",
        name: "Sheet1",
        cellData: {},
        rowCount: GRID_MIN_ROWS,
        columnCount: GRID_MIN_COLUMNS,
      },
    },
  };
}

/**
 * The ceiling on a saved snapshot, in bytes of JSON. Imported by BOTH writers — the file route a
 * person's editor saves through, and `set_grid_content` over MCP — so an agent cannot write a
 * workbook the UI would then refuse to save back.
 */
export const MAX_GRID_BYTES = 8 * 1024 * 1024;

/** A value as a caller gives it, before it becomes a `GridCell`. */
export type GridValue = string | number | boolean | null;

/**
 * Rows of plain values → a workbook.
 *
 * A leading `=` makes a formula, because that is what it means in every spreadsheet anyone has
 * used — and a caller who genuinely wants the literal text can say so with `'=`, the same escape
 * Excel and Sheets use.
 */
export function workbookFromSheets(
  input: Array<{ name?: string; rows: GridValue[][] }>,
  workbookName = "Untitled",
): GridWorkbook {
  const sheets: Record<string, GridSheet> = {};
  const sheetOrder: string[] = [];

  input.forEach((sheet, index) => {
    const id = `sheet-${index + 1}`;
    sheetOrder.push(id);
    const cellData: Record<string, Record<string, GridCell>> = {};

    sheet.rows.forEach((row, r) => {
      row.forEach((value, c) => {
        if (value === null || value === "") return; // an empty cell is an ABSENT cell
        const cell: GridCell =
          typeof value === "string" && value.startsWith("=")
            ? { f: value }
            : typeof value === "string" && value.startsWith("'=")
              ? { v: value.slice(1) }
              : { v: value };
        cellData[String(r)] ??= {};
        cellData[String(r)][String(c)] = cell;
      });
    });

    sheets[id] = {
      id,
      name: sheet.name?.trim() || `Sheet${index + 1}`,
      cellData,
      rowCount: Math.max(GRID_MIN_ROWS, sheet.rows.length),
      columnCount: Math.max(GRID_MIN_COLUMNS, ...sheet.rows.map((r) => r.length), 0),
    };
  });

  if (sheetOrder.length === 0) return blankWorkbook(workbookName);
  return { id: "grid-workbook", name: workbookName, sheetOrder, sheets };
}
