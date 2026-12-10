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
 * Settings → Knowledge base, from the Settings audit (10 Dec 2026):
 *   - Sources come first, as one table; the diagram is folded underneath;
 *   - one refresh control, in the Sources header; no "Connect more", no "To be built" grid;
 *   - a row that isn't ready carries its own fix link;
 *   - Figma's token is connected inside the Figma row (moved from Settings → Dispatch): the field
 *     while there's none, only Disconnect once there is, and Disconnect asks first;
 *   - Figma and GitHub rows open the link check.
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
const rowButton = (label: string) => [...host.querySelectorAll("button[aria-expanded]")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
const calls = (pred: (url: string, init?: RequestInit) => boolean) => fetchMock.mock.calls.filter(([u, i]) => pred(u as string, i as RequestInit | undefined));

describe("Settings → Knowledge base", () => {
  it("Sources first as a table, the diagram folded below, one refresh control", async () => {
    await render("ready");
    expect(host.querySelector("h2")?.textContent).toBe("Sources");
    expect(host.querySelectorAll("table.app-table tbody tr")).toHaveLength(KNOWLEDGE_SOURCES.length);
    expect(host.querySelector("details summary")?.textContent).toContain("How it fits together");
    expect(buttons().filter((b) => b === "Check again")).toHaveLength(1);
    expect(host.textContent).not.toContain("Connect more");
    expect(host.textContent).not.toContain("To be built");
    expect(host.textContent).toMatch(/Planned: Notion/);
  });

  it("a row that isn't ready links to where it's fixed, without the external-link icon", async () => {
    await render("ready");
    const fix = [...host.querySelectorAll("a")].find((a) => a.textContent === "Account settings → Google");
    expect(fix?.getAttribute("href")).toBe("/app/account-settings");
    expect(fix?.querySelector("svg")).toBeNull();
  });

  it("no Figma token: the row offers one, and opens on the field and its Save", async () => {
    await render("setup");
    expect(host.querySelector('input[placeholder="figd_…"]')).toBeNull();
    await act(async () => button("Add a Figma token").click());
    expect(rowButton("Figma").getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector('input[placeholder="figd_…"]')).not.toBeNull();
    expect(buttons()).toContain("Save token");
    expect(buttons()).not.toContain("Disconnect");
  });

  it("a connected Figma token shows only Disconnect, which asks first", async () => {
    await render("ready");
    await act(async () => rowButton("Figma").click());
    expect(buttons()).not.toContain("Save token");
    expect(host.querySelector('input[placeholder="figd_…"]')).toBeNull();
    await act(async () => button("Disconnect").click());
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Disconnect Figma?");
    expect(calls((_, i) => i?.method === "PATCH")).toHaveLength(0);
  });

  it("Figma and GitHub rows open the link check", async () => {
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
