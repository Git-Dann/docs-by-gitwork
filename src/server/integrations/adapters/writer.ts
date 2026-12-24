/**
 * The part of sending a change that is the same for every tool with an API (CLAUDE.md §452): read
 * the item, leave alone what can't be sent safely, make the change, then look at what the tool now
 * says. Never trusting "200 OK" matters: GitHub and GitLab drop a field the key's owner may not
 * change without a word. Jira has its own (jira.ts): its workflow and rich text need more.
 */

import { ITEM_DESCRIPTION_MAX, ITEM_TITLE_MAX, type ExternalItem, type FoundryTaskStatus } from "@/lib/integrations/item";
import { peopleChange, withPeople } from "@/lib/integrations/people";
import { mapStatus, parseStatusMap } from "@/lib/integrations/status-map";
import type { FieldMap, FieldValue } from "@/lib/integrations/three-way";
import { chooseStatus, namedOptions, whyNotMoved } from "@/lib/integrations/write-back";
import { ProviderError, ReadOnlyKeyError, RefusedError, type ItemRef, type ProviderWriter, type SendResult, type WriteContext } from "@/server/integrations/adapters/types";

export interface Job<Raw> {
  ctx: WriteContext;
  ref: ItemRef;
  /** The item as it was a moment ago, in the tool's own shape and in ours. */
  raw: Raw;
  item: ExternalItem;
  /** What to change. `wants` is false for a field that was refused on the way. */
  changes: FieldMap;
  wants(field: string): boolean;
  refuse(field: string, why: string): void;
  /** It's as near as this tool gets, so what it says now is the answer. */
  asIs(field: string): void;
  /** Make a change that carries these fields. A "no" is theirs; anything else is thrown. */
  attempt(fields: string[], call: () => Promise<unknown>): Promise<unknown>;
}

interface Parts<Raw> {
  label: string;
  /** Null when it's gone, or is no longer in the connected scope. */
  fetch(ctx: WriteContext, ref: ItemRef): Promise<Raw | null>;
  item(raw: Raw, ctx: WriteContext): ExternalItem | null;
  /** Its description as the tool has it, before we cut it to size. */
  description(raw: Raw, ctx: WriteContext): unknown;
  /** Something in that description ours would lose ("formatting"), or in ours that isn't safe to send. */
  unsafe?(raw: Raw, ours: string, ctx: WriteContext): string | null;
  /** Fields the tool has no place for, or this item hasn't. */
  lacks?: readonly string[] | ((raw: Raw, ctx: WriteContext) => readonly string[]);
  titleMax?: number;
  /** Make the changes; hand back the item if the tool's answer had all of it. */
  change(job: Job<Raw>): Promise<Raw | null>;
  /** Make an item from a title and a description. The rest is sent afterwards. */
  create(ctx: WriteContext, title: string, description: string | null, wanted: FieldMap): Promise<ItemRef | null>;
}

/** Who to put on and take off. Null when that's been refused, or isn't being changed. */
export function peopleFor<Raw>(job: Job<Raw>, label: string): { add: string[]; remove: string[]; one: string | null } | null {
  if (!job.wants("assignee")) return null;
  const change = peopleChange(job.item, job.changes.assignee, label);
  if ("why" in change) {
    job.refuse("assignee", change.why);
    return null;
  }
  // Theirs, where ours was only to come off: there's nothing to do.
  if (!change.add.length && !change.remove.length) {
    job.asIs("assignee");
    return null;
  }
  return { ...change, one: change.add[0] ?? null };
}

const oneLine = (v: FieldValue | undefined) => String(v ?? "").replace(/\s+/g, " ").trim();
/** The same but for spacing, which tools tidy as they save. */
const alike = (a: FieldValue | undefined, b: FieldValue | undefined) => oneLine(a) === oneLine(b);

