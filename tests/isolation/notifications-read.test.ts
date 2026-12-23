/**
 * Marking notifications read, on a real database (§459): it's raw SQL, so a mock proves nothing.
 * A read row keeps its place in the list, and one person can never mark another's.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { markAllRead, markRead } from "@/server/notifications";

const RUN = `notif459-${Date.now().toString(36)}`;
const WS = `${RUN}-ws`;
const ANNA = `${RUN}-anna`;
const BEN = `${RUN}-ben`;
const anna = { id: ANNA, workspaceId: WS } as never;
const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min));

async function clear() {
  await prisma.user.deleteMany({ where: { id: { in: [ANNA, BEN] } } }); // their notifications go with them
}

beforeEach(async () => {
  await clear();
  for (const id of [ANNA, BEN]) await prisma.user.create({ data: { id, email: `${id}@example.test` } });
  const row = (id: string, userId: string, min: number) => ({
    id: `${RUN}-${id}`, workspaceId: WS, userId, event: "tasks.assigned", title: id, groupKey: `${RUN}-${id}`, updatedAt: at(min),
  });
  await prisma.notification.createMany({ data: [row("old", ANNA, 1), row("new", ANNA, 2), row("bens", BEN, 3)] });
});

afterAll(clear);

const read = async (id: string) => prisma.notification.findUniqueOrThrow({ where: { id: `${RUN}-${id}` } });

describe("marking notifications read", () => {
  it("keeps an old one where it was, and stamps when it was read", async () => {
    expect((await markRead(anna, [`${RUN}-old`])).updated).toBe(1);
    const old = await read("old");
    expect(old.read).toBe(true);
    expect(old.updatedAt).toEqual(at(1));
    expect(Math.abs(old.readAt!.getTime() - Date.now())).toBeLessThan(60_000);
    expect((await read("new")).read).toBe(false);
  });

  it("never marks someone else's", async () => {
    expect((await markRead(anna, [`${RUN}-bens`])).updated).toBe(0);
    expect((await markAllRead(anna)).updated).toBe(2);
    expect((await read("bens")).read).toBe(false);
  });
});
