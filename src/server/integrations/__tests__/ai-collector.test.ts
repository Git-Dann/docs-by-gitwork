/** The AI collector end to end, with the web and the model faked (CLAUDE.md §443). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchContext } from "@/server/integrations/adapters/types";

const h = vi.hoisted(() => ({ prompts: [] as { user: string; usageContext: unknown; tier: string }[], reply: "", cache: new Map<string, unknown>(), key: "k" as string | null, fetched: [] as string[] }));
vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUniqueOrThrow: async () => ({}) } } }));
vi.mock("@/server/ai-provider", async (orig) => ({
  parseJsonObject: (await orig<typeof import("@/server/ai-provider")>()).parseJsonObject,
  resolveAiConfig: () => ({ apiKey: h.key }),
  completeText: async (a: (typeof h.prompts)[number]) => {
    h.prompts.push(a);
    return h.reply;
  },
}));
vi.mock("@/server/ai-cache", () => ({
  hashInputs: (v: unknown) => JSON.stringify(v),
  cachedOrCompute: async ({ cacheKey, inputsHash, compute }: { cacheKey: string; inputsHash: string; compute: () => Promise<{ response: unknown }> }) => {
    const k = cacheKey + inputsHash;
    if (!h.cache.has(k)) h.cache.set(k, (await compute()).response);
    return { response: h.cache.get(k) };
  },
}));
vi.mock("@/server/dispatch/library-web", () => {
  class SourceFetchError extends Error {}
  return {
    SourceFetchError,
    fetchSource: async (url: string) => {
      h.fetched.push(url);
      if (url.includes("private")) throw new SourceFetchError("That page needs a sign-in.");
      return { url, kind: "web", mime: "text/html", bytes: Buffer.from("We will add Apple Pay to the basket next month."), title: "Roadmap" };
    },
  };
});
vi.mock("@/server/dispatch/library-read", () => ({ readLibraryFile: async (_w: string, _k: string, _m: string, b: Buffer) => ({ text: b.toString(), detail: null }) }));

import { aiAdapter } from "@/server/integrations/adapters/ai";

const read = async (secrets: Record<string, string>) => {
  const items = [];
  const notes: string[] = [];
  for await (const i of aiAdapter.items({ connectionId: "c", workspaceId: "ws1", secrets, sites: [], siteId: null, scopeKey: "collector", config: null, since: null, startedAt: new Date(), note: (m) => void notes.push(m) } as FetchContext)) items.push(i);
  return { items, notes };
};
const GOOD = '```json\n{"items":[{"title":"Add Apple Pay","quote":"add Apple Pay to the basket","source":1},{"title":"Invented","quote":"something not in the page at all"}]}\n```';

beforeEach(() => {
  h.prompts = [];
  h.cache.clear();
  h.fetched = [];
  h.reply = GOOD;
  h.key = "k";
});

describe("collecting", () => {
  it("reads the links it was given and no others, counts against the business's AI budget, and reports what it left out", async () => {
    const { items, notes } = await read({ links: "https://a.test/roadmap", text: "", brief: "payments" });
    expect(h.fetched).toEqual(["https://a.test/roadmap"]);
    expect(items.map((i) => [i.fields.title, i.url])).toEqual([["Add Apple Pay", "https://a.test/roadmap"]]);
    expect(notes).toEqual(["1 item was left out: the words quoted for it aren't in the source."]);
    expect(h.prompts[0]).toMatchObject({ tier: "light", usageContext: { workspaceId: "ws1", operation: "integrations.collect" } });
    expect(h.prompts[0].user).toMatch(/^What the team is after: payments/);
  });

  it("costs nothing to read the same thing again", async () => {
    await read({ links: "https://a.test/roadmap", text: "", brief: "" });
    await read({ links: "https://a.test/roadmap", text: "", brief: "" });
    expect(h.prompts).toHaveLength(1);
  });

  it("fails out loud: an unreadable source, nothing to read, no key, a garbled answer", async () => {
    await expect(read({ links: "https://a.test\nhttps://private.test", text: "", brief: "" })).rejects.toThrow("https://private.test: That page needs a sign-in.");
    expect(h.prompts).toHaveLength(0);
    await expect(read({ links: "", text: " ", brief: "" })).rejects.toThrow("nothing to read");
    h.key = null;
    await expect(read({ links: "", text: "add Apple Pay", brief: "" })).rejects.toThrow("no AI key");
    h.key = "k";
    h.reply = "Sorry, I can't do that.";
    await expect(read({ links: "", text: "add Apple Pay", brief: "" })).rejects.toThrow("couldn't be read");
    // And a garbled answer isn't remembered as the answer.
    h.reply = GOOD;
    expect((await read({ links: "", text: "add Apple Pay to the basket", brief: "" })).items).toHaveLength(1);
  });
});
