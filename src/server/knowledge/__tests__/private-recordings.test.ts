import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * §430: a Foundry OS recording is private to its owner even once filed under a client, so the
 * knowledge layer (and the fact sheet, which reads through the same loader) never indexes it,
 * and the daily sweeps treat it as gone so passages and facts indexed earlier are removed.
 */

const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { meeting: { findMany: (a: unknown) => findMany(a) } } }));

const { LOADERS, existingIds } = await import("../sources");
const { existingFactSourceIds } = await import("@/server/client-facts/sources");

const row = (over: Record<string, unknown>) => ({
  id: "m1", source: "GOOGLE_MEET", clientId: "c1", title: "Kick-off", startedAt: new Date("2026-12-01"), createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-02"), summary: "We agreed the launch date.", decisions: [], transcriptText: "Ann: hello", actionItems: [], ...over,
});

beforeEach(() => findMany.mockReset());

describe("private Foundry OS recordings", () => {
  it("are read with no text, so their passages are removed", async () => {
    findMany.mockResolvedValueOnce([row({}), row({ id: "m2", source: "FOUNDRY_OS" })]);
    const out = await LOADERS.meeting("ws1", null, 100);
    expect(out.find((s) => s.sourceId === "m1")?.text).toContain("launch date");
    expect(out.find((s) => s.sourceId === "m2")?.text).toBeNull();
  });

  it("count as gone for the knowledge and fact sweeps", async () => {
    findMany.mockResolvedValue([]);
    await existingIds("meeting", "ws1", ["m1"]);
    await existingFactSourceIds("meeting", "ws1", ["m1"]);
    for (const [args] of findMany.mock.calls) {
      expect((args as { where: Record<string, unknown> }).where).toMatchObject({ source: { not: "FOUNDRY_OS" } });
    }
  });
});
