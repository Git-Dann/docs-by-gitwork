import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * §430: the launchpad, changelog-approval, blocker-reply and link-preview routes resolve a
 * public token with `resolvePublicWikiTarget`, which must apply resolvePublicWiki's rules
 * exactly: whole-wiki token needs sharing on and wins; a section token must name a section.
 */

const db = vi.hoisted(() => ({ clientWiki: { findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

import { resolvePublicWikiTarget } from "@/server/wiki";

const client = { name: "Big Wedge Golf", slug: "wedge" };

beforeEach(() => db.clientWiki.findFirst.mockReset());

describe("resolvePublicWikiTarget", () => {
  it("a whole-wiki token needs sharing on, and is tried first", async () => {
    db.clientWiki.findFirst.mockResolvedValueOnce({ id: "w1", clientId: "c1", pageShares: {}, client });
    expect(await resolvePublicWikiTarget("t")).toEqual({
      wikiId: "w1", clientId: "c1", clientSlug: "wedge", clientName: "Big Wedge Golf", onlySection: null,
    });
    expect(db.clientWiki.findFirst.mock.calls[0][0].where).toEqual({ shareToken: "t", shareEnabled: true });
    expect(db.clientWiki.findFirst).toHaveBeenCalledTimes(1);
  });

  it("a section token opens only that section", async () => {
    db.clientWiki.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "w1", clientId: "c1", pageShares: { changelog: "t", launchpad: "x" }, client });
    expect(await resolvePublicWikiTarget("t")).toMatchObject({ wikiId: "w1", onlySection: "changelog" });
    expect(db.clientWiki.findFirst.mock.calls[1][0].where).toEqual({ pageShareTokens: { has: "t" } });
  });

  it("a token in pageShareTokens that names no section opens nothing", async () => {
    db.clientWiki.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "w1", clientId: "c1", pageShares: { changelog: "other" }, client });
    expect(await resolvePublicWikiTarget("t")).toBeNull();
  });

  it("an unknown token opens nothing", async () => {
    db.clientWiki.findFirst.mockResolvedValue(null);
    expect(await resolvePublicWikiTarget("t")).toBeNull();
  });
});
