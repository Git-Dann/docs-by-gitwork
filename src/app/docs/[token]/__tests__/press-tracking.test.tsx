// @vitest-environment jsdom
/**
 * Page and click tracking on a shared document (§338): the share page's tracker picks up Press
 * pages drawn after it mounted, times them, and reports each link clicked with the page it sat on;
 * the viewer tags the editor's pages; the public file route answers only for a shared Press
 * document; and page and click detail reach only Admins and Super Admins.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@casualoffice/docs/styles.css", () => ({}));

import { DocsTracker, SECTIONS_CHANGED_EVENT } from "../view-beacon";
import { tagPages } from "../press-viewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const observed: Element[] = [];
class FakeIO {
  constructor(public cb: IntersectionObserverCallback) {}
  observe(el: Element) {
    observed.push(el);
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

const beacons: Array<{ url: string; body: unknown }> = [];

beforeEach(() => {
  observed.length = 0;
  beacons.length = 0;
  vi.stubGlobal("IntersectionObserver", FakeIO);
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data?: Blob) => {
      beacons.push({ url, body: data });
      return true;
    },
  });
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function readBody(blob: unknown) {
  return JSON.parse(await (blob as Blob).text());
}

describe("the tracker", () => {
  it("observes pages that appear after it mounted, once each", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<DocsTracker token={"t".repeat(20)} />));
    expect(observed).toHaveLength(0);

    const page = document.createElement("div");
    page.setAttribute("data-doc-section", "page-1");
    document.body.appendChild(page);
    act(() => void window.dispatchEvent(new Event(SECTIONS_CHANGED_EVENT)));
    act(() => void window.dispatchEvent(new Event(SECTIONS_CHANGED_EVENT)));
    expect(observed).toEqual([page]);
    act(() => root.unmount());
  });

  it("reports a link clicked inside a page, with the page, straight away", async () => {
    document.body.innerHTML =
      '<div data-doc-section="page-3"><a href="https://example.com/pricing">See <b>pricing</b></a></div><a href="https://elsewhere.test">outside</a>';
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<DocsTracker token={"t".repeat(20)} />));
    beacons.length = 0;

    document.querySelector("b")!.addEventListener("click", (e) => e.preventDefault());
    act(() => document.querySelector("b")!.click());
    const events = beacons.filter((b) => b.url.endsWith("/events"));
    expect(events).toHaveLength(1);
    const body = await readBody(events[0].body);
    expect(body.clicks).toEqual([{ href: "https://example.com/pricing", label: "See pricing", sectionKey: "page-3" }]);

    // A link outside the document is not the document's.
    beacons.length = 0;
    const outside = document.querySelector('a[href="https://elsewhere.test"]')!;
    outside.addEventListener("click", (e) => e.preventDefault());
    act(() => (outside as HTMLElement).click());
    expect(beacons.filter((b) => b.url.endsWith("/events"))).toHaveLength(0);
    act(() => root.unmount());
  });
});

describe("tagPages", () => {
  it("tags each drawn page with its number, and says when it changed anything", () => {
    document.body.innerHTML =
      '<div id="c"><div class="layout-page" data-page-number="1"></div><div class="layout-page" data-page-number="2"></div></div>';
    const c = document.getElementById("c")!;
    expect(tagPages(c)).toBe(true);
    const pages = c.querySelectorAll("[data-doc-section]");
    expect([...pages].map((p) => p.getAttribute("data-doc-section"))).toEqual(["page-1", "page-2"]);
    expect(pages[1].getAttribute("data-doc-section-title")).toBe("Page 2");
    expect(tagPages(c)).toBe(false);
  });
});

describe("the routes", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  it("serves the file only for a shared, live Press document", () => {
    const src = read("src/app/api/docs/[token]/file/route.ts");
    expect(src).toMatch(/shareToken: token, isShared: true, archivedAt: null, documentType: "PRESS"/);
    expect(src).toContain('"Cache-Control": "private, no-store"');
  });

  it("strips page and click detail below Admin, in the app and the MCP", () => {
    expect(read("src/app/api/documents/[id]/analytics/route.ts")).toMatch(/canUseBusinessSuite\(actor\) \? analytics : withoutPageDetail\(analytics\)/);
    expect(read("src/server/mcp/document-tools.ts")).toMatch(/canUseBusinessSuite\(user\) \? analytics : withoutPageDetail\(analytics\)/);
  });
});
