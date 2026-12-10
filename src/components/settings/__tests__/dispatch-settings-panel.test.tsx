// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DispatchSettingsPanel } from "@/components/settings/dispatch-settings-panel";

/**
 * Settings → Dispatch, from Dan's review (25 Nov 2026) and the Settings audit (10 Dec 2026):
 *   - a connected key shows only Disconnect (no input, no Save next to it), and Disconnect asks
 *     first, because the key can't be shown again;
 *   - saving one thing spins only its own button (every button used to spin at once);
 *   - "count from" is a choice, Each month / From a date, and only the second shows a date field.
 * The Figma token moved to Settings → Knowledge base (knowledge-base-panel.test.tsx).
 */

const base = {
  assistantEnabled: true,
  budgetUsd: 200,
  budgetSince: null,
  figmaConnected: false,
  anthropicConnected: false,
  anthropicKeyFromServer: false,
  spend: { budgetUsd: 200, spentUsd: 0.3, dispatchUsd: 0.03, source: "estimate", billedThrough: null, anthropicError: false, period: { label: "in November 2026" } },
};

let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => vi.unstubAllGlobals());

async function render(settings: Record<string, unknown>, patch?: () => Promise<unknown>) {
  fetchMock = vi.fn((_url: string, init?: RequestInit) =>
    init?.method === "PATCH" && patch ? patch() : Promise.resolve({ ok: true, json: () => Promise.resolve(settings) }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <DispatchSettingsPanel />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const spinning = () =>
  [...host.querySelectorAll("button")].filter((b) => b.querySelector(".animate-spin")).map((b) => b.textContent?.trim());
const patches = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");

describe("Settings → Dispatch", () => {
  it("the switch and AI spend only: no Figma, no link check", async () => {
    await render(base);
    const titles = [...host.querySelectorAll("h2")].map((h) => h.textContent);
    expect(titles).toEqual(["The assistant", "AI spend"]);
    expect(host.querySelector('input[placeholder="figd_…"]')).toBeNull();
    expect(buttons()).not.toContain("Check links");
  });

  it("a connected key shows only Disconnect, and Disconnect asks first", async () => {
    await render({ ...base, anthropicConnected: true });
    expect(buttons()).not.toContain("Save key");
    expect(buttons().filter((b) => b === "Disconnect")).toHaveLength(1);
    expect(host.querySelector('input[placeholder="sk-ant-admin…"]')).toBeNull();
    expect(host.textContent).toContain("Connected");

    await act(async () => button("Disconnect").click());
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Disconnect Anthropic billing?");
    expect(patches()).toHaveLength(0);
  });

  it("not connected: the field, its Save and how to get one, and no Disconnect", async () => {
    await render(base);
    expect(buttons()).toContain("Save key");
    expect(buttons()).not.toContain("Disconnect");
    expect(host.querySelector("details summary")?.textContent).toBe("How to get one");
    expect(host.textContent).toContain("Not connected");
  });

  it("a key set on the server says so, with nothing to change here", async () => {
    await render({ ...base, anthropicKeyFromServer: true });
    expect(host.textContent).toContain("Set on the server");
    expect(buttons()).not.toContain("Save key");
    expect(buttons()).not.toContain("Disconnect");
  });

  it("count spend: each month by default; From a date shows the date field", async () => {
    await render(base);
    const dateField = () => host.querySelector('[aria-label^="Count spend from"]');
    expect(button("Each month").getAttribute("aria-pressed")).toBe("true");
    expect(dateField()).toBeNull();
    await act(async () => button("From a date").click());
    expect(dateField()).not.toBeNull();
  });

  it("a saved start date opens on From a date", async () => {
    await render({ ...base, budgetSince: "2026-11-01" });
    expect(button("From a date").getAttribute("aria-pressed")).toBe("true");
  });

  it("saving the Admin key spins only that button", async () => {
    let finish: (v: unknown) => void = () => undefined;
    await render(base, () => new Promise((r) => (finish = r)));

    const input = host.querySelector('input[placeholder="sk-ant-admin…"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "sk-ant-admin-test");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.form!.requestSubmit();
    });

    expect(spinning()).toEqual(["Save key"]);
    await act(async () => finish({ ok: true, json: () => Promise.resolve({ ...base, anthropicConnected: true }) }));
  });
});
