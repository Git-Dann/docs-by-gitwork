// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryProvider } from "@/components/providers/query-provider";
import { useUpdateOnboardingForm } from "@/hooks/use-onboarding-forms";
import { useUpsertWikiPage } from "@/hooks/use-wiki";
import { useUpdateWorkspaceBranding } from "@/hooks/use-workspace-branding";
import { useUpdateWorkspaceDefaults } from "@/hooks/use-workspace-defaults";

/** The app's own QueryClient sends a failed write once (§463), and still retries a read. */

vi.mock("@tanstack/react-query-devtools", () => ({ ReactQueryDevtools: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const failed = async () => new Response(JSON.stringify({ error: "Bad gateway" }), { status: 502 });

let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(failed);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Renders a hook inside the real provider and hands back its latest result. */
async function mount<T>(useHook: () => T): Promise<() => T> {
  let latest!: T;
  function Probe() {
    latest = useHook();
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<QueryProvider><Probe /></QueryProvider>));
  return () => latest;
}

/** Long past React Query's first retry delay (1s). */
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));

describe("the app's QueryClient (§463)", () => {
  it("sends a failing mutation once", async () => {
    const send = vi.fn(async () => {
      throw new Error("Bad gateway");
    });
    const mutation = await mount(() => useMutation({ mutationFn: send }));
    act(() => mutation().mutate());
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(mutation().isError).toBe(true);
  });

  it("still retries a failing query once", async () => {
    const read = vi.fn(async () => {
      throw new Error("Bad gateway");
    });
    await mount(() => useQuery({ queryKey: ["probe"], queryFn: read }));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("saves that are harmless to repeat are sent again once (§463)", () => {
  const saves: [string, () => () => void][] = [
    ["a wiki page", () => { const m = useUpsertWikiPage("acme"); return () => m.mutate({ type: "RUNBOOK", title: "Runbook" }); }],
    ["document defaults", () => { const m = useUpdateWorkspaceDefaults(); return () => m.mutate({ team: "Delivery" }); }],
    ["branding", () => { const m = useUpdateWorkspaceBranding(); return () => m.mutate({ companyName: "Acme" }); }],
    ["an onboarding form", () => { const m = useUpdateOnboardingForm(); return () => m.mutate({ id: "form", name: "Welcome" }); }],
  ];

  it.each(saves)("%s", async (_name, useSave) => {
    const save = await mount(useSave);
    act(() => save()());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a repeat never lands after a newer save", async () => {
    fetchMock.mockImplementationOnce(failed).mockImplementation(async () => new Response("{}", { status: 200 }));
    const page = await mount(() => useUpsertWikiPage("acme"));
    act(() => page().mutate({ type: "RUNBOOK", title: "older" }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    act(() => page().mutate({ type: "RUNBOOK", title: "newer" }));
    await settle();
    const sent = fetchMock.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { title: string }).title);
    expect(sent).toEqual(["older", "older", "newer"]);
  });
});
