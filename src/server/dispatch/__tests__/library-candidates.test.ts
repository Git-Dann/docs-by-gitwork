/**
 * Library search ranks passages by words matched BEFORE cutting to the candidate limit (§357).
 * The cut used to come first with no order, so the best passage could be dropped and answers
 * changed between runs. Checked against real Postgres when written (600 one-word passages and one
 * with every word: the old query returned a one-word passage first, this one the right passage).
 * This test pins the query's shape, since `npm test` has no database.
 */
import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const raw = vi.hoisted(() => ({ calls: [] as Prisma.Sql[] }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    libraryFile: {
      findMany: vi.fn(async () => [{ id: "f1", title: "Handbook", fileName: "h.pdf", sourceUrl: null, clientId: null, priority: "normal" }]),
    },
    $queryRaw: vi.fn(async (sql: Prisma.Sql) => {
      raw.calls.push(sql);
      return [
        { fileId: "f1", position: 1, text: "release notes" },
        { fileId: "f1", position: 2, text: "the iOS release date moved after feedback" },
      ];
    }),
  },
}));

import { LIBRARY_CANDIDATES, searchLibrary } from "../library";

describe("searchLibrary candidates", () => {
  it("orders by words matched, then file and position, before the limit", async () => {
    const hits = await searchLibrary("ws1", "iOS release date feedback 100%", { allowAdmins: true });

    const sql = raw.calls[0];
    const text = sql.sql.replace(/\s+/g, " ");
    expect(text).toMatch(/ORDER BY .*DESC, "fileId" ASC, "position" ASC LIMIT \?/);
    expect(text.indexOf("ORDER BY")).toBeLessThan(text.indexOf("LIMIT"));
    // Words go in as parameters, matched with strpos, so "100%" is not a LIKE wildcard.
    expect(text).not.toMatch(/LIKE/i);
    expect(sql.values).toEqual(expect.arrayContaining(["ws1", "f1", "ios", "release", "100%", LIBRARY_CANDIDATES]));
    // Still scored in full afterwards: the passage with every word comes first.
    expect(hits[0].position).toBe(2);
  });

  it("asks nothing of the database when the question has no search words", async () => {
    raw.calls.length = 0;
    expect(await searchLibrary("ws1", "what is the", { allowAdmins: true })).toEqual([]);
    expect(raw.calls).toEqual([]);
  });
});
