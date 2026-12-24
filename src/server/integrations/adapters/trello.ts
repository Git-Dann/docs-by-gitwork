/** Trello: a board's cards, with a key and token (CLAUDE.md §445). A card's list is its status. */

import { itemPeople, toolPerson } from "@/lib/integrations/people";
import { asArray, httpUrl, itemFields, moment, priorityFromName, prop, statusFromName, text, type ExternalItem } from "@/lib/integrations/item";
import { namedOptions, planLabels } from "@/lib/integrations/write-back";
import { externalComment, madeComment } from "@/server/integrations/adapters/comment-parts";
import { apiJson, orGone } from "@/server/integrations/adapters/http";
import { RefusedError, type ProviderAdapter, type ProviderHooks, type ProviderScope, type ProviderComments } from "@/server/integrations/adapters/types";
import { hookId } from "@/server/integrations/adapters/hook-parts";
import { peopleFor, makeWriter, placeAndTick, placeStatus, type Place } from "@/server/integrations/adapters/writer";

const API = "https://api.trello.com/1";
const PAGE = 1000;

/** In a header, not the address: addresses end up in logs. */
const headers = (s: Record<string, string>) => ({ Authorization: `OAuth oauth_consumer_key="${encodeURIComponent(s.apiKey)}", oauth_token="${encodeURIComponent(s.apiToken)}"` });

const labelsOf = (card: unknown) => asArray(prop(card, "labels")).flatMap((l) => text(prop(l, "name"), 100) ?? []);
const trelloPriority = (labels: string[]) => labels.map(priorityFromName).find((p) => p !== "MEDIUM") ?? "MEDIUM";

export function trelloItem(card: unknown, lists: ReadonlyMap<string, string>): ExternalItem | null {
  const id = text(prop(card, "id"), 100);
  if (!id) return null;
  const list = lists.get(text(prop(card, "idList"), 100) ?? "") ?? null;
  const number = text(prop(card, "idShort"), 20);
  const key = number ? `#${number}` : id;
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
      priority: trelloPriority(labelsOf(card)),
      dueDate: prop(card, "due"),
    }),
    parentId: null,
    people: itemPeople(false, asArray(prop(card, "idMembers")).map((id) => ({ id }))),
    archived: prop(card, "closed") === true,
    finished: prop(card, "dueComplete") === true,
    meta: { key, status: list, assignee: null },
  };
}

const CARD = "name,desc,due,dueComplete,closed,idList,idShort,idMembers,labels,dateLastActivity,shortUrl";

interface TrelloCard {
  card: unknown;
  /** Every list, and the ones still open: a card is only moved to one of those. */
  names: Map<string, string>;
  lists: Place[];
}

const trelloWriter = makeWriter<TrelloCard>({
  label: "Trello",
  async fetch({ secrets, scopeKey }, ref) {
    const h = { headers: headers(secrets) };
    const card = await orGone(apiJson<unknown>("Trello", `${API}/cards/${encodeURIComponent(ref.id)}?fields=${CARD},idBoard`, h));
    if (!card || text(prop(card, "idBoard"), 100) !== scopeKey) return null;
    const all = asArray(await apiJson("Trello", `${API}/boards/${encodeURIComponent(scopeKey)}/lists?filter=all&fields=name,closed`, h)).flatMap((l) => {
      const id = text(prop(l, "id"), 100);
      const name = text(prop(l, "name"), 200) ?? "";
      return id ? [{ id, name, status: statusFromName(name), closed: prop(l, "closed") === true }] : [];
    });
    return { card, names: new Map(all.map((l) => [l.id, l.name])), lists: all.filter((l) => !l.closed) };
  },
  item: ({ card, names }) => trelloItem(card, names),
  description: ({ card }) => prop(card, "desc"),
  async change(job) {
    const { ctx, changes, wants, raw } = job;
    const { card, lists } = raw;
    const h = { headers: headers(ctx.secrets), write: true };
    const at = `${API}/cards/${encodeURIComponent(job.ref.id)}`;
    const body: Record<string, unknown> = {};
    if (wants("title")) body.name = changes.title;
    if (wants("description")) body.desc = changes.description ?? "";
    // The time of day the client set stays.
    if (wants("dueDate")) body.due = changes.dueDate === null ? null : `${changes.dueDate}T${text(prop(card, "due"), 40)?.slice(11) || "12:00:00.000Z"}`;
    if (wants("status")) {
      const ticked = prop(card, "dueComplete") === true;
      const here = lists.find((l) => l.id === prop(card, "idList"));
      const { to, tick } = placeAndTick(job, "Trello", lists, placeStatus(ctx, here), ticked, { one: "list", many: "lists" });
      if (to) body.idList = to.id;
      // In a Done list it's done already; without one, tick it off where it is.
      if (tick === false || (tick && !to)) body.dueComplete = tick;
    }
    if (Object.keys(body).length) await job.attempt(Object.keys(changes).filter((f) => f !== "priority" && f !== "assignee" && wants(f)), () => apiJson("Trello", at, { ...h, method: "PUT", body }));
    const people = peopleFor(job, "Trello");
    if (people) {
      await job.attempt(["assignee"], async () => {
        for (const id of people.add) await apiJson("Trello", `${at}/idMembers?value=${encodeURIComponent(id)}`, { ...h, method: "POST" });
        for (const id of people.remove) await apiJson("Trello", `${at}/idMembers/${encodeURIComponent(id)}`, { ...h, method: "DELETE" });
      });
    }
    if (wants("priority")) {
      const all = asArray(await apiJson("Trello", `${API}/boards/${encodeURIComponent(ctx.scopeKey)}/labels?limit=1000&fields=name`, { headers: h.headers }));
      const idOf = (from: unknown[], name: string) => encodeURIComponent(text(prop(from.find((l) => text(prop(l, "name"), 100) === name), "id"), 100) ?? "");
      const plan = planLabels("priority", String(changes.priority), labelsOf(card), labelsOf({ labels: all }), trelloPriority);
      if ("why" in plan) job.refuse("priority", plan.why);
      else if ("asIs" in plan) job.asIs("priority");
      else {
        await job.attempt(["priority"], async () => {
          for (const l of plan.add) await apiJson("Trello", `${at}/idLabels?value=${idOf(all, l)}`, { ...h, method: "POST" });
          for (const l of plan.remove) await apiJson("Trello", `${at}/idLabels/${idOf(asArray(prop(card, "labels")), l)}`, { ...h, method: "DELETE" });
        });
      }
    }
    return null;
  },
  async create({ secrets, scopeKey, config }, name, desc, wanted) {
    const h = { headers: headers(secrets) };
    const lists = asArray(await apiJson("Trello", `${API}/boards/${encodeURIComponent(scopeKey)}/lists?filter=open&fields=name`, h)).flatMap((l) => {
      const id = text(prop(l, "id"), 100);
      const at = text(prop(l, "name"), 200) ?? "";
      return id ? [{ id, name: at, status: statusFromName(at) }] : [];
    });
    if (!lists.length) throw new RefusedError("Trello", "that board has no lists to put a card in");
    const options = namedOptions(lists, config);
    const start = [String(wanted.status), "TODO", "BACKLOG"].map((s) => options.find((o) => o.status === s)).find(Boolean) ?? lists[0];
    const made = await apiJson("Trello", `${API}/cards`, { ...h, write: true, once: true, method: "POST", body: { idList: lists.find((l) => l.name === start.name)?.id, name, ...(desc ? { desc } : {}) } });
    const id = text(prop(made, "id"), 100);
    return id ? { id, key: null } : null;
  },
});

