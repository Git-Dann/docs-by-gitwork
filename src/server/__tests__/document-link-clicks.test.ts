/**
 * Link clicks and per-page figures in document analytics (§338).
 */
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ created: [] as unknown[], view: { id: "view-1" } as { id: string } | null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    documentView: { findFirst: vi.fn(async () => db.view) },
    documentLinkClick: { createMany: vi.fn(async ({ data }: { data: unknown[] }) => void db.created.push(...data)) },
  },
}));

import {
  comparePageKeys,
  recordLinkClicks,
  summariseLinkClicks,
  withoutPageDetail,
  type DocumentAnalytics,
} from "@/server/document-analytics";

describe("summariseLinkClicks", () => {
  it("groups by link, counts visitors once, lists pages in order, most-clicked first", () => {
    const t = (s: number) => new Date(Date.UTC(2026, 11, 14, 10, 0, s));
    const out = summariseLinkClicks([
      { href: "https://a.test", label: "Old label", sectionKey: "page-10", createdAt: t(1), visitorKey: "v1" },
      { href: "https://a.test", label: "Pricing", sectionKey: "page-2", createdAt: t(5), visitorKey: "v1" },
      { href: "https://a.test", label: null, sectionKey: "page-2", createdAt: t(3), visitorKey: "v2" },
      { href: "mailto:hi@b.test", label: "Email us", sectionKey: null, createdAt: t(2), visitorKey: "v3" },
    ]);
    expect(out[0]).toMatchObject({ href: "https://a.test", label: "Pricing", clicks: 3, visitors: 2, sections: ["page-2", "page-10"] });
    expect(out[1]).toMatchObject({ href: "mailto:hi@b.test", clicks: 1, sections: [] });
  });

  it("orders page keys by number, then everything else", () => {
    expect(["cover", "page-10", "page-2", "pricing"].sort(comparePageKeys)).toEqual(["page-2", "page-10", "cover", "pricing"]);
  });
});

describe("recordLinkClicks", () => {
  it("keeps only links a reader can follow out, and trims what it stores", async () => {
    db.created.length = 0;
    const r = await recordLinkClicks({
      documentId: "d",
      sessionId: "s".repeat(10),
      clicks: [
        { href: "javascript:alert(1)" },
        { href: "https://ok.test/x", label: `  ${"L".repeat(300)} `, sectionKey: "page-1" },
      ],
    });
    expect(r).toEqual({ ok: true, recorded: 1 });
    expect(db.created).toEqual([
      { viewId: "view-1", documentId: "d", href: "https://ok.test/x", label: "L".repeat(200), sectionKey: "page-1" },
    ]);
  });

  it("no-ops quietly when the visit is unknown", async () => {
    db.view = null;
    expect(await recordLinkClicks({ documentId: "d", sessionId: "x".repeat(10), clicks: [{ href: "https://ok.test" }] })).toEqual({
      ok: false,
      recorded: 0,
    });
    db.view = { id: "view-1" };
  });
});

describe("withoutPageDetail", () => {
  it("drops pages, clicks and the page keys among sections, and keeps the rest", () => {
    const section = (sectionKey: string) => ({ sectionKey, sectionTitle: null, totalDwellMs: 1, avgDwellMs: 1, viewers: 1, avgScrollPct: null, sharePct: 50 });
    const full = {
      totalViews: 4,
      sections: [section("page-1"), section("pricing")],
      pages: [section("page-1")],
      links: [{ href: "https://a.test", label: null, clicks: 1, visitors: 1, sections: [], lastClickedAt: "" }],
    } as unknown as DocumentAnalytics;
    const slim = withoutPageDetail(full);
    expect(slim.totalViews).toBe(4);
    expect(slim.sections.map((s) => s.sectionKey)).toEqual(["pricing"]);
    expect(slim.pages).toEqual([]);
    expect(slim.links).toEqual([]);
  });
});
