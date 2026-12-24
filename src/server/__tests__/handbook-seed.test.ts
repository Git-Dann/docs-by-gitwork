import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn(), update: vi.fn() },
  handbookArticle: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { HANDBOOK_CATEGORY_SUGGESTIONS, HANDBOOK_LIMITS } from "@/lib/handbook";
import { HANDBOOK_BODIES } from "@/server/handbook-bodies";
import {
  HANDBOOK_SEED,
  HANDBOOK_SEED_VERSION,
  HANDBOOK_SHIPPED,
  handbookFingerprint,
  seedHandbookArticles,
} from "@/server/handbook-catalog";

/** The built-in Handbook articles: what they say, and how a new version of them reaches the app (§488). */
const slugs = new Set(HANDBOOK_SEED.map((a) => a.slug));

describe("the built-in articles", () => {
  it("each has a body, and each body has an article", () => {
    expect(Object.keys(HANDBOOK_BODIES).sort()).toEqual([...slugs].sort());
    for (const a of HANDBOOK_SEED) {
      expect(a.title.length).toBeLessThanOrEqual(HANDBOOK_LIMITS.title);
      expect(a.summary.length).toBeLessThanOrEqual(HANDBOOK_LIMITS.summary);
      expect(HANDBOOK_CATEGORY_SUGGESTIONS).toContain(a.category);
    }
  });

  it("link to the article they name, not to the library", () => {
    for (const [slug, body] of Object.entries(HANDBOOK_BODIES)) {
      expect(body, slug).not.toContain("](/app/handbook)");
      for (const m of body.matchAll(/\]\(\/app\/handbook\/([^)]+)\)/g)) {
        expect(slugs.has(m[1]), `${slug} → ${m[1]}`).toBe(true);
        expect(m[1], `${slug} links to itself`).not.toBe(slug);
      }
    }
  });

  it("never tell anyone to force a schema push on production", () => {
    for (const [slug, body] of Object.entries(HANDBOOK_BODIES)) {
      for (const line of body.split("\n").filter((l) => /db push[^\n]*--accept-data-loss/.test(l))) {
        expect(line, slug).toMatch(/never|without|run `db push --accept-data-loss` on production to get past a refusal/i);
      }
      expect(body, slug).not.toMatch(/Vercel\/Neon|gitwork_api_session|--text-primary|--surface-card|--brand-blue/);
    }
  });

  it("are recorded for this version: if this fails, bump HANDBOOK_SEED_VERSION and run `npm run handbook:shipped`", () => {
    const now = Object.fromEntries(
      HANDBOOK_SEED.map((a) => [a.slug, handbookFingerprint({ ...a, content: HANDBOOK_BODIES[a.slug] })]),
    );
    expect(HANDBOOK_SHIPPED[HANDBOOK_SEED_VERSION]).toEqual(now);
  });
});

describe("shipping a new version", () => {
  it("⚠️ knows the text articles first went out with, so one nobody edited isn't kept for good", () => {
    // These were changed after their version shipped, without a bump, so live still has the first text.
    expect(HANDBOOK_SHIPPED["4-first"]).toEqual({ "language-sql": "a83f93e5fb9fbd94", "language-bash-shell": "fd440d54ce4488ed" });
    expect(HANDBOOK_SHIPPED["5-first"]).toEqual({ "using-pulse": "51cfbbe1726335a0" });
  });

  const [first, second] = HANDBOOK_SEED;
  const asShipped = (a: (typeof HANDBOOK_SEED)[number]) => ({
    id: `row-${a.slug}`,
    workspaceId: "w",
    title: a.title,
    summary: a.summary,
    category: a.category,
    content: HANDBOOK_BODIES[a.slug],
    tags: a.tags,
  });
  const rows = new Map<string, ReturnType<typeof asShipped>>();

  beforeEach(() => {
    vi.clearAllMocks();
    rows.clear();
    for (const a of HANDBOOK_SEED) rows.set(a.slug, asShipped(a));
    db.workspace.findUnique.mockResolvedValue({ handbookSeedVersion: 4 });
    db.handbookArticle.findUnique.mockImplementation(({ where }) => Promise.resolve(rows.get(where.slug) ?? null));
  });
  const updated = () => db.handbookArticle.update.mock.calls.map(([c]) => c.where.id);

  it("does nothing once the version has been applied", async () => {
    db.workspace.findUnique.mockResolvedValue({ handbookSeedVersion: HANDBOOK_SEED_VERSION });
    expect(await seedHandbookArticles("w")).toBe(0);
    expect(db.handbookArticle.findUnique).not.toHaveBeenCalled();
  });

  it("refreshes untouched articles and keeps an edited one", async () => {
    rows.get(first.slug)!.content += "\n\nOur own paragraph.";
    await seedHandbookArticles("w");
    expect(updated()).not.toContain(`row-${first.slug}`);
    expect(updated()).toContain(`row-${second.slug}`);
    expect(updated()).toHaveLength(HANDBOOK_SEED.length - 1);
  });

  it("never touches status, pins or another business's article", async () => {
    rows.get(first.slug)!.workspaceId = "someone-else";
    await seedHandbookArticles("w");
    expect(updated()).not.toContain(`row-${first.slug}`);
    for (const [call] of db.handbookArticle.update.mock.calls) {
      expect(Object.keys(call.data)).not.toEqual(expect.arrayContaining(["status"]));
      expect(Object.keys(call.data)).not.toEqual(expect.arrayContaining(["featured"]));
    }
  });

  it("leaves a deleted article deleted, and deletes nothing itself", async () => {
    rows.delete(first.slug);
    await seedHandbookArticles("w");
    expect(db.handbookArticle.create).not.toHaveBeenCalled();
    expect(db.handbookArticle.deleteMany).not.toHaveBeenCalled();
  });

  it("creates everything on a new install", async () => {
    rows.clear();
    db.workspace.findUnique.mockResolvedValue({ handbookSeedVersion: 0 });
    expect(await seedHandbookArticles("w")).toBe(HANDBOOK_SEED.length);
    expect(db.handbookArticle.create).toHaveBeenCalledTimes(HANDBOOK_SEED.length);
  });
});
