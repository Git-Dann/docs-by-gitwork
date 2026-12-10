// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountProfile } from "@/hooks/use-account";
import { LabsPanel } from "@/components/settings/labs-panel";

/**
 * The Platform console moved out of the sidebar and into Settings → Labs (§276). Two things must
 * hold: a platform admin finds it there, and nobody else sees the row, a workspace Super Admin
 * included. Hiding the row is not the gate (the page 404s non-admins); it keeps Labs from
 * advertising a page that would refuse them.
 */

let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  // Nothing in these tests should reach the network: the account is seeded below.
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function render(account: Partial<AccountProfile>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["account", "me"], { role: "SUPER_ADMIN", permissions: [], ...account });
  const root = createRoot(host);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <LabsPanel />
      </QueryClientProvider>,
    ),
  );
}

function platformLink() {
  return Array.from(host.querySelectorAll("a")).find((a) => a.getAttribute("href") === "/app/platform");
}

describe("Labs → Platform", () => {
  it("shows a platform admin the Platform console", () => {
    render({ isPlatformAdmin: true });
    expect(host.textContent).toContain("Platform console");
    expect(platformLink(), "Open link to /app/platform").toBeTruthy();
  });

  it("hides it from a Super Admin who is not a platform admin", () => {
    render({ isPlatformAdmin: false });
    expect(host.textContent).not.toContain("Platform console");
    expect(platformLink()).toBeUndefined();
  });

  it("hides it while the flag is missing (an older cached account)", () => {
    render({});
    expect(platformLink()).toBeUndefined();
  });
});

describe("the sidebar", () => {
  it("no longer links to the Platform console (it lives in Settings → Labs)", () => {
    const shell = readFileSync(join(process.cwd(), "src/components/app-shell.tsx"), "utf8");
    expect(shell).not.toContain("/app/platform");
  });
});
