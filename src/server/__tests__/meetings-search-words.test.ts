import { describe, expect, it, vi } from "vitest";

/** Meeting search matches words, not one phrase (§357). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const findMany = vi.hoisted(() => vi.fn<(args: any) => Promise<unknown[]>>(async () => []));
vi.mock("@/lib/prisma", () => ({ prisma: { meeting: { findMany } } }));

const { listClientMeetings } = await import("../meetings");
const wordsIn = (clause: { OR: Record<string, { contains: string }>[] }[]) => clause.map((c) => Object.values(c.OR[0])[0].contains);

describe("listClientMeetings search", () => {
  it("wants every word by default, each anywhere in the meeting", async () => {
    await listClientMeetings("ws", "c1", "iOS release feedback");
    const where = findMany.mock.calls.at(-1)![0].where;
    expect(wordsIn(where.AND)).toEqual(["ios", "release", "feedback"]);
    expect(Object.keys(where.AND[0].OR.reduce((a: object, c: object) => ({ ...a, ...c }), {}))).toEqual(["title", "summary", "transcriptText"]);
  });

  it("wants any word for Dispatch, which ranks the results", async () => {
    await listClientMeetings("ws", "c1", "iOS release feedback", { match: "any" });
    expect(wordsIn(findMany.mock.calls.at(-1)![0].where.OR)).toEqual(["ios", "release", "feedback"]);
  });

  it("filters nothing without a query, and keeps a stop-word-only query whole", async () => {
    await listClientMeetings("ws", "c1");
    expect(findMany.mock.calls.at(-1)![0].where).toEqual({ workspaceId: "ws", clientId: "c1" });
    await listClientMeetings("ws", "c1", "who is it");
    expect(wordsIn(findMany.mock.calls.at(-1)![0].where.AND)).toEqual(["who is it"]);
  });
});
