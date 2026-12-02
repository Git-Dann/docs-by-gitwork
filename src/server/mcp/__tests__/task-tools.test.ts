/**
 * The task MCP tools (§186), run through the real handler with the task, category and release
 * modules mocked, so what's pinned is the MCP layer: names resolve to the right ids (never a
 * guess), '' clears, a board column decides a task's status, and a change that spans clients
 * is refused before anything is written.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  calls: [] as Array<[string, ...unknown[]]>,
  taskClient: { t1: "client-1", t2: "client-1", t3: "client-2" } as Record<string, string>,
  blocks: [
    { id: "b1", clientId: "client-1", name: "Build", description: null, startDate: "2026-11-01T00:00:00.000Z", endDate: "2026-11-28T00:00:00.000Z", orderKey: 1, color: null, taskCount: 33, doneCount: 30, progress: 91 },
    { id: "b2", clientId: "client-1", name: "ChatEngine", description: null, startDate: null, endDate: null, orderKey: 2, color: null, taskCount: 6, doneCount: 6, progress: 100 },
  ],
  columns: [{ id: "col_qa000001", name: "QA", stage: "IN_REVIEW" }] as unknown[],
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        store.taskClient[where.id] ? { clientId: store.taskClient[where.id] } : null,
      ),
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => store.taskClient[id]).map((id) => ({ clientId: store.taskClient[id] })),
      ),
      aggregate: vi.fn(async () => ({ _min: { orderKey: 3 }, _max: { orderKey: 9 } })),
    },
    workspaceClient: { findFirst: vi.fn(async () => ({ taskBoardColumns: store.columns })) },
  },
}));

vi.mock("@/server/clients", async (orig) => ({
  ...(await orig<typeof import("@/server/clients")>()),
  listDerivedClients: vi.fn(async () => ({
    clients: [
      { id: "client-1", slug: "campfire", name: "Campfire", status: "ACTIVE", devCount: 0 },
      { id: "client-2", slug: "northwind", name: "Northwind", status: "ACTIVE", devCount: 0 },
    ],
  })),
}));

vi.mock("@/server/feature-blocks", () => ({
  listFeatureBlocks: vi.fn(async (_u: unknown, clientId: string) => store.blocks.filter((b) => b.clientId === clientId)),
  createFeatureBlock: vi.fn(async (_u: unknown, input: { name: string }) => {
    store.calls.push(["createFeatureBlock", input]);
    return { id: "b9", ...input, taskCount: 0 };
  }),
  updateFeatureBlock: vi.fn(async (_u: unknown, id: string, input: Record<string, unknown>) => {
    store.calls.push(["updateFeatureBlock", id, input]);
    return { ...store.blocks.find((b) => b.id === id)!, ...input };
  }),
  deleteFeatureBlock: vi.fn(async (_u: unknown, id: string) => {
    store.calls.push(["deleteFeatureBlock", id]);
  }),
}));

vi.mock("@/server/releases", () => ({
  listReleases: vi.fn(async () => [
    { id: "r1", version: "v2.0.0", name: null, startDate: "2026-12-01T00:00:00.000Z", endDate: "2026-12-12T00:00:00.000Z" },
  ]),
  createRelease: vi.fn(),
  updateRelease: vi.fn(async (_u: unknown, id: string, input: Record<string, unknown>) => {
    store.calls.push(["updateRelease", id, input]);
    return { id, version: "v2.0.0", name: null };
  }),
  deleteRelease: vi.fn(async (_u: unknown, id: string) => {
    store.calls.push(["deleteRelease", id]);
  }),
}));

vi.mock("@/server/tasks", async (orig) => ({
  ...(await orig<typeof import("@/server/tasks")>()),
  getTask: vi.fn(async (_u: unknown, id: string) => ({ id, title: "Onboarding copy", status: "TODO", client: { name: "Campfire" } })),
  createTask: vi.fn(async (_u: unknown, input: Record<string, unknown>) => {
    store.calls.push(["createTask", input]);
    return { id: "t9", title: input.title, status: "BACKLOG" };
  }),
  updateTask: vi.fn(async (_u: unknown, id: string, input: Record<string, unknown>) => {
    store.calls.push(["updateTask", id, input]);
    return { id, title: "Onboarding copy", status: "TODO" };
  }),
  deleteTask: vi.fn(async (_u: unknown, id: string) => {
    store.calls.push(["deleteTask", id]);
  }),
  moveTask: vi.fn(async (_u: unknown, id: string, input: Record<string, unknown>) => {
    store.calls.push(["moveTask", id, input]);
    return { id, title: "Onboarding copy", status: input.status };
  }),
  batchUpdateTasks: vi.fn(async (_u: unknown, ids: string[], patch: Record<string, unknown>) => {
    store.calls.push(["batchUpdateTasks", ids, patch]);
    return { updated: ids.length };
  }),
}));

import { _testing } from "../handler";
import type { EffectiveUser } from "@/server/auth/effective-user";

const admin = { id: "u1", role: "SUPER_ADMIN", workspaceId: "w1", permissions: [] } as unknown as EffectiveUser;

async function call(name: string, args: Record<string, unknown>) {
  const tool = _testing.TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(admin, args);
}
const last = (fn: string) => [...store.calls].reverse().find((c) => c[0] === fn);

beforeEach(() => {
  store.calls = [];
});

describe("categories by name", () => {
  it("update_task puts a task in a category by its name, ignoring case, and '' takes it out", async () => {
    await call("update_task", { taskId: "t1", category: "chatengine" });
    expect(last("updateTask")?.[2]).toMatchObject({ featureBlockId: "b2" });
    await call("update_task", { taskId: "t1", category: "" });
    expect(last("updateTask")?.[2]).toMatchObject({ featureBlockId: null });
  });

  it("an unknown category is an error naming the ones there are, and nothing is written", async () => {
    await expect(call("update_task", { taskId: "t1", category: "Launch" })).rejects.toThrow(/Build, ChatEngine/);
    expect(last("updateTask")).toBeUndefined();
  });

  it("create_task makes a subtask in a category", async () => {
    await call("create_task", { client: "campfire", title: "Write the copy", category: "Build", parentTaskId: "t1" });
    expect(last("createTask")?.[1]).toMatchObject({ clientId: "client-1", featureBlockId: "b1", parentId: "t1" });
  });

  it("update_task clears the due date and the block with ''", async () => {
    await call("update_task", { taskId: "t1", dueDate: "", blockedReason: "", label: "" });
    expect(last("updateTask")?.[2]).toMatchObject({ dueDate: null, blockedReason: null, label: null });
  });
});

describe("move_task", () => {
  it("a board column decides the status, and top goes above the first card", async () => {
    await call("move_task", { taskId: "t1", column: "qa" });
    expect(last("moveTask")?.[2]).toEqual({ status: "IN_REVIEW", orderKey: 2, boardColumnId: "col_qa000001" });
  });

  it("bottom goes below the last card", async () => {
    await call("move_task", { taskId: "t1", status: "DONE", position: "bottom" });
    expect(last("moveTask")?.[2]).toEqual({ status: "DONE", orderKey: 10, boardColumnId: null });
  });

  it("a column and a status that disagree are refused", async () => {
    await expect(call("move_task", { taskId: "t1", column: "QA", status: "DONE" })).rejects.toThrow(/IN_REVIEW column/);
    expect(last("moveTask")).toBeUndefined();
  });

  it("an unknown column lists the board's columns", async () => {
    await expect(call("move_task", { taskId: "t1", column: "Staging" })).rejects.toThrow(/QA \(IN_REVIEW\)/);
  });
});

describe("bulk_update_tasks", () => {
  it("resolves the category once and clears the due date with ''", async () => {
    await call("bulk_update_tasks", { taskIds: ["t1", "t2"], category: "Build", dueDate: "", status: "DONE" });
    expect(last("batchUpdateTasks")?.slice(1)).toEqual([["t1", "t2"], { status: "DONE", featureBlockId: "b1", dueDate: null }]);
  });

  it("a category for tasks on two clients is refused before anything is written", async () => {
    await expect(call("bulk_update_tasks", { taskIds: ["t1", "t3"], category: "Build" })).rejects.toThrow(/same one/);
    expect(last("batchUpdateTasks")).toBeUndefined();
  });

  it("needs at least one change", async () => {
    await expect(call("bulk_update_tasks", { taskIds: ["t1"] })).rejects.toThrow(/at least one change/);
  });
});

describe("category tools", () => {
  it("update_task_category renames and clears a date with ''", async () => {
    await call("update_task_category", { client: "campfire", category: "Build", name: "Build: phase 1", endDate: "" });
    expect(last("updateFeatureBlock")?.slice(1)).toEqual([
      "b1",
      { name: "Build: phase 1", description: undefined, startDate: undefined, endDate: null, color: undefined },
    ]);
  });

  it("an end date before the category's start is refused", async () => {
    await expect(call("update_task_category", { client: "campfire", category: "Build", endDate: "2026-10-01" })).rejects.toThrow(
      /on or after the start/,
    );
    expect(last("updateFeatureBlock")).toBeUndefined();
  });

  it("delete_task_category says its tasks are kept", async () => {
    const res = await call("delete_task_category", { client: "campfire", category: "Build" });
    expect(last("deleteFeatureBlock")?.[1]).toBe("b1");
    expect(JSON.stringify(res)).toMatch(/33 tasks are kept/);
  });

  it("a category on another client isn't reachable by name", async () => {
    await expect(call("delete_task_category", { client: "northwind", category: "Build" })).rejects.toThrow(/none yet/);
  });
});

describe("tasks and releases", () => {
  it("delete_task deletes the task it names", async () => {
    await call("delete_task", { taskId: "t1" });
    expect(last("deleteTask")?.[1]).toBe("t1");
  });

  it("update_release hides it from the Timeline by version", async () => {
    await call("update_release", { client: "campfire", release: "v2.0.0", hidden: true, startDate: "" });
    expect(last("updateRelease")?.slice(1)).toEqual(["r1", expect.objectContaining({ timelineHidden: true, startDate: null })]);
  });

  it("delete_release deletes by version", async () => {
    await call("delete_release", { client: "campfire", release: "2.0.0" });
    expect(last("deleteRelease")?.[1]).toBe("r1");
  });
});