const trelloHooks: ProviderHooks = {
  // Trello signs with the key's own secret, which nobody gives us: the address is what's checked.
  async subscribe({ secrets, scopeKey }, url) {
    const made = await apiJson("Trello", `${API}/webhooks`, { headers: headers(secrets), write: true, once: true, method: "POST", body: { callbackURL: url, idModel: scopeKey, description: "Foundry" } });
    return { id: hookId("Trello", prop(made, "id")) };
  },
  async unsubscribe({ secrets }, id) {
    await orGone(apiJson("Trello", `${API}/webhooks/${encodeURIComponent(id)}`, { headers: headers(secrets), method: "DELETE" }));
  },
  about(payload) {
    const data = prop(prop(payload, "action"), "data");
    const card = text(prop(prop(data, "card"), "id"), 100);
    if (card) return [{ id: card, key: null }];
    // A list or label renamed says something new about cards that don't count as changed themselves.
    return prop(data, "list") || prop(data, "label") ? "afresh" : [];
  },
};

const trelloComments: ProviderComments = {
  everywhere: true,
  async read({ secrets, scopeKey }, since) {
    const list = asArray(await apiJson("Trello", `${API}/boards/${encodeURIComponent(scopeKey)}/actions?filter=commentCard&limit=${PAGE}&since=${encodeURIComponent(since.toISOString())}&memberCreator_fields=fullName`, { headers: headers(secrets) }));
    return list.flatMap((a) => externalComment(since, { id: prop(a, "id"), item: { id: prop(prop(prop(a, "data"), "card"), "id") }, author: prop(prop(a, "memberCreator"), "fullName"), body: prop(prop(a, "data"), "text"), at: prop(a, "date") }));
  },
  async add({ secrets }, item, body) {
    const made = await apiJson("Trello", `${API}/cards/${encodeURIComponent(item.id)}/actions/comments`, { headers: headers(secrets), write: true, once: true, method: "POST", body: { text: body } });
    return madeComment("Trello", prop(made, "id"));
  },
};

export const trelloAdapter: ProviderAdapter = {
  provider: "TRELLO",
  writer: trelloWriter,
  hooks: trelloHooks,
  comments: trelloComments,
  async people({ secrets, scopeKey }) {
    const list = asArray(await apiJson("Trello", `${API}/boards/${encodeURIComponent(scopeKey)}/members?fields=fullName`, { headers: headers(secrets) }));
    return list.flatMap((m) => toolPerson({ id: prop(m, "id"), name: prop(m, "fullName") }));
  },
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
          `${board}/cards?filter=all&limit=${PAGE}&fields=${CARD}${before ? `&before=${encodeURIComponent(before)}` : ""}`,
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
