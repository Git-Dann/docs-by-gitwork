import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  handbookArticle: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn() },
  $executeRaw: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import {
  getHandbookArticle,
  listHandbookArticles,
  recordHandbookView,
  updateHandbookArticle,
} from "@/server/handbook";
import { authorKeywords, deriveKeywords } from "@/server/handbook-search";

const long = new Date("2026-01-01");
const row = {
  id: "a1",
  workspaceId: "w",
  title: "Deploying",
  slug: "deploying",
  summary: "How it ships",
  category: "Process",
  content: "Text",
  tags: ["git"],
  keywords: deriveKeywords({ title: "Deploying", category: "Process", tags: ["git"], explicit: ["friday"] }),
  status: "PUBLISHED",
  featured: false,
  readMinutes: 1,
  viewCount: 0,
  publishedAt: long,
  createdAt: long,
  updatedAt: long,
  authorId: "writer",
  author: null,
};
const written = () => db.handbookArticle.update.mock.calls[0][0].data;

beforeEach(() => {
  vi.clearAllMocks();
  db.handbookArticle.findFirst.mockResolvedValue(row);
  db.handbookArticle.update.mockResolvedValue(row);
  db.handbookArticle.findMany.mockResolvedValue([]);
});

describe("who wrote it, and when (§487)", () => {
  it("pinning changes neither", async () => {
    await updateHandbookArticle("w", "a1", { featured: true, authorId: "admin" });
    expect(written()).toEqual({ featured: true, updatedAt: long });
  });

  it("saving the form without changing anything changes neither", async () => {
    const { title, summary, category, content, tags } = row;
    await updateHandbookArticle("w", "a1", { title, summary, category, content, tags, status: "PUBLISHED", authorId: "admin" });
    expect(written()).toMatchObject({ updatedAt: long });
    expect(written()).not.toHaveProperty("authorId");
  });

  it("archiving moves the date but not the author", async () => {
    await updateHandbookArticle("w", "a1", { status: "ARCHIVED", authorId: "admin" });
    expect(written()).toEqual({ status: "ARCHIVED" });
  });

  it("changing the text records the new author", async () => {
    await updateHandbookArticle("w", "a1", { content: "New text", authorId: "admin" });
    expect(written()).toMatchObject({ content: "New text", authorId: "admin" });
    expect(written()).not.toHaveProperty("updatedAt");
  });

  it("reading counts the view without an update, which would move the date", async () => {
    await recordHandbookView("w", "a1");
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    expect(db.handbookArticle.updateMany).not.toHaveBeenCalled();
  });
});

describe("hidden search tags", () => {
  it("come back as the author's own, however many times it's saved", async () => {
    let stored = row.keywords;
    for (let save = 0; save < 5; save += 1) {
      const own = authorKeywords({ ...row, keywords: stored });
      expect(own).toEqual(["friday"]);
      stored = deriveKeywords({ title: row.title, category: row.category, tags: row.tags, explicit: own });
    }
    expect(stored).toEqual(row.keywords);
  });

  it("survive a change of title alone", async () => {
    await updateHandbookArticle("w", "a1", { title: "Releasing" });
    expect(written().keywords).toContain("friday");
  });
});

describe("what a reader gets", () => {
  it("only published articles, even when asking for the archive", async () => {
    await listHandbookArticles("w", { includeArchived: true, publishedOnly: true });
    expect(db.handbookArticle.findMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "w", status: "PUBLISHED" });
    await getHandbookArticle("w", "deploying", { publishedOnly: true });
    expect(db.handbookArticle.findFirst.mock.calls[0][0].where).toEqual({
      workspaceId: "w",
      OR: [{ id: "deploying" }, { slug: "deploying" }],
      status: "PUBLISHED",
    });
  });
});

describe("search", () => {
  it("puts a title match first and keeps the library's order otherwise", async () => {
    db.handbookArticle.findMany.mockResolvedValue([
      { ...row, id: "1", title: "Other", summary: "nothing", tags: [] },
      { ...row, id: "2", title: "Other", summary: "about git", tags: [] },
      { ...row, id: "3", title: "Git hygiene", tags: [] },
      { ...row, id: "4", title: "Other", summary: "nothing", tags: ["git"] },
    ]);
    expect((await listHandbookArticles("w", { q: "git" })).map((a) => a.id)).toEqual(["3", "4", "2", "1"]);
  });

  it("doesn't look for two-letter related terms inside titles", async () => {
    await listHandbookArticles("w", { q: "deploy" });
    const or = db.handbookArticle.findMany.mock.calls[0][0].where.OR as { title?: { contains: string } }[];
    expect(or.flatMap((c) => (c.title ? [c.title.contains] : [])).filter((t) => t.length <= 3)).toEqual([]);
  });
});
