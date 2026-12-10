// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KNOWLEDGE_SOURCES } from "@/lib/dispatch/sources";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { KnowledgeBasePanel } from "@/components/settings/knowledge-base-panel";

/**
 * Settings → Knowledge base. Redesigned 10 Dec 2026 (§288):
 *   - the diagram comes first and is always open (no fold), with one refresh control;
 *   - the sources are cards beneath it, one per source, each with its switch;
 *   - a card that isn't ready carries its own fix link;
 *   - a card's details, and Figma's token, open in a dialog: the field while there's none, only
 *     Disconnect once there is, and Disconnect asks first;
 *   - Figma and GitHub cards open the link check.
 */

function knowledge(figma: "ready" | "setup") {
  return {
    checkedAt: new Date().toISOString(),
    sources: KNOWLEDGE_SOURCES.map(({ tools, ...s }) => ({
      ...s,
      state: s.id === "figma" ? figma : s.id === "drive" ? "partly" : "ready",
      detail: s.id === "drive" ? "3 of 9 people have connected Google." : "Fine.",
      stats: [],
      lastUsedAt: null,
      usesLast30Days: 0,
      lastSyncedAt: null,
      enabled: true,
      toolCount: tools.length,
    })),
  };
}

let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

async function render(figma: "ready" | "setup") {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return json({});
    if (url.includes("/api/dispatch/links")) return json({ checkedAt: new Date().toISOString(), clients: [] });
    return json(knowledge(figma));
  });
  vi.stubGlobal("fetch", fetchMock);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <KnowledgeBasePanel />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const details = (label: string) => host.querySelector(`button[aria-label="${label}: details"]`) as HTMLButtonElement;
const calls = (pred: (url: string, init?: RequestInit) => boolean) => fetchMock.mock.calls.filter(([u, i]) => pred(u as string, i as RequestInit | undefined));

describe("Settings → Knowledge base", () => {
  it("the diagram first and always open, the sources as cards beneath, one refresh control", async () => {
    await render("ready");
    const headings = [...host.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(["How it fits together", "Sources"]);
    expect(host.querySelector("details")).toBeNull();
    expect(host.querySelector("svg[role=img], svg[aria-label]")).not.toBeNull();
    expect(host.querySelectorAll("li[data-source]")).toHaveLength(KNOWLEDGE_SOURCES.length);
    expect(host.querySelectorAll('li[data-source] [role="switch"]')).toHaveLength(KNOWLEDGE_SOURCES.length - 1);
    expect(buttons().filter((b) => b === "Check again")).toHaveLength(1);
    expect(host.textContent).not.toContain("Connect more");
    expect(host.textContent).toMatch(/Planned: Notion/);
  });

  it("a card that isn't ready links to where it's fixed, without the external-link icon", async () => {
    await render("ready");
    const fix = [...host.querySelectorAll("a")].find((a) => a.textContent === "Account settings → Google");
    expect(fix?.getAttribute("href")).toBe("/app/account-settings");
    expect(fix?.querySelector("svg")).toBeNull();
  });

  it("no Figma token: the card offers one, and opens on the field and its Save", async () => {
    await render("setup");
    expect(host.querySelector('input[placeholder="figd_…"]')).toBeNull();
    await act(async () => button("Add a Figma token").click());
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host.querySelector('input[placeholder="figd_…"]')).not.toBeNull();
    expect(buttons()).toContain("Save token");
    expect(buttons()).not.toContain("Disconnect");
  });

  it("a connected Figma token shows only Disconnect, which asks first", async () => {
    await render("ready");
    await act(async () => details("Figma").click());
    expect(buttons()).not.toContain("Save token");
    expect(host.querySelector('input[placeholder="figd_…"]')).toBeNull();
    await act(async () => button("Disconnect").click());
    expect([...host.querySelectorAll('[role="dialog"]')].some((d) => d.textContent?.includes("Disconnect Figma?"))).toBe(true);
    expect(calls((_, i) => i?.method === "PATCH")).toHaveLength(0);
  });

  it("Figma and GitHub cards open the link check", async () => {
    await render("ready");
    expect(buttons().filter((b) => b === "Check links")).toHaveLength(2);
    await act(async () => button("Check links").click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("What Dispatch can open");
    expect(calls((u) => u.includes("/api/dispatch/links"))).toHaveLength(1);
  });
});
