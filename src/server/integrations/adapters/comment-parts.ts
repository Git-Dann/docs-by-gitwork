/** What every tool's comments have in common (CLAUDE.md §483). */

import { moment, text } from "@/lib/integrations/item";
import { ProviderError, type ExternalComment } from "@/server/integrations/adapters/types";

export const COMMENTS_PER_ITEM = 50;
/** Pages of a hundred, where a whole project's are read at once. */
export const COMMENT_PAGES = 10;
const BODY_MAX = 10_000;

/** One comment, or nothing if it has no words, no date, or is from before `since`. */
export function externalComment(since: Date, c: { id: unknown; item: { id: unknown } | { key: unknown }; author: unknown; body: unknown; at: unknown }): ExternalComment[] {
  const id = text(c.id, 200);
  const at = moment(c.at);
  const body = typeof c.body === "string" ? c.body.trim().slice(0, BODY_MAX) : "";
  const ref = "id" in c.item ? text(c.item.id, 200) : text(c.item.key, 200);
  if (!id || !at || !body || !ref || at < since) return [];
  return [{ id, item: "id" in c.item ? { id: ref } : { key: ref }, author: text(c.author, 200), body, at }];
}

/** The id of the comment just made. Without one it would come back as the client's. */
export function madeComment(label: string, id: unknown): string {
  const made = text(id, 200);
  if (!made) throw new ProviderError(`${label} didn't say whether it took the comment. Look there before sending it again.`);
  return made;
}