export function makeWriter<Raw>(parts: Parts<Raw>): ProviderWriter {
  const { label } = parts;
  const read = (raw: Raw, ctx: WriteContext) => {
    const item = parts.item(raw, ctx);
    return item && withPeople(mapStatus(item, parseStatusMap(ctx.config)), ctx.config);
  };
  const valueOf = (item: ExternalItem, f: string): FieldValue => (f === "release" ? (item.releaseId ?? null) : (item.fields[f] ?? null));

  return {
    async read(ctx, ref) {
      const raw = await parts.fetch(ctx, ref);
      return raw && read(raw, ctx);
    },

    async send(ctx, ref, asked) {
      const raw = await parts.fetch(ctx, ref);
      const lacks = typeof parts.lacks === "function" ? (raw ? parts.lacks(raw, ctx) : []) : (parts.lacks ?? []);
      const out: SendResult = { sent: {}, refused: {}, keeps: Object.keys(asked).filter((f) => lacks.includes(f)) };
      const changes = Object.fromEntries(Object.entries(asked).filter(([f]) => !lacks.includes(f)));
      const item = raw && read(raw, ctx);
      if (!raw || !item) return { ...out, refused: Object.fromEntries(Object.keys(changes).map((f) => [f, `It isn't in ${label} any more, or has moved out of what's connected.`])) };

      const wants = (f: string) => Object.hasOwn(changes, f) && !Object.hasOwn(out.refused, f);
      const refuse = (f: string, why: string) => void (out.refused[f] = why);
      if (wants("title")) {
        changes.title = oneLine(changes.title);
        if (!changes.title) refuse("title", `${label} needs a title.`);
        else if (String(item.fields.title).length >= ITEM_TITLE_MAX) refuse("title", `${label}'s title is too long for us to hold, so ours would cut it short. Change it in ${label}.`);
        else if (parts.titleMax && changes.title.length > parts.titleMax) refuse("title", `${label}'s titles stop at ${parts.titleMax} characters.`);
      }
      if (wants("description")) {
        const theirs = parts.description(raw, ctx);
        const ours = String(changes.description ?? "").trim();
        changes.description = ours || null;
        const unsafe = parts.unsafe?.(raw, ours, ctx);
        if (unsafe) refuse("description", unsafe);
        // We only ever read the start of a very long one, so ours is missing its end.
        else if (typeof theirs === "string" && theirs.trim().length > ITEM_DESCRIPTION_MAX) refuse("description", `${label}'s version is too long for us to hold, so ours would cut it short. Change it in ${label}.`);
      }

      const near = new Set<string>();
      let answer: Raw | null = null;
      /** Refused in the same breath as something else, so perhaps not for a fault of their own. */
      const together = new Set<string>();
      let took = false;
      const change = (from: Raw, was: ExternalItem, only?: string) =>
        parts.change({
          ctx,
          ref,
          raw: from,
          item: was,
          changes,
          wants: (f) => (only === undefined || f === only) && wants(f),
          refuse,
          asIs: (f) => void near.add(f),
          async attempt(fields, call) {
            try {
              const done = await call();
              took = true;
              return done;
            } catch (err) {
              // It has just taken another change, so it isn't the key.
              if (!(err instanceof RefusedError) && !(took && err instanceof ReadOnlyKeyError)) throw err;
              for (const f of fields) {
                refuse(f, err instanceof RefusedError ? err.message : `The account that connected isn't allowed to change this in ${label}.`);
                if (fields.length > 1) together.add(f);
              }
              return null;
            }
          },
        });
      if (Object.keys(changes).some(wants)) answer = await change(raw, item);
      // One bad field spoils a request that has several. Asked one by one, only the bad one is held.
      const again = [...together];
      for (const f of again) {
        const latest = await parts.fetch(ctx, ref);
        const was = latest && read(latest, ctx);
        if (!latest || !was) break;
        delete out.refused[f];
        answer = null;
        await change(latest, was, f);
      }
      const left = Object.keys(changes).filter(wants);
      if (!left.length) return out;
      const now = answer ?? (await parts.fetch(ctx, ref));
      const after = now && read(now, ctx);
      if (!after) throw new ProviderError(`${label} didn't say what became of a change. The next sync will look again.`);
      for (const f of left) {
        const got = valueOf(after, f);
        if (near.has(f) || alike(got, changes[f]) || got !== valueOf(item, f)) out.sent[f] = got;
        else out.refused[f] = `${label} kept its own. The account that connected may not be allowed to change this.`;
      }
      return out;
    },

    async create(ctx, given) {
      const title = oneLine(given.title);
      if (!title) throw new ProviderError(`${label} needs a title.`, false, 409);
      if (parts.titleMax && title.length > parts.titleMax) throw new ProviderError(`${label}'s titles stop at ${parts.titleMax} characters.`, false, 409);
      const description = String(given.description ?? "").trim() || null;
      let made: ItemRef | null;
      try {
        made = await parts.create(ctx, title, description, given);
      } catch (err) {
        // Not a no, and not "slow down": it may well exist now.
        if (err instanceof ProviderError && err.status === 502) throw unclear(label);
        throw err;
      }
      if (!made) throw unclear(label);
      return made;
    },
  };
}

const unclear = (label: string) => new ProviderError(`${label} didn't give a clear answer, so it may have made this. Look there before trying again: if it did, the next sync links it by its title.`);

/** A list, section or status by name, and whether the tool itself says what kind it is. */
export interface Place {
  id: string;
  name: string;
  status: FoundryTaskStatus;
  sure?: boolean;
}

/**
 * Where a card should go for the status that's wanted: a place to move it to, or null to leave it.
 * `now` is where the place it's in counts as. Refuses, or says it's near enough, by itself.
 */
export function placeFor<Raw>(job: Job<Raw>, label: string, places: readonly Place[], now: string, words: { one: string; many: string }): Place | null {
  const want = String(job.changes.status);
  const choice = chooseStatus(now, want, namedOptions(places, job.ctx.config));
  if (choice.kind === "pick") return places.find((p) => p.name.toLowerCase() === choice.name) ?? null;
  if (choice.kind === "nothing") job.asIs("status");
  else job.refuse("status", whyNotMoved(choice, want, label, words.one, words.many));
  return null;
}

/**
 * For a tool that ticks things off as well as having places for them (Trello, Asana). Done goes to
 * the one Done list if there is one; anything else comes back unticked. `tick` is left out when
 * there's nothing to say about it.
 */
export function placeAndTick<Raw>(job: Job<Raw>, label: string, places: readonly Place[], now: string, ticked: boolean, words: { one: string; many: string }): { to: Place | null; tick?: boolean } {
  if (job.changes.status === "DONE") {
    const choice = chooseStatus(now, "DONE", namedOptions(places, job.ctx.config));
    return { to: choice.kind === "pick" ? (places.find((p) => p.name.toLowerCase() === choice.name) ?? null) : null, tick: true };
  }
  const to = placeFor(job, label, places, now, words);
  return { to, ...(ticked && job.wants("status") ? { tick: false } : {}) };
}

/** Where the place an item is in counts as, whatever else says about it being finished. */
export function placeStatus(ctx: WriteContext, place: Place | undefined): string {
  if (!place) return "TODO";
  const as = { id: place.id, key: "", url: null, updatedAt: null, fields: { status: place.status }, parentId: null, archived: false, meta: { status: place.name } };
  return String(mapStatus(as, parseStatusMap(ctx.config)).fields.status);
}
