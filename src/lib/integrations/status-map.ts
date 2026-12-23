/**
 * Where a tool's own statuses go on our board (CLAUDE.md §448). Trello lists, Notion statuses and
 * the like are only names, so each is guessed from its words (statusFromName) and the team can say
 * otherwise. Their answers live on the connection's `config`; the names it has seen, on its last
 * run's figures. Pure.
 */

import { asArray, asObject, prop, statusGuess, text, type ExternalItem, type FoundryTaskStatus } from "@/lib/integrations/item";

export const STATUS_CHOICES: readonly { value: FoundryTaskStatus; label: string }[] = [
  { value: "BACKLOG", label: "Backlog" },
  { value: "TODO", label: "To do" },
  { value: "DOING", label: "Doing" },
  { value: "IN_REVIEW", label: "In review" },
  { value: "UI_DONE", label: "UI done" },
  { value: "DONE", label: "Done" },
];
/** More than any board has columns. */
export const STATUS_NAMES_MAX = 60;

/** A name the tool uses, and where it goes unless the team says otherwise. */
export interface SeenStatus {
  name: string;
  status: FoundryTaskStatus;
}

export interface StatusPlace extends SeenStatus {
  /** Nothing in its name says where it belongs, and nobody has chosen. */
  unsure: boolean;
}

const known = (v: unknown): v is FoundryTaskStatus => STATUS_CHOICES.some((c) => c.value === v);
export const statusKey = (name: string): string => name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** The team's answers, by statusKey. Anything unexpected in the column is ignored. */
export function parseStatusMap(config: unknown): Map<string, FoundryTaskStatus> {
  return new Map(asArray(prop(config, "statusNames")).flatMap((e) => {
    const name = text(prop(e, "name"), 200);
    const status = prop(e, "status");
    return name && known(status) ? [[statusKey(name), status] as const] : [];
  }));
}

/** The item with its status where the team wants it. One ticked off as finished there stays Done. */
export function mapStatus(item: ExternalItem, map: ReadonlyMap<string, FoundryTaskStatus>): ExternalItem {
  const to = item.meta.status && !item.finished && item.fields.status !== undefined ? map.get(statusKey(item.meta.status)) : undefined;
  return to && to !== item.fields.status ? { ...item, fields: { ...item.fields, status: to } } : item;
}

/** Remember an item's status name, with where its adapter put it. */
export function noteStatus(seen: Map<string, SeenStatus>, item: ExternalItem): void {
  const name = item.meta.status;
  if (!name || item.finished || !known(item.fields.status)) return;
  const key = statusKey(name);
  if (seen.has(key) || seen.size < STATUS_NAMES_MAX) seen.set(key, { name, status: item.fields.status });
}

export function parseSeen(stats: unknown): SeenStatus[] {
  return asArray(prop(asObject(stats), "statuses")).flatMap((e) => {
    const name = text(prop(e, "name"), 200);
    const status = prop(e, "status");
    return name && known(status) ? [{ name, status }] : [];
  });
}

/** Every name a connection uses and where it goes: the ones that need an answer first. */
export function statusPlaces(stats: unknown, config: unknown): StatusPlace[] {
  const map = parseStatusMap(config);
  return parseSeen(stats)
    .map(({ name, status }) => {
      const chosen = map.get(statusKey(name));
      return { name, status: chosen ?? status, unsure: !chosen && status === "TODO" && statusGuess(name) === null };
    })
    .sort((a, b) => Number(b.unsure) - Number(a.unsure) || a.name.localeCompare(b.name));
}
