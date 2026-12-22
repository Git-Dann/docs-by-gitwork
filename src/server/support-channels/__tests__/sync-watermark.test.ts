// @vitest-environment node
/**
 * Care connectors move `lastSyncedAt` on only when the whole window was read (§430):
 *  - Gmail: not after a per-thread error, nor when the 500-message cap left mail unread;
 *  - the shared ingest core: not for a time-window adapter (Reddit, app stores) that reported
 *    errors;
 *  - Reddit re-reads a 10-minute overlap instead of starting exactly at lastSyncedAt.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  connectionUpdates: [] as Record<string, unknown>[],
  listPages: [] as { messages: { id: string; threadId: string }[]; nextPageToken?: string }[],
  threadError: false,
  redditResult: null as null | { items: unknown[]; diagnostics: Record<string, unknown> },
  atomPosts: [] as unknown[],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    accountConnection: {
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        s.connectionUpdates.push(data);
        return {};
      }),
    },
    supportConversation: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "conv", lastMessageAt: null })),
      update: vi.fn(),
    },
    supportMessage: { findFirst: vi.fn(async () => null), create: vi.fn() },
  },
}));
vi.mock("@/server/support", () => ({ recordMessageActivity: vi.fn() }));
vi.mock("@/server/support-scraper-config", () => ({ encryptScraperConfig: (c: unknown) => c }));
vi.mock("@/server/stored-secret", () => ({ readSecret: () => "{}" }));
vi.mock("googleapis", () => {
  class GoogleAuth {
    async getClient() {
      return {};
    }
  }
  let page = 0;
  return {
    google: {
      auth: { GoogleAuth },
      gmail: () => ({
        users: {
          messages: {
            list: vi.fn(async ({ pageToken }: { pageToken?: string }) => {
              if (!pageToken) page = 0;
              return { data: s.listPages[page++] ?? { messages: [] } };
            }),
            get: vi.fn(async () => ({ data: {} })),
          },
          threads: {
            get: vi.fn(async () => {
              if (s.threadError) throw new Error("boom");
              return { data: { messages: [] } };
            }),
            modify: vi.fn(),
          },
        },
      }),
    },
  };
});
vi.mock("../shared", async (orig) => ({
  ...(await orig<typeof import("../shared")>()),
  parseRedditAtom: () => s.atomPosts,
}));

import { gmailAdapter } from "../gmail";
import { redditAdapter } from "../reddit";
import { runChannelSync } from "../index";
import type { SyncContext } from "../types";

const LAST = new Date("2026-12-20T12:00:00Z");

function ctx(source: string, scraperConfig: unknown = {}): SyncContext {
  return {
    connection: {
      id: "conn",
      source,
      scraperConfig,
      syncCursor: null,
      lastSyncedAt: LAST,
      ingestFrom: null,
      health: "CONNECTED",
      lastSyncStats: null,
      label: "Inbox",
    },
    client: { id: "cl", name: "Client", slug: "client" },
    workspace: { id: "ws", googleServiceAccountJson: "enc", googleSubjectEmail: "inbox@x.test" },
  } as unknown as SyncContext;
}

const msgs = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `m${from + i}`, threadId: `t${from + i}` }));

beforeEach(() => {
  s.connectionUpdates = [];
  s.listPages = [];
  s.threadError = false;
  s.atomPosts = [];
  vi.unstubAllGlobals();
});

describe("Gmail watermark", () => {
  it("advances after a clean read", async () => {
    s.listPages = [{ messages: msgs(2) }];
    await gmailAdapter.run!(ctx("GMAIL"));
    expect(s.connectionUpdates).toHaveLength(1);
  });

  it("holds after a per-thread error", async () => {
    s.listPages = [{ messages: msgs(2) }];
    s.threadError = true;
    const res = await gmailAdapter.run!(ctx("GMAIL"));
    expect(res.errors.length).toBeGreaterThan(0);
    expect(s.connectionUpdates).toHaveLength(0);
  });

  it("holds when the 500-message cap left mail unread", async () => {
    s.listPages = Array.from({ length: 5 }, (_, p) => ({ messages: msgs(100, p * 100), nextPageToken: `p${p + 1}` }));
    await gmailAdapter.run!(ctx("GMAIL"));
    expect(s.connectionUpdates).toHaveLength(0);
  });
});

describe("Reddit", () => {
  const post = (createdMs: number) => ({
    id: "abc",
    title: "Help",
    body: "body",
    author: "someone",
    permalink: "/r/x/abc",
    created_utc: Math.floor(createdMs / 1000),
  });

  it("reads a post created just before the last sync (overlap)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => "<feed/>" })));
    s.atomPosts = [post(LAST.getTime() - 5 * 60 * 1000)];
    const res = await redditAdapter.fetchItems!(ctx("REDDIT", { subreddit: "x" }));
    expect(res.items).toHaveLength(1);
  });

  it("the ingest core holds lastSyncedAt when a time-window adapter reports errors", async () => {
    // Two posts parsed; the second throws mid-loop, so the adapter returns one item + an error.
    const bad = post(LAST.getTime() + 60_000);
    Object.defineProperty(bad, "title", { get: () => { throw new Error("bad entry"); } });
    s.atomPosts = [post(LAST.getTime() + 30_000), bad];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => "<feed/>" })));
    const res = await runChannelSync(ctx("REDDIT", { subreddit: "x" }));
    expect(res.errors.length).toBeGreaterThan(0);
    expect(s.connectionUpdates.length).toBeGreaterThan(0);
    expect(s.connectionUpdates.at(-1)).not.toHaveProperty("lastSyncedAt");
  });

  it("the ingest core advances lastSyncedAt after a clean run", async () => {
    s.atomPosts = [post(LAST.getTime() + 30_000)];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => "<feed/>" })));
    await runChannelSync(ctx("REDDIT", { subreddit: "x" }));
    expect(s.connectionUpdates.at(-1)).toHaveProperty("lastSyncedAt");
  });
});
