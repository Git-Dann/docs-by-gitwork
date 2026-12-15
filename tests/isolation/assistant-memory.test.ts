/**
 * One assistant memory (§375), on a real database: the Foundry OS phone's notes move into the
 * person's Dispatch memories once, in one transaction, and never reach another person, nor the
 * same person in another business.
 *
 * Memory rows carry plain user and workspace ids (no foreign keys), so this needs no fixtures:
 * every row it writes is under ids of its own, removed afterwards.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { carryOverOsMemories, deleteMemory, listMemories } from "@/server/dispatch/assistant/memory";

const RUN = `mem375-${Date.now().toString(36)}`;
const WS_A = `${RUN}-ws-a`;
const WS_B = `${RUN}-ws-b`;
const ANNA = `${RUN}-anna`;
const BEN = `${RUN}-ben`;
const annaInA = { id: ANNA, workspaceId: WS_A };
const annaInB = { id: ANNA, workspaceId: WS_B };
const benInA = { id: BEN, workspaceId: WS_A };

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min));
const ours = { workspaceId: { in: [WS_A, WS_B] } };

async function clear() {
  await prisma.osMemory.deleteMany({ where: ours });
  await prisma.dispatchMemory.deleteMany({ where: ours });
}

beforeEach(async () => {
  await clear();
  await prisma.osMemory.createMany({
    data: [
      { workspaceId: WS_A, userId: ANNA, text: "Works on the iOS app", createdAt: at(1) },
      { workspaceId: WS_A, userId: ANNA, text: "prefers BULLET points", createdAt: at(2) },
      { workspaceId: WS_A, userId: ANNA, text: "The staging password: hunter2hunter2", createdAt: at(3) },
      // The same person in another business, and another person in this one.
      { workspaceId: WS_B, userId: ANNA, text: "Anna's note in business B", createdAt: at(4) },
      { workspaceId: WS_A, userId: BEN, text: "Ben's note", createdAt: at(5) },
    ],
  });
  // Already kept on the web: the phone's copy of it isn't added twice.
  await prisma.dispatchMemory.create({ data: { workspaceId: WS_A, userId: ANNA, text: "Prefers bullet points", createdAt: at(0) } });
});

afterAll(clear);

describe("the phone's memories move into Dispatch's (§375)", () => {
  it("moves one person's notes in one business, de-duplicated and cleaned, and nobody else's", async () => {
    const list = await listMemories(annaInA);
    expect(list.map((m) => m.text)).toEqual([
      "Prefers bullet points",
      "Works on the iOS app",
      "The staging password: [hidden]",
    ]);
    // The phone's rows are gone for her in A, and only there.
    expect(await prisma.osMemory.count({ where: { workspaceId: WS_A, userId: ANNA } })).toBe(0);
    expect(await prisma.osMemory.count({ where: { workspaceId: WS_B, userId: ANNA } })).toBe(1);
    expect(await prisma.osMemory.count({ where: { workspaceId: WS_A, userId: BEN } })).toBe(1);
    // Nothing of hers reached anyone else.
    expect(await prisma.dispatchMemory.count({ where: { workspaceId: WS_B } })).toBe(0);
    expect(await prisma.dispatchMemory.count({ where: { userId: BEN } })).toBe(0);
  });

  it("keeps each note's own date, so the list reads in the order things were said", async () => {
    await carryOverOsMemories(annaInA);
    const rows = await prisma.dispatchMemory.findMany({ where: { workspaceId: WS_A, userId: ANNA }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.createdAt.toISOString())).toEqual([at(0), at(1), at(3)].map((d) => d.toISOString()));
  });

  it("runs once: a second read, or two first reads at once, copies nothing more", async () => {
    const [x, y] = await Promise.all([carryOverOsMemories(annaInA), carryOverOsMemories(annaInA)]);
    expect(x + y).toBe(2);
    expect(await carryOverOsMemories(annaInA)).toBe(0);
    expect(await prisma.dispatchMemory.count({ where: { workspaceId: WS_A, userId: ANNA } })).toBe(3);
  });

  it("each person and business sees only their own list", async () => {
    const [mine, inB, bens] = await Promise.all([listMemories(annaInA), listMemories(annaInB), listMemories(benInA)]);
    expect(inB.map((m) => m.text)).toEqual(["Anna's note in business B"]);
    expect(bens.map((m) => m.text)).toEqual(["Ben's note"]);
    expect(mine.some((m) => /business B|Ben/.test(m.text))).toBe(false);
    // Ben can't delete Anna's note by its id, and nor can Anna from her other business.
    expect(await deleteMemory(benInA, mine[0].id)).toBe(false);
    expect(await deleteMemory(annaInB, mine[0].id)).toBe(false);
    expect(await prisma.dispatchMemory.count({ where: { id: mine[0].id } })).toBe(1);
  });
});
