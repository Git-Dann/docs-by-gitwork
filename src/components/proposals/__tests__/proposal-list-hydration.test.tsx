// @vitest-environment jsdom
/**
 * The Docs library must hydrate cleanly even when the signed-in account has
 * already loaded by the time its Suspense boundary hydrates.
 *
 * CI's smoke job failed once on /app/docs with React error #418 (args: HTML): an
 * ELEMENT mismatch, not a text one. `ProposalList` sits in its own <Suspense>
 * (docs/page.tsx), and React hydrates a server-rendered boundary in a later,
 * low-priority pass. The shell hydrates first, and its `useAccount()` starts
 * /api/account. When that answer lands before the boundary hydrates, React Query
 * hands the hydrating list the cached account, so `usePermissions()` turns on
 * New Document, Analytics and "Whole workspace". The server rendered none of
 * them, having no account. Whether it happens depends on how fast /api/account
 * answers, which is why it was intermittent.
 *
 * This puts the account in the cache before hydrating, which is the race lost
 * every time.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, Suspense } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountProfile } from "@/hooks/use-account";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/app/docs",
}));

const { ProposalList } = await import("@/components/proposals/proposal-list");

const SUPER_ADMIN: AccountProfile = {
  id: "u1",
  email: "a@example.test",
  name: "A",
  avatarUrl: "",
  avatarPosition: "",
  role: "SUPER_ADMIN",
  permissions: [],
  showDevRates: false,
  docsBackupEnabled: false,
};

function tree(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p>Loading documents…</p>}>
        <ProposalList />
      </Suspense>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Nothing here may reach a server: the list's own query stays pending, as it is while hydrating.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Docs library hydration", () => {
  it("does not mismatch when the account loaded before the list hydrated", async () => {
    // The server has no account: it renders the list as a person with no permissions.
    const html = renderToString(tree(new QueryClient()));
    expect(html).not.toContain("New Document");

    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);

    // The browser: the shell's /api/account has already answered.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["account", "me"], SUPER_ADMIN);

    const recoverable: unknown[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      hydrateRoot(host, tree(client), { onRecoverableError: (err) => recoverable.push(err) });
    });
    const hydrationLogs = consoleError.mock.calls.filter((args) => /hydrat/i.test(String(args[0])));
    consoleError.mockRestore();

    expect(recoverable.map((e) => String((e as Error)?.message ?? e))).toEqual([]);
    expect(hydrationLogs).toEqual([]);
    // And once hydrated, the account's permissions apply.
    expect(host.textContent).toContain("New Document");
  });
});
