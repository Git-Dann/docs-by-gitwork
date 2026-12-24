// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
const perms = vi.hoisted(() => ({ canManageHandbook: true }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => perms }));

import { HandbookArticleView } from "@/components/handbook/handbook-article";
import { HandbookForm } from "@/components/handbook/handbook-form";
import { HandbookLibrary } from "@/components/handbook/handbook-library";

/** The Handbook's three screens (§487): counts that add up, failures that say so, nothing lost quietly. */
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Article ${id}`,
  slug: id,
  summary: "",
  category: "Process",
  tags: [],
  status: "PUBLISHED",
  featured: false,
  readMinutes: 2,
  updatedAt: "2026-12-01T00:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
  author: null,
  ...over,
});
const LIBRARY = [
  item("a", { featured: true }),
  item("b", { category: "Security" }),
  item("c", { status: "DRAFT" }),
  item("d", { status: "ARCHIVED", category: "Old" }),
];

let host: HTMLDivElement;
let root: Root;
let reply: () => { status: number; body: unknown };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  perms.canManageHandbook = true;
  nav.push.mockClear();
  reply = () => ({ status: 200, body: { articles: LIBRARY, categories: [] } });
  vi.stubGlobal("fetch", vi.fn(async () => {
    const { status, body } = reply();
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function render(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text);
const click = (el: Element | undefined | null) => act(async () => (el as HTMLElement).click());
const cards = () => [...host.querySelectorAll("article h3")].map((h) => h.textContent);
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  return act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the library", () => {
  it("counts the whole list, whichever section is open", async () => {
    await render(<HandbookLibrary />);
    expect(cards()).toEqual(["Article a", "Article b", "Article c"]);
    await click(button("Security"));
    expect(cards()).toEqual(["Article b"]);
    expect(button("All articles")!.textContent).toBe("All articles3");
    expect(button("Process")!.textContent).toBe("Process2");
    expect(button("Archived")!.textContent).toBe("Archived1");
  });

  it("says it didn't load, and tries again, rather than calling the handbook empty", async () => {
    reply = () => ({ status: 500, body: { error: "Database is down" } });
    await render(<HandbookLibrary />);
    expect(host.textContent).toContain("The handbook didn't load");
    expect(host.textContent).not.toContain("empty");
    reply = () => ({ status: 200, body: { articles: LIBRARY, categories: [] } });
    await click(button("Try again"));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(cards()).toHaveLength(3);
  });

  it("gives a reader no editing controls, drafts or archive", async () => {
    perms.canManageHandbook = false;
    reply = () => ({ status: 200, body: { articles: LIBRARY.slice(0, 2), categories: [] } });
    await render(<HandbookLibrary />);
    expect(cards()).toHaveLength(2);
    for (const label of ["Drafts", "Archived", "Unpin Article a"]) expect(button(label)).toBeUndefined();
    expect(host.querySelector('a[href="/app/handbook/new"]')).toBeNull();
  });

  it("keeps the pin button out of the link", async () => {
    await render(<HandbookLibrary />);
    expect(button("Unpin Article a")).toBeTruthy();
    expect(host.querySelector("a button, button a")).toBeNull();
  });
});

describe("an article", () => {
  it("tells a missing one from one that didn't load", async () => {
    reply = () => ({ status: 404, body: { error: "Article not found" } });
    await render(<HandbookArticleView articleId="x" />);
    expect(host.textContent).toContain("isn't in the handbook any more");
    expect(button("Try again")).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(host);
    reply = () => ({ status: 500, body: { error: "Nope" } });
    await render(<HandbookArticleView articleId="x" />);
    expect(button("Try again")).toBeTruthy();
  });

  it("asks before deleting", async () => {
    reply = () => ({ status: 200, body: { article: { ...item("a"), content: "Hello", keywords: [], viewCount: 0, publishedAt: null } } });
    await render(<HandbookArticleView articleId="a" />);
    await click(button("Delete"));
    expect(document.body.textContent).toContain("Delete this article?");
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await click(button("Delete article"));
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);
  });
});

describe("the editor", () => {
  it("leaves straight away when nothing changed, and asks when something did", async () => {
    await render(<HandbookForm />);
    await click(button("Cancel"));
    expect(nav.push).toHaveBeenCalledWith("/app/handbook");
    nav.push.mockClear();

    await type(host.querySelector("#hb-title")!, "A title");
    await click(button("Cancel"));
    expect(nav.push).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Discard this article?");
    await click(button("Discard"));
    expect(nav.push).toHaveBeenCalledWith("/app/handbook");
  });

  it("survives typing ::: with the preview open", async () => {
    await render(<HandbookForm />);
    await type(host.querySelector("textarea")!, ":::");
    expect(host.querySelector(".handbook-reader")!.textContent).toContain(":::");
  });
});
