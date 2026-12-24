/**
 * Which of the client's own columns each of our fields comes from, when the team has said so
 * (CLAUDE.md §481). Without an answer a column is found by its name (feed-map.ts). The answers are
 * on the connection's `config`, by the column's name as the tool keeps it. Pure.
 */

import { asObject, prop } from "@/lib/integrations/item";

export type ColumnField = "description" | "status" | "done" | "priority" | "due" | "release";

export const COLUMN_FIELDS: readonly { field: ColumnField; label: string }[] = [
  { field: "status", label: "Status" },
  { field: "done", label: "Done tick box" },
  { field: "priority", label: "Priority" },
  { field: "due", label: "Due date" },
  { field: "release", label: "Release" },
  { field: "description", label: "Description" },
];
export const COLUMN_NAME_MAX = 300;

/** A column's name; null for "don't read this"; not there at all when nobody has said. */
export type Choices = Partial<Record<ColumnField, string | null>>;

export function parseChoices(config: unknown): Choices {
  const said = asObject(prop(config, "columns")) ?? {};
  return Object.fromEntries(COLUMN_FIELDS.flatMap(({ field }) => (Object.hasOwn(said, field) && (said[field] === null || typeof said[field] === "string") ? [[field, said[field] as string | null]] : [])));
}

/** Without the ones that have gone or been renamed: those are found by name again. */
export function settled(choices: Choices, names: Iterable<string>): Choices {
  const there = new Set(names);
  return Object.fromEntries(Object.entries(choices).filter(([, name]) => name === null || there.has(name)));
}

/** A column nobody has given to a field. One that has been isn't then read as another as well. */
export const unclaimed = (choices: Choices, name: string): boolean => !Object.values(choices).includes(name);

/** One of the client's columns, as the dialog offers it. */
export interface ColumnOption {
  name: string;
  /** A date, a tick, a pick-list or words. "other": we can read it and not set it, or can't tell. */
  kind: "text" | "date" | "choice" | "tick" | "other";
}

/** What the matching dialog works from. */
export interface ColumnsResponse {
  columns: ColumnOption[];
  /** The tool's own status and date, used when no column has a name we know. */
  status?: string;
  due?: string;
  choices: Choices;
}

const FITS: Record<ColumnField, readonly ColumnOption["kind"][]> = {
  status: ["choice", "text", "other"],
  done: ["tick", "other"],
  priority: ["choice", "text", "other"],
  due: ["date", "other"],
  release: ["choice", "text", "other"],
  description: ["text", "other"],
};
export const fits = (field: ColumnField, kind: ColumnOption["kind"]): boolean => FITS[field].includes(kind);
