/**
 * Who may use a client's Requests through their wiki link (§430).
 *
 * The share URL alone used to be enough to file, edit and delete requests, read and replace
 * screenshots, post replies that @mention people over Slack and email, and list the team.
 * Now the token says which wiki, and the caller must be signed in to it or on its team.
 * The integrator's intake token still works where docs/client-intake-api.md says it does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  target: null as null | { wikiId: string; onlySection: string | null; via: "share" | "section" | "ingest" },
  clientUser: null as null | { id: string; email: string; name: string | null; displayName: string },
  staff: null as null | { id: string; name: string },
  rateChecks: 0,
}));

vi.mock("@/server/wiki", () => ({
  WIKI_REQUESTS_SECTION: "intake",
  lookupPublicWikiToken: vi.fn(async () => h.target),
}));
vi.mock("@/server/wiki-access", () => ({
  wikiAccessCookieName: (id: string) => `wiki_${id}`,
  resolveWikiAccessUser: vi.fn(async () => h.clientUser),
}));
vi.mock("@/server/wiki-board-access", () => ({
  wikiStaffViewer: vi.fn(async () => h.staff),
  assertBoardWriteRate: vi.fn(async () => {
    h.rateChecks += 1;
  }),
}));

import { resolveRequestsAccess } from "@/server/wiki-requests-access";

const req = () => new NextRequest("http://x/api/wiki/tok/intake-items", { method: "POST" });

beforeEach(() => {
  h.target = { wikiId: "w1", onlySection: null, via: "share" };
  h.clientUser = null;
  h.staff = null;
  h.rateChecks = 0;
});

describe("resolveRequestsAccess", () => {
  it("⚠️ refuses the bare share link with 401", async () => {
    expect(await resolveRequestsAccess(req(), "tok")).toMatchObject({ ok: false, status: 401 });
  });

  it("lets a client signed in to this wiki act as themselves", async () => {
    h.clientUser = { id: "wu1", email: "a@b", name: "Ayesha", displayName: "Ayesha" };
    expect(await resolveRequestsAccess(req(), "tok")).toMatchObject({
      ok: true,
      actor: { kind: "client", wikiId: "w1", user: { id: "wu1" } },
    });
  });

  it("lets this client's team act as the team", async () => {
    h.staff = { id: "u1", name: "Harry" };
    expect(await resolveRequestsAccess(req(), "tok")).toMatchObject({
      ok: true,
      actor: { kind: "team", user: { id: "u1", name: "Harry" } },
    });
  });

  it("is 404 for an unknown token", async () => {
    h.target = null;
    expect(await resolveRequestsAccess(req(), "nope")).toMatchObject({ ok: false, status: 404 });
  });

  it("⚠️ a link shared for another page doesn't open Requests, even signed in", async () => {
    h.target = { wikiId: "w1", onlySection: "board", via: "section" };
    h.clientUser = { id: "wu1", email: "a@b", name: null, displayName: "a@b" };
    expect(await resolveRequestsAccess(req(), "tok")).toMatchObject({ ok: false, status: 404 });
  });

  it("a link for Requests itself would", async () => {
    h.target = { wikiId: "w1", onlySection: "intake", via: "section" };
    h.clientUser = { id: "wu1", email: "a@b", name: null, displayName: "a@b" };
    expect((await resolveRequestsAccess(req(), "tok")).ok).toBe(true);
  });

  it("⚠️ the integrator's intake token is refused by default", async () => {
    h.target = { wikiId: "w1", onlySection: null, via: "ingest" };
    h.staff = { id: "u1", name: "Harry" };
    expect(await resolveRequestsAccess(req(), "ik")).toMatchObject({ ok: false, status: 404 });
  });

  it("but works, token-only, where a route allows it (the documented screenshot upload)", async () => {
    h.target = { wikiId: "w1", onlySection: null, via: "ingest" };
    expect(await resolveRequestsAccess(req(), "ik", { write: true, allowIngest: true })).toMatchObject({
      ok: true,
      actor: { kind: "integrator", wikiId: "w1" },
    });
  });

  it("rate-limits writes only", async () => {
    await resolveRequestsAccess(req(), "tok");
    expect(h.rateChecks).toBe(0);
    await resolveRequestsAccess(req(), "tok", { write: true });
    expect(h.rateChecks).toBe(1);
  });
});

describe("every Requests route on the wiki link checks who is calling", () => {
  // Read from disk rather than imported: the rule is that each handler asks, before anything else.
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", "app", "api", "wiki", "[token]", rel), "utf8");
  const handlers = (src: string) => src.split(/export async function /).slice(1);

  it.each([
    "intake-items/route.ts",
    "intake-items/[id]/route.ts",
    "intake-items/[id]/image/route.ts",
    "intake-items/[id]/comments/route.ts",
    "mentionables/route.ts",
  ])("%s", (rel) => {
    const list = handlers(read(rel));
    expect(list.length).toBeGreaterThan(0);
    for (const h of list) expect(h).toContain("resolveRequestsAccess(req, token");
  });

  it("the reply screenshot GET too", () => {
    const get = handlers(read("intake-items/[id]/comments/[commentId]/image/route.ts")).find((h) => h.startsWith("GET"));
    expect(get).toContain("resolveRequestsAccess(req, token");
  });

  it("only the screenshot upload takes the integrator's token", () => {
    const all = [
      "intake-items/route.ts",
      "intake-items/[id]/route.ts",
      "intake-items/[id]/image/route.ts",
      "intake-items/[id]/comments/route.ts",
      "mentionables/route.ts",
    ]
      .map(read)
      .join("\n");
    expect([...all.matchAll(/allowIngest: true/g)]).toHaveLength(1);
    const post = handlers(read("intake-items/[id]/image/route.ts")).find((h) => h.startsWith("POST"));
    expect(post).toContain("allowIngest: true");
  });
});
