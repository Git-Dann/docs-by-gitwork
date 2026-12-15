import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Slack and Drive in the knowledge index (§373), on a real Postgres with pgvector. Slack, Drive
 * and the embedding provider are stand-ins; the indexer, the rules and the SQL are the real code.
 *
 *  - Only a client's linked internal channel is indexed: never a Slack Connect channel, a shared
 *    channel or one no client is linked to; bot posts, joins and leaves are left out.
 *  - A Drive folder is indexed only while its wiki's Drive section is on.
 *  - An asker searching clients without Acme gets none of Acme's Slack or Drive.
 *  - Embeddings carry their model; a question is compared only with passages of its model, and a
 *    change of embedder re-embeds.
 *  - Switching Slack off in Dispatch, the Drive section off, or unlinking a channel removes passages.
 *
 * Its own workspace, removed afterwards; nothing is shared with the two-business fixtures.
 */

const T = (d: string, hh: number, mm = 0) => String(Date.UTC(2026, 11, Number(d), hh, mm) / 1000);
const NOW = new Date("2026-12-15T12:00:00Z");

const slackCalls: string[] = [];
vi.mock("@/server/slack/client", async (orig) => {
  const actual = await orig<typeof import("@/server/slack/client")>();
  const ok = <T>(data: T) => ({ ok: true, data });
  return {
    ...actual,
    conversationsInfo: vi.fn(async (_t: string, channel: string) => {
      slackCalls.push(`info:${channel}`);
      if (channel === "CPRIV") return ok({ channel: { id: channel, name: "acme-team", is_private: true } });
      if (channel === "CSHARED") return ok({ channel: { id: channel, name: "bolt-shared", is_ext_shared: true } });
      return { ok: false, error: "channel_not_found", data: {} };
    }),
    conversationHistory: vi.fn(async (_t: string, input: { channel: string; oldest?: string; latest?: string }) => {
      slackCalls.push(`history:${input.channel}`);
      if (input.channel !== "CPRIV") return ok({ messages: [] });
      const all = [
        { ts: T("14", 10), user: "U1", text: "Shall we launch loyalty on 14 March?", reply_count: 1, latest_reply: T("14", 11), thread_ts: T("14", 10) },
        { ts: T("14", 10, 5), bot_id: "B1", user: "UFOUNDRY", text: "Foundry daily update: secret bot text" },
        { ts: T("14", 10, 6), user: "U2", subtype: "channel_join", text: "joined" },
        { ts: T("10", 9), user: "U2", text: "The penguin mascot is approved by <@U1>." },
      ];
      const lo = Number(input.oldest ?? 0);
      const hi = Number(input.latest ?? 9e12);
      return ok({ messages: all.filter((m) => Number(m.ts) > lo && Number(m.ts) < hi).reverse(), has_more: false });
    }),
    conversationReplies: vi.fn(async (_t: string, input: { channel: string; ts: string }) => {
      slackCalls.push(`replies:${input.channel}`);
      return ok({ messages: [{ ts: input.ts, user: "U1", text: "parent" }, { ts: T("14", 11), user: "U2", text: "Agreed: loyalty launches 14 March." }] });
    }),
    usersInfo: vi.fn(async (_t: string, user: string) => ok({ user: { id: user, real_name: user === "U1" ? "Dan Lindsay" : "Syed Ali" } })),
  };
});

const driveFiles = [
  { id: "F-DOC", name: "Brief", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-12-01T10:00:00Z", parents: ["1AcmeRootFolderId0000000000"] },
  { id: "F-PDF", name: "Contract.pdf", mimeType: "application/pdf", modifiedTime: "2026-12-01T10:00:00Z", size: "100", parents: ["1AcmeRootFolderId0000000000"] },
];
const fakeDrive = {
  files: {
    get: vi.fn(async ({ fileId }: { fileId: string }) => ({ data: { id: fileId, name: "Acme folder", mimeType: "application/vnd.google-apps.folder" } })),
    list: vi.fn(async ({ q }: { q: string }) => ({ data: { files: q.includes("mimeType = 'application/vnd.google-apps.folder'") ? [] : driveFiles } })),
    export: vi.fn(async () => ({ data: "The brief: the zebra theme is signed off." })),
  },
};
vi.mock("@/server/wiki-drive", () => ({ readerDrive: vi.fn(async () => ({ drive: fakeDrive, accessToken: async () => null })) }));
vi.mock("@/server/knowledge/embed", async (orig) => {
  const actual = await orig<typeof import("@/server/knowledge/embed")>();
  return { ...actual, embedTexts: vi.fn(async (_e: unknown, texts: string[]) => texts.map(() => Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0)))) };
});

