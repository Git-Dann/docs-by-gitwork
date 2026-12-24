/**
 * Who's who between a client's tool and the team (CLAUDE.md §484). Pure.
 *
 * Only people matched to somebody here are ever compared or changed. Anyone else on an item, the
 * client's own people above all, is left exactly where they are. As a synced field, who's on an
 * item is the tool's own ids for the matched ones, sorted, or null for none of them.
 */

import { asArray, prop, text, type ExternalItem } from "@/lib/integrations/item";
import type { FieldValue } from "@/lib/integrations/three-way";

/** Somebody in the tool who can be put on its items. */
export interface ToolPerson {
  id: string;
  name: string;
  /** Used to match, never kept. */
  email?: string | null;
}

/** Who's on an item there now. `one`: the tool has room for one. */
export interface ItemPeople {
  one: boolean;
  on: { id: string; name: string | null }[];
}

/** One member, and who they are in the tool. */
export interface PersonMatch {
  userId: string;
  /** Null: nobody there. */
  id: string | null;
  name: string | null;
  /** A person said so, so it isn't worked out again. */
  set?: true;
}

/** What the matching screen shows. */
export interface PeopleResponse {
  people: { id: string; name: string }[];
  team: { userId: string; name: string; id: string | null }[];
}

/** Somebody here an item could be given to. */
export interface TeamPerson {
  id: string;
  name: string | null;
  email: string | null;
  github?: string | null;
}

/** One of the tool's people, or nothing. */
export function toolPerson(p: { id: unknown; name: unknown; email?: unknown }): ToolPerson[] {
  const id = text(p.id, 200);
  // The field is a list of these.
  return id && !id.includes(",") ? [{ id, name: text(p.name, 200) ?? id, email: text(p.email, 320) }] : [];
}

export const itemPeople = (one: boolean, on: { id: unknown; name?: unknown }[]): ItemPeople => ({ one, on: on.flatMap((p) => toolPerson({ id: p.id, name: p.name }).map((t) => ({ id: t.id, name: text(p.name, 200) }))) });

export function parsePeople(config: unknown): PersonMatch[] {
  return asArray(prop(config, "people")).flatMap((e) => {
    const userId = text(prop(e, "userId"), 100);
    return userId ? [{ userId, id: text(prop(e, "id"), 200), name: text(prop(e, "name"), 200), ...(prop(e, "set") === true ? { set: true as const } : {}) }] : [];
  });
}

/** The tool's id → the member's, for the ones matched. */
export const matchedPeople = (config: unknown): Map<string, string> => new Map(parsePeople(config).flatMap((p) => (p.id ? [[p.id, p.userId] as const] : [])));

export const peopleIds = (v: FieldValue | undefined): string[] => (typeof v === "string" && v ? v.split(",") : []);
const field = (ids: Iterable<string>): string | null => [...new Set(ids)].sort().join(",") || null;

/** Of these, the ones still matched. */
export const stillMatched = (v: FieldValue | undefined, matched: ReadonlyMap<string, string>): string | null => field(peopleIds(v).filter((id) => matched.has(id)));

/** The item with who's on it as a field to compare. Without a match in the connection there's nothing to. */
export function withPeople(item: ExternalItem, config: unknown): ExternalItem {
  if (!item.people) return item;
  const matched = matchedPeople(config);
  if (!matched.size) return item;
  const on = item.people.on.flatMap((p) => (matched.has(p.id) ? [p.id] : [])).sort();
  return { ...item, fields: { ...item.fields, assignee: field(item.people.one ? on.slice(0, 1) : on) } };
}

/**
 * Who's on the card, the same way. In a tool with room for one, a card with several counts as
 * whichever of them it had: `was`.
 */
export function cardPeople(userIds: readonly string[], matched: ReadonlyMap<string, string>, one: boolean, was: FieldValue | undefined): string | null {
  const ids = [...matched].filter(([, userId]) => userIds.includes(userId)).map(([id]) => id).sort();
  if (!one) return field(ids);
  return ids.find((id) => id === was) ?? ids[0] ?? null;
}

/** Who should be on the card once the tool's answer is taken: anybody the tool doesn't know stays. */
export function takePeople(userIds: readonly string[], matched: ReadonlyMap<string, string>, one: boolean, was: FieldValue | undefined, next: FieldValue | undefined): string[] {
  const to = peopleIds(next).flatMap((id) => matched.get(id) ?? []);
  const known = new Set(one ? peopleIds(was).flatMap((id) => matched.get(id) ?? []) : matched.values());
  return [...new Set([...userIds.filter((u) => to.includes(u) || !known.has(u)), ...to])];
}

/** What to change there, touching nobody we don't know. */
export function peopleChange(item: Pick<ExternalItem, "people" | "fields">, wanted: FieldValue | undefined, label: string): { add: string[]; remove: string[] } | { why: string } {
  const on = item.people?.on ?? [];
  const ours = new Set(peopleIds(item.fields.assignee));
  const want = peopleIds(wanted);
  const others = on.filter((p) => !ours.has(p.id) && !want.includes(p.id));
  // Room for one, so anything we do replaces whoever is there.
  if (item.people?.one && others.length && (want.length || ours.size)) {
    return { why: on.length > 1 ? `In ${label} this is with more than one person, and ours would replace them.` : `In ${label} this is with ${others[0].name ?? "somebody"}, who isn't matched to anyone here. Change it in ${label}.` };
  }
  return { add: want.filter((id) => !on.some((p) => p.id === id)), remove: [...ours].filter((id) => !want.includes(id)) };
}

const fold = (s: string | null | undefined) => (s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Match whoever can be matched with certainty: the same email address, the same GitHub login, or
 * the same full name when only one person on each side has it. What somebody has already said
 * stands, and nobody there is ever two people here. Only matches, and what was said, come back.
 */
export function matchPeople(there: readonly ToolPerson[], team: readonly TeamPerson[], before: readonly PersonMatch[], logins = false): PersonMatch[] {
  const standing = new Map(before.filter((p) => p.set || p.id).map((p) => [p.userId, p]));
  const taken = new Set(team.flatMap((t) => standing.get(t.id)?.id ?? []));
  const only = (is: (p: ToolPerson) => boolean): ToolPerson | null => {
    const hit = there.filter(is);
    return hit.length === 1 ? hit[0] : null;
  };
  return team.flatMap((t): PersonMatch[] => {
    const old = standing.get(t.id);
    if (old) return [{ ...old, name: there.find((p) => p.id === old.id)?.name ?? old.name }];
    const email = fold(t.email);
    const login = logins ? fold(t.github) : "";
    const name = fold(t.name);
    const hit =
      (email && only((p) => fold(p.email) === email)) ||
      (login && only((p) => fold(p.id) === login)) ||
      (name.includes(" ") && team.filter((o) => fold(o.name) === name).length === 1 && only((p) => fold(p.name) === name)) ||
      null;
    if (!hit || taken.has(hit.id)) return [];
    taken.add(hit.id);
    return [{ userId: t.id, id: hit.id, name: hit.name }];
  });
}

/** Whether two sets of matches come to the same. */
export function samePeople(a: unknown, b: unknown): boolean {
  const key = (c: unknown) => [...matchedPeople(c)].map((e) => e.join("=")).sort().join();
  return key(a) === key(b);
}
