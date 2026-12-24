// @vitest-environment node
/** The clients a developer is on, and what a placement may point at (src/server/codeclear-placements.ts). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  clients: [] as Array<{ id: string; name: string; workspaceId: string }>,
  platforms: [] as Array<{ id: string; clientId: string }>,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; workspaceId: string } }) =>
        db.clients.find((c) => c.id === where.id && c.workspaceId === where.workspaceId) ?? null),
    },
    clientPlatform: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; clientId: string } }) =>
        db.platforms.find((p) => p.id === where.id && p.clientId === where.clientId) ?? null),
    },
  },
}));

import { placementLinkProblem, planCurrentClients } from "@/server/codeclear-placements";
import { endsBeforeStart, placementCreateSchema } from "@/server/validators";

const now = new Date("2026-12-24T12:00:00Z");
const started = new Date("2026-11-01T00:00:00Z");
const later = new Date("2027-02-01T00:00:00Z");

describe("putting someone on exactly these clients", () => {
  const placements = [
    { id: "p-a", clientId: "a", startDate: started },
    { id: "p-b", clientId: "b", startDate: started },
    { id: "p-c", clientId: "c", startDate: later },
    { id: "p-name", clientId: null, startDate: started },
  ];

  it("ends the ones left out, opens the new ones, and keeps the rest", () => {
    expect(planCurrentClients(placements, ["a", "c", "d"], now)).toEqual({ end: ["p-b"], remove: [], open: ["d"] });
  });

  it("removes one that hasn't started, rather than ending it before it began", () => {
    expect(planCurrentClients(placements, ["a", "b"], now)).toEqual({ end: [], remove: ["p-c"], open: [] });
  });

  it("never touches a placement with only a typed client name, which no picker shows", () => {
    const plan = planCurrentClients(placements, [], now);
    expect([...plan.end, ...plan.remove]).toEqual(["p-a", "p-b", "p-c"]);
  });
});

describe("what a placement may point at", () => {
  beforeEach(() => {
    db.clients = [{ id: "a", name: "A", workspaceId: "w1" }, { id: "z", name: "Z", workspaceId: "w2" }];
    db.platforms = [{ id: "ios", clientId: "a" }, { id: "web", clientId: "z" }];
  });
  const problem = (clientId: string | null, clientPlatformId: string | null) =>
    placementLinkProblem({ workspaceId: "w1", clientId, clientPlatformId });

  it("allows this business's client and that client's platform", async () => {
    expect(await problem("a", "ios")).toBeNull();
    expect(await problem(null, null)).toBeNull();
  });
  it("refuses another business's client, and a platform that isn't this client's", async () => {
    expect(await problem("z", null)).toMatch(/Client not found/);
    expect(await problem("a", "web")).toMatch(/platform/);
    expect(await problem(null, "ios")).toMatch(/platform/);
  });
});

describe("placement dates", () => {
  it("compares days, so a one-day placement is fine", () => {
    expect(endsBeforeStart(new Date("2026-12-24T09:30:00Z"), new Date("2026-12-24T00:00:00Z"))).toBe(false);
    expect(endsBeforeStart(new Date("2026-12-24T00:00:00Z"), new Date("2026-12-23T00:00:00Z"))).toBe(true);
    expect(endsBeforeStart(new Date("2026-12-24T00:00:00Z"), null)).toBe(false);
  });
  it("refuses an end before the start", () => {
    const r = placementCreateSchema.safeParse({ clientName: "A", projectName: "P", startDate: "2026-12-24", endDate: "2026-12-01" });
    expect(r.success).toBe(false);
  });
});
