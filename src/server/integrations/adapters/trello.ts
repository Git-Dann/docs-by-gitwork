/** Trello: a board's cards, with a key and token (CLAUDE.md §445). A card's list is its status. */

import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
import { apiJson } from "@/server/integrations/adapters/http";
import type { ProviderAdapter, ProviderScope } from "@/server/integrations/adapters/types";

const API = "https://api.trello.com/1";
const PAGE = 1000;

/** In a header, not the address: addresses end up in logs. */
const headers = (s: Record<string, string>) => ({ Authorization: `OAuth oauth_consumer_key="${encodeURIComponent(s.apiKey)}", oauth_token="${encodeURIComponent(s.apiToken)}"` });

export function trelloItem(card: unknown, lists: ReadonlyMap<string, string>): ExternalItem | null {
  const id = text(prop(card, "id"), 100);
  if (!id) return null;
  const list = lists.get(text(prop(card, "idList"), 100) ?? "") ?? null;
  const number = text(prop(card, "idShort"), 20);
  const key = number ? `#${number}` : id;
  const labels = asArray(prop(card, "labels")).flatMap((l) => text(prop(l, "name"), 100) ?? []);
  return {
    id,
    key,
    url: httpUrl(prop(card, "shortUrl")),
    updatedAt: moment(prop(card, "dateLastActivity")),
    fields: itemFields({
      title: prop(card, "name"),
      fallbackTitle: "Card with no title",
      description: prop(card, "desc"),
      status: prop(card, "dueComplete") === true ? "DONE" : statusFromName(list),
      priority: labels.map(priorityFromName).find((p) => p !== "MEDIUM") ?? "MEDIUM",
      dueDate: prop(card, "due"),
    }),
    parentId: null,
    archived: prop(card, "closed") === true,
    finished: prop(card, "dueComplete") === true,
    meta: { key, status: list, assignee: null },
  };
}

export const trelloAdapter: ProviderAdapter = {
  provider: "TRELLO",
  oldestFirst: false,
  async account({ secrets }) {
    return text(prop(await apiJson("Trello", `${API}/members/me?fields=fullName`, { headers: headers(secrets) }), "fullName"), 200);
  },
  async listScopes({ secrets }) {
    const boards = asArray(await apiJson("Trello", `${API}/members/me/boards?filter=open&fields=name,url,idOrganization&organization=true&organization_fields=displayName`, { headers: headers(secrets) }));
    return boards.flatMap((b): ProviderScope[] => {
      const id = text(prop(b, "id"), 100);
      if (!id) return [];
      return [
        {
          id,
          name: text(prop(b, "name"), 200) ?? "Untitled board",
          url: httpUrl(prop(b, "url")),
          groupId: text(prop(b, "idOrganization"), 100) ?? "personal",
          groupName: text(prop(prop(b, "organization"), "displayName"), 200) ?? "Your boards",
        },
      ];
    });
  },
  async *items({ secrets, scopeKey, since }) {
    const board = `${API}/boards/${encodeURIComponent(scopeKey)}`;
    const lists = new Map(
      asArray(await apiJson("Trello", `${board}/lists?filter=all&fields=name`, { headers: headers(secrets) })).flatMap((l): [string, string][] => {
        const id = text(prop(l, "id"), 100);
        return id ? [[id, text(prop(l, "name"), 200) ?? ""]] : [];
      }),
    );
    // Trello pages by a card's age, newest first, and can't ask for "changed since", so the whole
    // board is read (1,000 cards a page) and what hasn't changed is dropped here.
    let before: string | null = null;
    for (;;) {
      const cards = asArray(
        await apiJson(
          "Trello",
          `${board}/cards?filter=all&limit=${PAGE}&fields=name,desc,due,dueComplete,closed,idList,idShort,labels,dateLastActivity,shortUrl${before ? `&before=${encodeURIComponent(before)}` : ""}`,
          { headers: headers(secrets) },
        ),
      );
      const ids: string[] = [];
      for (const c of cards) {
        const item = trelloItem(c, lists);
        if (!item) continue;
        ids.push(item.id);
        if (!since || !item.updatedAt || item.updatedAt >= since) yield item;
      }
      // An id starts with its creation time, so the smallest is the oldest.
      const oldest: string | undefined = ids.sort()[0];
      if (cards.length < PAGE || !oldest || oldest === before) return;
      before = oldest;
    }
  },
};