const { prisma } = await import("@/lib/prisma");
const { indexSlack } = await import("@/server/knowledge/slack");
const { indexDrive } = await import("@/server/knowledge/drive");
const { indexWorkspace } = await import("@/server/knowledge/index");
const { searchKnowledge, hasEmbeddings } = await import("@/server/knowledge/search");

const WS = "ws-scratch-373";
const chunks = (type: string) =>
  prisma.$queryRaw<Array<{ clientId: string; sourceId: string; title: string; text: string; meta: Record<string, unknown> }>>`
    SELECT "clientId", "sourceId", "title", "text", "meta" FROM "KnowledgeChunk" WHERE "workspaceId" = ${WS} AND "sourceType" = ${type} ORDER BY "sourceId", "position"`;

beforeAll(async () => {
  await prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${WS}`;
  await prisma.rateLimitHit.deleteMany({ where: { bucket: { contains: WS } } });
  await prisma.clientWiki.deleteMany({ where: { client: { workspaceId: WS } } });
  await prisma.workspaceClient.deleteMany({ where: { workspaceId: WS } });
  await prisma.workspace.deleteMany({ where: { id: WS } });
  await prisma.workspace.create({ data: { id: WS, name: "Scratch", slug: "scratch-373", slackBotToken: "xoxb-test", slackBotUserId: "UFOUNDRY" } });
  // A: private internal channel; B: its "internal" channel is a Slack Connect one; C: shared channel only.
  await prisma.workspaceClient.create({ data: { id: "cl-a", workspaceId: WS, name: "Acme", slug: "acme", slackInternalChannelId: "CPRIV", googleDriveFolderUrl: "https://drive.google.com/drive/folders/1AcmeRootFolderId0000000000" } });
  await prisma.workspaceClient.create({ data: { id: "cl-b", workspaceId: WS, name: "Bolt", slug: "bolt", slackInternalChannelId: "CSHARED", googleDriveFolderUrl: "https://drive.google.com/drive/folders/1BoltRootFolderId0000000000" } });
  await prisma.workspaceClient.create({ data: { id: "cl-c", workspaceId: WS, name: "Cog", slug: "cog", slackExternalChannelId: "CEXT" } });
  await prisma.clientWiki.create({ data: { clientId: "cl-a", driveEnabled: true, driveReaderUserId: "reader-1" } });
  await prisma.clientWiki.create({ data: { clientId: "cl-b", driveEnabled: false, driveReaderUserId: "reader-1" } });
});

afterAll(async () => {
  await prisma.$executeRaw`DELETE FROM "KnowledgeChunk" WHERE "workspaceId" = ${WS}`;
  await prisma.rateLimitHit.deleteMany({ where: { bucket: { contains: WS } } });
  await prisma.clientWiki.deleteMany({ where: { client: { workspaceId: WS } } });
  await prisma.workspaceClient.deleteMany({ where: { workspaceId: WS } });
  await prisma.workspace.deleteMany({ where: { id: WS } });
});

describe("Slack and Drive in the knowledge index (§373)", () => {
  it("indexes only the linked internal channel, by channel-day, with names, threads and no bot noise", async () => {
    const r = await indexSlack(WS, NOW);
    expect(r.limited).toBe(false);
    const rows = await chunks("slack");
    expect(new Set(rows.map((x) => x.clientId))).toEqual(new Set(["cl-a"]));
    expect(rows.map((x) => x.sourceId).sort()).toEqual(["CPRIV:2026-12-10", "CPRIV:2026-12-14"]);
    const day = rows.find((x) => x.sourceId === "CPRIV:2026-12-14")!;
    expect(day.title).toBe("#acme-team, Monday 14 December 2026");
    expect(day.text).toContain("10:00 Dan Lindsay: Shall we launch loyalty on 14 March?");
    expect(day.text).toContain("↳ 11:00 Syed Ali: Agreed: loyalty launches 14 March.");
    expect(day.text).not.toContain("secret bot text");
    expect(day.text).not.toContain("joined");
    expect(rows.find((x) => x.sourceId === "CPRIV:2026-12-10")!.text).toContain("approved by @Dan Lindsay");
    // The Slack Connect channel is checked and refused; the shared-only client is never read.
    expect(slackCalls).not.toContain("history:CSHARED");
    expect(slackCalls.some((c) => c.includes("CEXT"))).toBe(false);
  });

  it("a second run re-reads only the last days, and rebuilds nothing unchanged", async () => {
    slackCalls.length = 0;
    await indexSlack(WS, new Date(NOW.getTime() + 10 * 60_000));
    expect(slackCalls.filter((c) => c.startsWith("replies"))).toEqual([]);
    expect(slackCalls.filter((c) => c.startsWith("history")).length).toBe(1);
  });

  it("indexes the Drive folder whose wiki section is on, text files only", async () => {
    await indexDrive(WS, NOW);
    const rows = await chunks("drive");
    expect(rows.map((x) => [x.clientId, x.sourceId])).toEqual([["cl-a", "cl-a:F-DOC"]]);
    expect(rows[0].text).toContain("zebra theme");
    expect(rows[0].meta).toMatchObject({ rootId: "1AcmeRootFolderId0000000000", fileId: "F-DOC" });
  });

  it("an asker without access to Acme gets none of its Slack or Drive, one with access does", async () => {
    const none = await searchKnowledge({ workspaceId: WS, clientIds: ["cl-b", "cl-c"], question: "loyalty zebra penguin", allowPrices: false });
    expect(none).toEqual([]);
    const some = await searchKnowledge({ workspaceId: WS, clientIds: ["cl-a"], question: "loyalty launch", allowPrices: false });
    expect(some.map((h) => h.sourceType)).toContain("slack");
    const drive = await searchKnowledge({ workspaceId: WS, clientIds: ["cl-a"], question: "zebra", allowPrices: false, types: ["drive"] });
    expect(drive).toHaveLength(1);
  });

  it("embeds with the workspace's embedder, compares only the same model, and re-embeds when it changes", async () => {
    const openai = { provider: "OPENAI" as const, model: "text-embedding-3-small", key: "k" };
    const gemini = { provider: "GEMINI" as const, model: "gemini-embedding-001", key: "g" };
    await indexWorkspace(WS, openai, NOW);
    expect(await hasEmbeddings(WS, openai.model)).toBe(true);
    expect(await hasEmbeddings(WS, gemini.model)).toBe(false);
    const q = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
    const byMeaning = (model: string) => searchKnowledge({ workspaceId: WS, clientIds: ["cl-a"], question: "qqqqnomatch", allowPrices: false, questionEmbedding: q, embeddingModel: model });
    expect((await byMeaning(openai.model)).length).toBeGreaterThan(0);
    expect(await byMeaning(gemini.model)).toEqual([]);
    // A legacy row (no model) counts as OpenAI's.
    await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET "embeddingModel" = NULL WHERE "workspaceId" = ${WS}`;
    expect(await hasEmbeddings(WS, openai.model)).toBe(true);
    // The workspace moves to Gemini: everything is embedded again, under Gemini's model.
    await indexWorkspace(WS, gemini, new Date(NOW.getTime() + 20 * 60_000));
    const [left] = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM "KnowledgeChunk" WHERE "workspaceId" = ${WS} AND coalesce("embeddingModel", '') <> 'gemini-embedding-001'`;
    expect(Number(left.n)).toBe(0);
    expect((await byMeaning(gemini.model)).length).toBeGreaterThan(0);
  });

  it("switching Slack off in Dispatch removes its passages; switching Drive's section off removes Drive's", async () => {
    await prisma.workspace.update({ where: { id: WS }, data: { dispatchConfig: { disabledSources: ["slack"] } } });
    slackCalls.length = 0;
    await indexWorkspace(WS, null, new Date(NOW.getTime() + 30 * 60_000));
    expect(await chunks("slack")).toEqual([]);
    expect(slackCalls).toEqual([]);
    await prisma.clientWiki.update({ where: { clientId: "cl-a" }, data: { driveEnabled: false } });
    await indexDrive(WS, new Date(NOW.getTime() + 40 * 60_000));
    expect(await chunks("drive")).toEqual([]);
  });

  it("a channel unlinked from its client loses its passages without a Slack call", async () => {
    await prisma.workspace.update({ where: { id: WS }, data: { dispatchConfig: {} } });
    await prisma.rateLimitHit.deleteMany({ where: { bucket: { contains: WS } } });
    await indexSlack(WS, NOW);
    expect((await chunks("slack")).length).toBeGreaterThan(0);
    await prisma.workspaceClient.update({ where: { id: "cl-a" }, data: { slackInternalChannelId: null } });
    slackCalls.length = 0;
    await indexSlack(WS, NOW);
    expect(await chunks("slack")).toEqual([]);
    expect(slackCalls.filter((c) => c.includes("CPRIV"))).toEqual([]);
  });
});
