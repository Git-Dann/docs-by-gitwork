/**
 * The wiki share page and a pasted link's preview (§240): a link-preview crawler is shown the
 * page's own preview, never sent to sign in; a person who isn't signed in still is.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const state = vi.hoisted(() => ({ ua: "", previewCalls: 0 }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": state.ua }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/server/wiki", () => ({
  resolvePublicWiki: async () => ({ wiki: { id: "w1", clientSlug: "wedge", clientName: "Big Wedge Golf" }, onlySection: null }),
  resolvePublicWikiMeta: async () => ({ clientName: "Big Wedge Golf", onlySection: null }),
  applyCommentViewer: async (w: unknown) => w,
}));
vi.mock("@/server/wiki-access", () => ({
  verifyWikiAccessCookie: async () => false,
  wikiAccessCookieName: () => "wiki_access_w1",
}));
vi.mock("@/server/wiki-intake-comment-backfill", () => ({ backfillCommentAuthors: async () => {} }));
vi.mock("@/server/wiki-comment-viewer", () => ({ publicCommentViewer: async () => null }));
vi.mock("@/server/wiki-share-preview", () => ({
  loadWikiSharePreview: async (_token: string, section: string | null) => {
    state.previewCalls += 1;
    return {
      clientName: "Big Wedge Golf",
      section,
      sectionLabel: "Plan",
      kicker: "Next release",
      title: "v2.0.5",
      subtitle: null,
      facts: ["Due Mon 14 Dec", "8 of 12 done"],
      progress: 8 / 12,
    };
  },
}));
vi.mock("@/components/clients/wiki/wiki-public-view", () => ({ WikiPublicView: () => null }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/clients/wiki/dashboard-edit", () => ({ DashboardEditButton: () => null }));
vi.mock("@/components/clients/wiki/wiki-brand-cell", () => ({ WikiBrandCell: () => null }));

import PublicWikiPage, { generateMetadata } from "@/app/wiki/[slug]/[token]/page";

const SLACK = "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const args = (section?: string) => ({
  params: Promise.resolve({ slug: "wedge", token: "tok" }),
  searchParams: Promise.resolve(section ? { section } : {}),
});

beforeEach(() => {
  state.previewCalls = 0;
});

describe("wiki share page: pasted-link previews", () => {
  it("a link-preview crawler stays on the page instead of being sent to sign in", async () => {
    state.ua = SLACK;
    const html = renderToStaticMarkup((await PublicWikiPage(args("board"))) as ReactElement);
    expect(html).toContain("Big Wedge Golf");
    expect(html).toContain("Sign in to open it");
  });

  it("a person who isn't signed in is still sent to sign in, back to the same page", async () => {
    state.ua = SAFARI;
    await expect(PublicWikiPage(args("board"))).rejects.toThrow(
      `REDIRECT /portal/login?next=${encodeURIComponent("/wiki/wedge/tok?section=board")}`,
    );
  });

  it("the crawler's metadata names the page and points at its image", async () => {
    state.ua = SLACK;
    const meta = await generateMetadata(args("board"));
    expect(meta.title).toEqual({ absolute: "Big Wedge Golf · Plan · v2.0.5" });
    expect(meta.description).toBe("Next release: v2.0.5. Due Mon 14 Dec, 8 of 12 done.");
    const images = meta.openGraph?.images as Array<{ url: string; width: number }>;
    expect(images[0]).toMatchObject({ url: "/wiki/wedge/tok/share-image?section=board", width: 1200 });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("a person's visit keeps the light title and never builds the preview", async () => {
    state.ua = SAFARI;
    const meta = await generateMetadata(args("board"));
    expect(meta.title).toBe("Big Wedge Golf — Wiki");
    expect(state.previewCalls).toBe(0);
  });
});
