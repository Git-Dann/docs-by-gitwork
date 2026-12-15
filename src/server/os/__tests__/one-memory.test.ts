/**
 * One memory (§375): the Foundry OS phone reads and writes the person's Dispatch memories, through
 * routes that keep their contract, and the phone's own old notes are moved in once. The database
 * half (nobody else's notes, one move only) is tests/isolation/assistant-memory.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: [] as Array<{ id: string; text: string; createdAt: Date }>,
  deleted: 1,
  phoneRows: 0,
}));
const prisma = vi.hoisted(() => ({
  osMemory: { count: vi.fn(async () => db.phoneRows) },
  dispatchMemory: {
    findMany: vi.fn(async () => db.rows),
    create: vi.fn(async ({ data }: { data: { text: string } }) => ({ id: "new", text: data.text, createdAt: new Date("2026-12-15T10:00:00Z") })),
    deleteMany: vi.fn(async () => ({ count: db.deleted })),
  },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/server/mcp/handler", () => ({ mcpToolByName: () => undefined }));

import { MAX_MEMORIES, cleanMemory, memoriesToCarry } from "@/server/dispatch/assistant/memory";
import { addMemory, deleteMemory, listMemories, systemFor } from "@/server/os/assistant";
import { OsIngestError } from "@/server/os/ingest";
import type { OsActor } from "@/server/os/auth";

const actor = { userId: "u1", workspaceId: "w1", user: { id: "u1", name: "Dan", email: "dan@x.test" } } as unknown as OsActor;
const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min));
const statusOf = async (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof OsIngestError ? e.status : -1));

beforeEach(() => {
  vi.clearAllMocks();
  db.rows = [
    { id: "a", text: "Works on iOS", createdAt: at(1) },
    { id: "b", text: "Prefers bullet points", createdAt: at(2) },
  ];
  db.deleted = 1;
  db.phoneRows = 0;
});

describe("what moves in from the phone", () => {
  it("is cleaned like any new note, oldest first, without duplicates or what's already kept", () => {
    const carried = memoriesToCarry(
      [
        { text: "  Prefers BULLET\n points ", createdAt: at(3) },
        { text: "api_key=sk-live-abcdef123456", createdAt: at(2) },
        { text: "Lives in Leeds", createdAt: at(5) },
        { text: "lives in leeds", createdAt: at(6) },
        { text: "   ", createdAt: at(1) },
      ],
      ["Prefers bullet points"],
    );
    expect(carried).toEqual([
      { text: "api_key=[hidden]", createdAt: at(2) },
      { text: "Lives in Leeds", createdAt: at(5) },
    ]);
  });

  it("every new note, from anywhere, loses its credentials", () => {
    expect(cleanMemory("my token: ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_");
  });
});

describe("the phone's memory routes read and write Dispatch's memories", () => {
  it("list the person's own, newest first, after moving any phone notes in", async () => {
    db.phoneRows = 0;
    const list = await listMemories(actor);
    expect(list.map((m) => m.id)).toEqual(["b", "a"]);
    expect(prisma.osMemory.count).toHaveBeenCalledWith({ where: { userId: "u1", workspaceId: "w1" } });
    expect(prisma.dispatchMemory.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: "w1", userId: "u1" } }));
  });

  it("add one and return it; the same note again returns the one kept; a full list is a 409", async () => {
    expect(await addMemory(actor, "Lives in Leeds")).toEqual({ id: "new", text: "Lives in Leeds", createdAt: "2026-12-15T10:00:00.000Z" });
    expect(prisma.dispatchMemory.create).toHaveBeenCalledWith(expect.objectContaining({ data: { workspaceId: "w1", userId: "u1", text: "Lives in Leeds" } }));
    expect((await addMemory(actor, "works on IOS")).id).toBe("a");
    db.rows = Array.from({ length: MAX_MEMORIES }, (_, i) => ({ id: `m${i}`, text: `Note ${i}`, createdAt: at(i) }));
    expect(await statusOf(addMemory(actor, "One more"))).toBe(409);
    expect(await statusOf(addMemory(actor, "   "))).toBe(400);
  });

  it("delete only the person's own, in this business; anything else is a 404", async () => {
    expect(await deleteMemory(actor, "a")).toEqual({ deleted: true });
    expect(prisma.dispatchMemory.deleteMany).toHaveBeenCalledWith({ where: { id: "a", userId: "u1", workspaceId: "w1" } });
    db.deleted = 0;
    expect(await statusOf(deleteMemory(actor, "someone-elses"))).toBe(404);
  });

  it("the assistant's system prompt still carries what they asked it to remember", async () => {
    const system = await systemFor(actor);
    const about = system.map((b) => b.text).join("\n");
    expect(about).toContain("What they asked you to remember:\n- Works on iOS\n- Prefers bullet points");
    expect(system[0].text).toMatch(/same memory Dispatch has/);
  });

  it("a failed move never blocks the read", async () => {
    db.phoneRows = 2;
    prisma.$transaction.mockRejectedValueOnce(new Error("database went away"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await listMemories(actor)).length).toBe(2);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});
