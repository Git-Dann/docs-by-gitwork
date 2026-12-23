/**
 * A tool's idea of "what ships together" as a Foundry release (CLAUDE.md §448). Pure.
 *
 * Jira calls it a version, GitHub and GitLab a milestone, Linear a project, a sheet whatever its
 * column says. All of them come down to a name and up to two dates.
 */

import type { FieldMap } from "@/lib/integrations/three-way";
import { day, text } from "@/lib/integrations/item";
import { RELEASE_LIMITS, releaseIsVersion, releaseLabel, versionKey, type ReleaseLike } from "@/lib/tasks/releases";

export interface ExternalRelease {
  /** Stable in the tool, whatever it's renamed to. */
  id: string;
  name: string;
  /** YYYY-MM-DD, or null. */
  startDate: string | null;
  endDate: string | null;
  /** Out already, there. */
  released: boolean;
  archived: boolean;
}

/** One that went out longer ago than this isn't brought in: it's history, not a plan. */
export const OLD_RELEASE_DAYS = 90;

/** From whatever the tool sent, or null when it has no id or name to go by. */
export function externalRelease(raw: { id: unknown; name: unknown; startDate?: unknown; endDate?: unknown; released?: boolean; archived?: boolean }): ExternalRelease | null {
  const id = text(raw.id, 200);
  const name = text(raw.name, 300)?.replace(/\s+/g, " ");
  if (!id || !name) return null;
  let startDate = day(raw.startDate);
  const endDate = day(raw.endDate);
  // An end before its start would draw a bar backwards. The end is the promise, so it stays.
  if (startDate && endDate && startDate > endDate) startDate = null;
  return { id, name, startDate, endDate, released: raw.released === true, archived: raw.archived === true };
}

/** A release known only by the name on its items (a sheet's column): the name is its identity. */
export function releaseIdFromName(name: string): string {
  return `name:${name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()}`.slice(0, 200);
}

const VERSION_THEN_NAME = /^(v?\s?\d+(?:\.\d+)+\S*)\s*[-–—:·|]*\s+(.+)$/i;

function cut(s: string, max: number): [string, string] {
  if (s.length <= max) return [s, ""];
  const at = s.lastIndexOf(" ", max);
  const end = at > max / 2 ? at : max;
  return [s.slice(0, end).trim(), s.slice(end).trim()];
}

/**
 * "2.1 - Checkout refresh" is version 2.1 called "Checkout refresh"; anything else is a version by
 * itself, as the client writes it. A long one runs on into the name, so its label still reads whole.
 */
export function splitReleaseName(name: string): { version: string; name: string | null } {
  const m = VERSION_THEN_NAME.exec(name);
  if (m && m[1].length <= RELEASE_LIMITS.version) return { version: m[1], name: m[2].slice(0, RELEASE_LIMITS.name) };
  const [version, rest] = cut(name, RELEASE_LIMITS.version);
  return { version, name: rest.slice(0, RELEASE_LIMITS.name) || null };
}

export function releaseFields(r: ExternalRelease): FieldMap {
  return { ...splitReleaseName(r.name), startDate: r.startDate, endDate: r.endDate };
}

export function localReleaseFields(r: { version: string; name: string | null; startDate: Date | null; endDate: Date | null }): FieldMap {
  return { version: r.version, name: r.name, startDate: r.startDate?.toISOString().slice(0, 10) ?? null, endDate: r.endDate?.toISOString().slice(0, 10) ?? null };
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").trim();

/** The Foundry releases this one could be: the same version, or the same words. */
export function sameRelease<T extends ReleaseLike>(external: ExternalRelease, releases: readonly T[]): T[] {
  const { version } = splitReleaseName(external.name);
  const words = plain(external.name);
  const numbered = /\d/.test(versionKey(version));
  return releases.filter((r) => (numbered && releaseIsVersion(r, version)) || plain(r.version) === words || plain(releaseLabel(r)) === words || (r.name !== null && plain(r.name) === words));
}

export function worthBringingIn(r: ExternalRelease, now: Date): boolean {
  if (r.archived) return false;
  if (!r.released) return true;
  return r.endDate !== null && Date.parse(`${r.endDate}T00:00:00.000Z`) >= now.getTime() - OLD_RELEASE_DAYS * 86_400_000;
}
