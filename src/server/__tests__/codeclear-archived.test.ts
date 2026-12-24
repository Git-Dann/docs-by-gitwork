import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ where: null as unknown, users: [] as { email: string }[] }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        db.where = args.where;
        return db.users;
      }),
    },
  },
}));

import {
  activeDeveloperWhere,
  archivedDeveloperWhere,
  archivedTeamEmails,
  DEVELOPER_RECORD,
} from "../codeclear-archived";
import { buildCandidateWhere } from "../codeclear-candidate-where";

beforeEach(() => {
  db.where = null;
  db.users = [];
});

describe("which developers belong to people who have left", () => {
  it("counts an archived membership AND a User with no membership at all", async () => {
    // Without the second case a developer would silently reappear on the active
    // roster the day their 30-day window ran out and the membership was purged.
    await archivedTeamEmails("w1");
    expect(db.where).toEqual({
      OR: [
        { memberships: { some: { workspaceId: "w1", archivedAt: { not: null } } } },
        { memberships: { none: { workspaceId: "w1" } } },
      ],
    });
  });

  it("normalises emails to lower case", async () => {
    db.users = [{ email: " Syed@Gitwork.co.uk " }];
    expect(await archivedTeamEmails("w1")).toEqual(["syed@gitwork.co.uk"]);
  });

  it("goes by the login when there is one, whatever email is typed on the record", () => {
    // The typed email is only read for a record with no login, so an old address can't hide
    // someone who still signs in, or keep someone whose login is archived.
    expect(activeDeveloperWhere(["syed@gitwork.co.uk"]).OR).toContainEqual({ member: { is: { archivedAt: null } } });
    expect(archivedDeveloperWhere(["syed@gitwork.co.uk"])).toEqual({
      OR: [
        { member: { is: { archivedAt: { not: null } } } },
        { memberId: null, OR: [{ archivedAt: { not: null } }, { email: { equals: "syed@gitwork.co.uk", mode: "insensitive" } }] },
      ],
    });
  });

  it("a record archived from Staff leaves every active list and joins the archive, with nobody's login archived", () => {
    expect(activeDeveloperWhere([])).toEqual({ OR: [{ member: { is: { archivedAt: null } } }, { memberId: null, archivedAt: null }] });
    expect(archivedDeveloperWhere([]).OR).toContainEqual({ memberId: null, OR: [{ archivedAt: { not: null } }] });
  });
});

describe("the developer list filter", () => {
  const params = (q: Record<string, string>) => new URLSearchParams(q);

  it("excludes archived developers by default", () => {
    const w = buildCandidateWhere("w1", params({}), ["tom@gitwork.co.uk"]);
    expect(w.AND).toContainEqual(activeDeveloperWhere(["tom@gitwork.co.uk"]));
  });

  it("keeps records with no email on the active roster (SQL NOT on a NULL email is never true)", () => {
    // Hassaan's old card had no email and vanished from Developers and Staff → People (Nov 2026).
    expect(activeDeveloperWhere(["tom@gitwork.co.uk"]).OR).toContainEqual({
      memberId: null,
      archivedAt: null,
      OR: [{ email: null }, { NOT: { OR: [{ email: { equals: "tom@gitwork.co.uk", mode: "insensitive" } }] } }],
    });
  });

  it("returns only archived developers when asked", () => {
    const w = buildCandidateWhere("w1", params({ archived: "1" }), ["tom@gitwork.co.uk"]);
    expect(w.AND).toContainEqual(archivedDeveloperWhere(["tom@gitwork.co.uk"]));
  });

  it("keeps DevSignal isolation in both modes", () => {
    for (const q of [{}, { archived: "1" }] as Record<string, string>[]) {
      const w = buildCandidateWhere("w1", params(q), []);
      expect(w.AND).toContainEqual({ NOT: { origin: "EXTERNAL", published: false } });
    }
  });

  /**
   * ⚠️ The bug this replaced: stack, search, confidence and score range each set
   * a top-level `OR`, and an object literal keeps only the LAST key — so combining
   * any two silently dropped all but one. Searching a name with a confidence
   * filter on ignored the name.
   */
  it("combining search, stack, confidence and score keeps every filter", () => {
    const w = buildCandidateWhere(
      "w1",
      params({ q: "syed", stack: "Flutter", identityConfidence: "HIGH", scoreMin: "40" }),
      [],
    );
    expect(w).not.toHaveProperty("OR");
    // The four filters, besides who's a developer and who's still here (both ORs too).
    const roster = JSON.stringify(activeDeveloperWhere([]));
    const ors = (w.AND as { OR?: unknown[] }[]).filter((c) => c.OR && c !== DEVELOPER_RECORD && JSON.stringify(c) !== roster);
    expect(ors).toHaveLength(4);
    const flat = JSON.stringify(ors);
    expect(flat).toContain('"syed"');
    expect(flat).toContain('"Flutter"');
    expect(flat).toContain('"HIGH"');
    expect(flat).toContain('"gte":40');
  });
});
