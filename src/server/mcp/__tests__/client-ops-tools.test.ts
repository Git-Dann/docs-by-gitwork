/**
 * The MCP tools for putting clients right (Dec 2026, §220): reaching a client that isn't ACTIVE,
 * filing a meeting under another client, a client's team, and ending a placement. Run through
 * the real handler against a mocked store.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  listStatus: [] as unknown[],
  statusSet: [] as string[],
  reassigned: [] as [string, string | null][],
  upserts: [] as unknown[],
  ended: [] as string[][],
  productTeam: [] as string[][],
  meetingClient: "client-other" as string | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    meeting: { findFirst: vi.fn(async () => ({ id: "m1", title: "Kernel x Gitwork Check In", clientId: store.meetingClient })) },
    workspaceMember: {
      findMany: vi.fn(async () => [
        { user: { id: "u-h", name: "Hassaan Bin Sajjad", email: "hassaan.binsajjad@gitwork.co.uk" } },
        { user: { id: "u-a1", name: "Ali Sher", email: "ali.sher@gitwork.co.uk" } },
        { user: { id: "u-a2", name: "Ali Asghar", email: "ali.asghar@gitwork.co.uk" } },
      ]),
    },
    clientAssignment: {
      upsert: vi.fn(async (args: unknown) => {
        store.upserts.push(args);
        return {};
      }),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    workspaceClient: { findFirst: vi.fn(async () => ({ productTeamUserIds: ["u-x"] })) },
    placement: {
      findMany: vi.fn(async () => [
        { id: "p1", candidate: { id: "c-ab", name: "Abdullah Irshad", email: "abdullah.irshad@gitwork.co.uk" } },
        { id: "p2", candidate: { id: "c-sa", name: "Sardar Jamal", email: null } },
      ]),
      updateMany: vi.fn(async (args: { where: { id: { in: string[] } } }) => {
        store.ended.push(args.where.id.in);
        return { count: args.where.id.in.length };
      }),
    },
  },
}));

vi.mock("@/server/clients", async (orig) => ({
  ...(await orig<typeof import("@/server/clients")>()),
  listDerivedClients: vi.fn(async (_ws: string, filters: { status?: unknown }) => {
    store.listStatus.push(filters?.status);
    const all = [
      { id: "client-kernel", slug: "kernel", name: "Kernel", status: "ACTIVE", devCount: 2 },
      { id: "client-other", slug: "gitwork", name: "Gitwork", status: "ACTIVE", devCount: 0 },
      { id: "client-coach", slug: "coachman", name: "Coachman", status: "ARCHIVED", devCount: 0 },
      { id: "client-wedge", slug: "wedge", name: "Wedge", status: "ACTIVE", devCount: 4 },
      { id: "client-wedge-old", slug: "wedge-legacy", name: "Wedge (legacy)", status: "ARCHIVED", devCount: 0 },
    ];
    return { clients: filters?.status === "ALL" ? all : all.filter((c) => c.status === (filters?.status ?? "ACTIVE")) };
  }),
  setClientStatus: vi.fn(async (_ws: string, slug: string, status: string) => {
    store.statusSet.push(`${slug}:${status}`);
    return { id: "client-coach", slug, name: "Coachman", status };
  }),
  setClientProductTeam: vi.fn(async (_ws: string, _slug: string, ids: string[]) => {
    store.productTeam.push(ids);
    return ids;
  }),
}));

vi.mock("@/server/tasks", async (orig) => ({
  ...(await orig<typeof import("@/server/tasks")>()),
  assignedClientIds: vi.fn(async () => ["client-kernel"]),
}));

vi.mock("@/server/client-assignments", async (orig) => ({
  ...(await orig<typeof import("@/server/client-assignments")>()),
  // As the real one: a see-all user reaches any client, anyone else only their own.
  assertClientAccess: vi.fn(async (u: { role: string }, clientId: string) => {
    if (u.role !== "SUPER_ADMIN" && clientId !== "client-kernel") throw new Error("Forbidden");
  }),
}));

vi.mock("@/server/meetings", async (orig) => ({
  ...(await orig<typeof import("@/server/meetings")>()),
  reassignMeetingClient: vi.fn(async (_ws: string, id: string, clientId: string | null) => {
    store.reassigned.push([id, clientId]);
    return { id };
  }),
}));

vi.mock("@/server/client-team", () => ({ clientTeam: vi.fn(async () => [{ name: "Hassaan Bin Sajjad", email: null }]) }));

import { _testing } from "../handler";
import type { EffectiveUser } from "@/server/auth/effective-user";

const developer = { id: "u2", role: "DEVELOPER", workspaceId: "w1", permissions: ["clients"] } as unknown as EffectiveUser;
const superAdmin = { id: "u0", role: "SUPER_ADMIN", workspaceId: "w1", permissions: [] } as unknown as EffectiveUser;

async function call(name: string, args: Record<string, unknown>, user: EffectiveUser) {
  const tool = _testing.TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(user, args);
}

beforeEach(() => {
  store.listStatus = [];
  store.statusSet = [];
  store.reassigned = [];
  store.upserts = [];
  store.ended = [];
  store.productTeam = [];
  store.meetingClient = "client-other";
});

describe("a client that isn't ACTIVE", () => {
  it("⚠️ can be reached, so an archived client can be brought back (Coachman)", async () => {
    await call("set_client_status", { client: "coachman", status: "ACTIVE" }, superAdmin);
    expect(store.statusSet).toEqual(["coachman:ACTIVE"]);
    expect(store.listStatus).toContain("ALL");
  });

  it("a partial name that's one current client and an old one means the current one", async () => {
    await call("move_meeting", { meeting: "m1", client: "wedg" }, superAdmin);
    expect(store.reassigned).toEqual([["m1", "client-wedge"]]);
  });

  it("list_clients still lists current clients unless asked for more", async () => {
    await call("list_clients", {}, superAdmin);
    await call("list_clients", { status: "ALL" }, superAdmin);
    expect(store.listStatus).toEqual(["ACTIVE", "ALL"]);
  });
});

describe("move_meeting", () => {
  it("files the meeting under the client named", async () => {
    const res = await call("move_meeting", { meeting: "m1", client: "kernel" }, superAdmin);
    expect(store.reassigned).toEqual([["m1", "client-kernel"]]);
    expect(res.content[0].text).toContain("now filed under Kernel");
  });

  it("refuses a meeting on a client the caller can't see, and moves nothing", async () => {
    await expect(call("move_meeting", { meeting: "m1", client: "kernel" }, developer)).rejects.toThrow();
    expect(store.reassigned).toEqual([]);
  });

  it("'none' leaves it unfiled", async () => {
    store.meetingClient = "client-kernel";
    await call("move_meeting", { meeting: "m1", client: "none" }, developer);
    expect(store.reassigned).toEqual([["m1", null]]);
  });
});

describe("a client's team", () => {
  it("needs Manage clients", async () => {
    await expect(call("add_to_client_team", { client: "kernel", member: "Hassaan" }, developer)).rejects.toThrow();
    expect(store.upserts).toEqual([]);
  });

  it("adds the member's access, and the wiki header only when asked", async () => {
    await call("add_to_client_team", { client: "wedge", member: "hassaan" }, superAdmin);
    expect(store.upserts).toEqual([
      expect.objectContaining({ where: { clientId_userId: { clientId: "client-wedge", userId: "u-h" } } }),
    ]);
    expect(store.productTeam).toEqual([]);
    await call("add_to_client_team", { client: "kernel", member: "hassaan.binsajjad@gitwork.co.uk", productTeam: true }, superAdmin);
    expect(store.productTeam).toEqual([["u-x", "u-h"]]);
  });

  it("never guesses between two people", async () => {
    await expect(call("add_to_client_team", { client: "kernel", member: "Ali" }, superAdmin)).rejects.toThrow(/matches 2 people/);
    expect(store.upserts).toEqual([]);
  });
});

describe("end_placement", () => {
  it("needs Manage Code", async () => {
    await expect(call("end_placement", { client: "kernel", developer: "Abdullah" }, developer)).rejects.toThrow();
    expect(store.ended).toEqual([]);
  });

  it("ends only the developer named", async () => {
    const res = await call("end_placement", { client: "kernel", developer: "abdullah" }, superAdmin);
    expect(store.ended).toEqual([["p1"]]);
    expect(res.content[0].text).toContain("Abdullah Irshad's placement on Kernel has ended");
  });

  it("names who is on it when the developer isn't", async () => {
    const res = await call("end_placement", { client: "kernel", developer: "Nasir" }, superAdmin);
    expect(store.ended).toEqual([]);
    expect(res.content[0].text).toContain("On it now: Abdullah Irshad, Sardar Jamal");
  });
});
