/**
 * §151: the inbox's reader gates and scopes each source like its own page, and only offers
 * actions that person's own page would. A developer assigned to one client sees that client's
 * requests only, can mark them dealt with but not create tasks, never gets Foreman, and never
 * gets someone else's commitments (nor their own while being previewed with "view as").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ intakeWhere: null as unknown, commitmentWhere: null as unknown, socialWhere: null as unknown, foreman: 0 }));
const NOW = new Date("2026-11-20T12:00:00Z");

vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: vi.fn(async () => ({ modulesRestricted: false, enabledModules: [] })) },
    clientWikiIntakeItem: {
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        calls.intakeWhere = where;
        return [
          {
            id: "r1",
            title: "Tee time wrong",
            type: "BUG",
            requestedBy: "Luke",
            createdAt: new Date("2026-11-17T12:00:00Z"),
            wiki: { client: { id: "c-wedge", name: "Wedge", slug: "wedge" } },
          },
        ];
      }),
    },
    commitment: {
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        calls.commitmentWhere = where;
        return [{ id: "cm1", title: "Send deck", quote: null, counterpart: null, source: "gmail", createdAt: new Date("2026-11-20T10:00:00Z") }];
      }),
    },
    socialPost: {
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        calls.socialWhere = where;
        return [
          { id: "s1", date: "2026-11-18", text: "A missed one.\n\nMore.", check: "Is this right?" },
          { id: "s2", date: "2026-11-20", text: "Today's.", check: "" },
        ];
      }),
    },
    supportClient: { findMany: vi.fn(async () => []) },
    document: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/tasks", () => ({ assignedClientIds: vi.fn(async () => ["c-wedge"]) }));
vi.mock("@/server/wiki-monitor-board", () => ({ loadMonitorBoard: vi.fn(async () => ({ clients: [], incidents: [], readAt: "" })) }));
vi.mock("@/server/foreman/queries", () => ({
  getForemanReport: vi.fn(async () => {
    calls.foreman += 1;
    return null;
  }),
}));
vi.mock("@/server/support", () => ({ getClientQueueSummaries: vi.fn(async () => ({})) }));
vi.mock("@/server/pulse", () => ({ getPulseProjects: vi.fn(async () => []) }));
vi.mock("@/server/needs-you-state", () => ({ readHolds: vi.fn(async () => []), pruneHolds: vi.fn(async () => undefined) }));

import { loadNeedsYou } from "@/server/needs-you";
import type { EffectiveUser } from "@/server/auth/effective-user";

function user(over: Partial<EffectiveUser>): EffectiveUser {
  return {
    id: "u1",
    workspaceId: "w1",
    email: "dev@gitwork.co.uk",
    name: "Dev",
    role: "DEVELOPER",
    permissions: ["clients", "backstage"],
    ...over,
  } as EffectiveUser;
}

beforeEach(() => {
  calls.intakeWhere = null;
  calls.commitmentWhere = null;
  calls.socialWhere = null;
  calls.foreman = 0;
});

describe("loadNeedsYou scoping", () => {
  it("limits a developer to their own clients' requests, with Mark dealt with but not Create task", async () => {
    const dto = await loadNeedsYou(user({}), NOW);
    expect(JSON.stringify(calls.intakeWhere)).toContain('"in":["c-wedge"]');
    const req = dto.items.find((i) => i.source === "requests")!;
    expect(req.actions.map((a) => a.kind)).toEqual(["mark-dealt-with"]);
    expect(calls.foreman).toBe(0);
    expect(dto.checked).not.toContain("foreman");
  });

  it("gives an admin Create task too, and reads Foreman", async () => {
    const dto = await loadNeedsYou(user({ role: "ADMIN", permissions: ["clients", "backstage", "seeAllClients"] }), NOW);
    expect(dto.items.find((i) => i.source === "requests")!.actions.map((a) => a.kind)).toEqual(["create-task", "mark-dealt-with"]);
    expect(calls.foreman).toBe(1);
  });

  it("reads only the person's own suggested commitments", async () => {
    const dto = await loadNeedsYou(user({}), NOW);
    expect(calls.commitmentWhere).toMatchObject({ userId: "u1", workspaceId: "w1", state: "suggested" });
    expect(dto.items.some((i) => i.id === "commitments:cm1")).toBe(true);
  });

  it("leaves Commitments out while viewing as someone, and for someone without Backstage", async () => {
    const previewed = await loadNeedsYou(user({}), NOW, { viewingAs: true });
    expect(previewed.checked).not.toContain("commitments");
    expect(calls.commitmentWhere).toBeNull();
    const noBackstage = await loadNeedsYou(user({ permissions: ["clients"] }), NOW);
    expect(noBackstage.checked).not.toContain("commitments");
  });

  it("offers no request actions to someone without Portal", async () => {
    const dto = await loadNeedsYou(user({ permissions: ["backstage"] }), NOW);
    expect(dto.checked).not.toContain("requests");
  });
});

describe("LinkedIn posts due (§451)", () => {
  it("reads only the person's own unposted posts, today's and the last fortnight's", async () => {
    const dto = await loadNeedsYou(user({ role: "ADMIN" }), NOW);
    expect(calls.socialWhere).toEqual({ workspaceId: "w1", userId: "u1", postedAt: null, date: { gte: "2026-11-06", lte: "2026-11-20" } });
    const due = dto.items.filter((i) => i.source === "social");
    expect(due.map((i) => i.title).sort()).toEqual(["LinkedIn post for today: Today's.", "LinkedIn post missed: A missed one."]);
    expect(due.every((i) => i.severity === "info" && i.href === "/app/social")).toBe(true);
    expect(due.find((i) => i.title.includes("missed"))!.detail).toBe("Is this right?");
  });

  it("isn't read for a guest, or while viewing as someone", async () => {
    await loadNeedsYou(user({ role: "GUEST" }), NOW);
    await loadNeedsYou(user({ role: "ADMIN" }), NOW, { viewingAs: true });
    expect(calls.socialWhere).toBeNull();
  });
});
