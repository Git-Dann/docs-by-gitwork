/**
 * Pages (src/server/wiki-text-pages.ts, §180): every query is scoped to the wiki, a team-only page
 * is a 404 to the client, only the team decides who sees a page, a stale save is refused rather
 * than overwriting someone else's words, and a deleted page can be put back.
 *
 * Prisma is an in-memory fake that honours the `where` it is given, so the scoping is checked
 * against the real queries.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ pages: [] as Row[], hits: [] as Row[], n: 0 }));

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (v instanceof Date) return row[k] instanceof Date && (row[k] as Date).getTime() === v.getTime();
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const cond = v as Row;
      if ("gte" in cond) return (row[k] as Date) >= (cond.gte as Date);
      if ("not" in cond) return (row[k] ?? null) !== cond.not;
      return true;
    }
    return (row[k] ?? null) === v;
  });
}

vi.mock("@/lib/prisma", () => {
  const tick = () => new Date(Date.UTC(2026, 11, 1, 9, 0, db.n++));
  return {
    prisma: {
      wikiTextPage: {
        findMany: vi.fn(async ({ where }: { where: Row }) => db.pages.filter((p) => matches(p, where)).map((p) => ({ ...p }))),
        findFirst: vi.fn(async ({ where }: { where: Row }) => {
          const p = db.pages.find((x) => matches(x, where));
          return p ? { ...p } : null;
        }),
        findFirstOrThrow: vi.fn(async ({ where }: { where: Row }) => ({ ...db.pages.find((x) => matches(x, where))! })),
        count: vi.fn(async ({ where }: { where: Row }) => db.pages.filter((p) => matches(p, where)).length),
        create: vi.fn(async ({ data }: { data: Row }) => {
          const at = tick();
          const row = { id: `p${db.pages.length + 1}`, archivedAt: null, createdAt: at, updatedAt: at, ...data };
          db.pages.push(row);
          return { ...row };
        }),
        updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
          const hit = db.pages.filter((p) => matches(p, where));
          for (const p of hit) Object.assign(p, data, { updatedAt: tick() });
          return { count: hit.length };
        }),
      },
      rateLimitHit: {
        count: vi.fn(async ({ where }: { where: Row }) => db.hits.filter((h) => matches(h, where)).length),
        create: vi.fn(async ({ data }: { data: Row }) => {
          db.hits.push({ createdAt: new Date(), ...data });
          return data;
        }),
      },
      clientWiki: {
        findUnique: vi.fn(async () => ({ client: { id: "client-a", slug: "big-wedge", workspaceId: "ws" } })),
      },
    },
  };
});
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));

import {
  TEXT_PAGE_LIMITS,
  createTextPage,
  deleteTextPage,
  listDeletedTextPages,
  listTextPages,
  restoreTextPage,
  updateTextPage,
  type TextPageWriter,
} from "../wiki-text-pages";
import { textPageCreateSchema, textPagePatchSchema } from "../validators";
import { dispatchNotification } from "@/server/notifications";

const team: TextPageWriter = { kind: "team", userId: "u1", name: "Dan" };
const luke: TextPageWriter = { kind: "client", wikiUserId: "wu1", name: "Luke M." };

beforeEach(() => {
  db.pages.length = 0;
  db.hits.length = 0;
  db.n = 0;
  vi.mocked(dispatchNotification).mockClear();
});

describe("who sees what", () => {
  it("the client never lists, opens or saves a team-only page", async () => {
    await createTextPage("wiki-a", team, { title: "FAQs", content: "## Q" });
    const secret = await createTextPage("wiki-a", team, { title: "Internal notes", teamOnly: true });
    expect((await listTextPages("wiki-a", "client")).map((p) => p.title)).toEqual(["FAQs"]);
    expect((await listTextPages("wiki-a", "team")).map((p) => p.title)).toEqual(["FAQs", "Internal notes"]);
    await expect(updateTextPage("wiki-a", secret.id, luke, { content: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(deleteTextPage("wiki-a", secret.id, luke)).rejects.toMatchObject({ status: 404 });
  });

  it("another wiki's page is a 404, to the team as much as the client", async () => {
    const other = await createTextPage("wiki-b", team, { title: "Theirs" });
    await expect(updateTextPage("wiki-a", other.id, team, { content: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(updateTextPage("wiki-a", other.id, luke, { content: "x" })).rejects.toMatchObject({ status: 404 });
  });

  it("only the team may make a page team-only; a client's create ignores it and a client's save is refused", async () => {
    const mine = await createTextPage("wiki-a", luke, { title: "Mine", teamOnly: true });
    expect(mine.teamOnly).toBe(false);
    await expect(updateTextPage("wiki-a", mine.id, luke, { teamOnly: true })).rejects.toMatchObject({ status: 403 });
    // And the client's route schemas don't accept it at all.
    expect(() => textPageCreateSchema.parse({ title: "x", teamOnly: true })).toThrow();
    expect(() => textPagePatchSchema.parse({ teamOnly: true })).toThrow();
  });
});

describe("two people on one page", () => {
  it("a save made from an older version is refused, not written over the newer one", async () => {
    const page = await createTextPage("wiki-a", team, { title: "FAQs", content: "one" });
    const dan = await updateTextPage("wiki-a", page.id, team, { content: "Dan's", baseUpdatedAt: page.updatedAt });
    expect(dan.content).toBe("Dan's");
    await expect(
      updateTextPage("wiki-a", page.id, luke, { content: "Luke's", baseUpdatedAt: page.updatedAt }),
    ).rejects.toMatchObject({ status: 409 });
    expect(db.pages[0].content).toBe("Dan's");
    // From the current version, it lands.
    const ok = await updateTextPage("wiki-a", page.id, luke, { content: "Luke's", baseUpdatedAt: dan.updatedAt });
    expect(ok).toMatchObject({ content: "Luke's", updatedByName: "Luke M." });
  });
});

describe("delete and restore", () => {
  it("a client's delete is soft, tells the team, and the team can put it back", async () => {
    const page = await createTextPage("wiki-a", team, { title: "Sources of truth", content: "x" });
    await deleteTextPage("wiki-a", page.id, luke);
    expect(await listTextPages("wiki-a", "client")).toEqual([]);
    expect(vi.mocked(dispatchNotification)).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Luke M. deleted the page “Sources of truth”", target: { kind: "clientTeam" } }),
    );
    expect((await listDeletedTextPages("wiki-a")).map((d) => [d.title, d.deletedByName])).toEqual([["Sources of truth", "Luke M."]]);
    const back = await restoreTextPage("wiki-a", page.id);
    expect(back).toMatchObject({ title: "Sources of truth", content: "x" });
    await expect(restoreTextPage("wiki-a", page.id)).rejects.toMatchObject({ status: 404 });
  });

  it("the team's own writes don't notify the team", async () => {
    const page = await createTextPage("wiki-a", team, { title: "A" });
    await deleteTextPage("wiki-a", page.id, team);
    expect(vi.mocked(dispatchNotification)).not.toHaveBeenCalled();
  });
});

describe("limits", () => {
  it("a client's writes are capped per wiki per hour; the team's are not counted", async () => {
    for (let i = 0; i < TEXT_PAGE_LIMITS.clientWritesPerHour; i++) db.hits.push({ bucket: "wiki-text-pages:wiki-a", createdAt: new Date() });
    await expect(createTextPage("wiki-a", luke, { title: "One more" })).rejects.toMatchObject({ status: 429 });
    await expect(createTextPage("wiki-a", team, { title: "Team page" })).resolves.toMatchObject({ title: "Team page" });
    // Another wiki's bucket is its own.
    await expect(createTextPage("wiki-b", luke, { title: "Fine" })).resolves.toMatchObject({ title: "Fine" });
  });
});
