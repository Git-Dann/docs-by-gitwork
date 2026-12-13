// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangeListView, PublishBar } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";

/** Tuning → Discard (§311): the draft goes back to what's live, and Undo puts it back. */

const t = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn(), apiFetch: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: t.success, error: t.error, undo: t.undo }) }));
vi.mock("@/lib/api", () => ({ apiFetch: t.apiFetch }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRAFT = { ...EMPTY_CONFIG, rules: { ...EMPTY_CONFIG.rules, custom: ["Quote prices without VAT"] } };
const state = (total: number) =>
  ({
    draft: DRAFT,
    live: { version: 3, publishedAt: new Date().toISOString(), by: null, note: null },
    changes: { vocabulary: 0, rules: total, approved: 0, total },
    history: [],
    tests: { total: 0, passedOnDraft: 0, ranOnDraft: 0 },
    approvedUse: {},
    liveApprovedIds: [],
  }) as unknown as Parameters<typeof PublishBar>[0]["state"];

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  vi.clearAllMocks();
});

let qc = new QueryClient();

function render(total: number) {
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  qc = new QueryClient();
  act(() =>
    root.render(
      <QueryClientProvider client={qc}>
        <PublishBar state={state(total)} />
      </QueryClientProvider>,
    ),
  );
}

const discardButton = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Discard");

describe("discarding the tuning draft (§311)", () => {
  it("isn't offered when nothing is waiting to publish", () => {
    render(0);
    expect(discardButton()).toBeUndefined();
  });

  it("discards, then Undo PUTs the old draft back", async () => {
    t.apiFetch.mockResolvedValue(state(0));
    render(1);
    await act(async () => discardButton()!.click());
    expect(t.apiFetch).toHaveBeenCalledWith("/api/dispatch/tuning/discard", expect.objectContaining({ method: "POST" }));
    expect(t.undo).toHaveBeenCalledTimes(1);
    expect(t.undo.mock.calls[0][0]).toBe("Draft discarded. Back to version 3.");
    await act(async () => t.undo.mock.calls[0][1]());
    const [url, init] = t.apiFetch.mock.calls[1];
    expect(url).toBe("/api/dispatch/tuning/config");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body).config.rules.custom).toEqual(["Quote prices without VAT"]);
  });
});

describe("discard and Undo don't race other edits (§311)", () => {
  it("refuses Undo once the draft has been edited since, rather than wiping the edit", async () => {
    t.apiFetch.mockResolvedValue(state(0));
    render(1);
    await act(async () => discardButton()!.click());
    // Someone adds a term after the discard.
    qc.setQueryData(["dispatch-tuning-config"], { ...state(1), draft: { ...EMPTY_CONFIG, vocabulary: [{ id: "v9", term: "SOW", meaning: "Statement of work", aliases: [] }] } });
    await expect(act(async () => t.undo.mock.calls[0][1]())).rejects.toThrow(/changed since/);
    expect(t.apiFetch).toHaveBeenCalledTimes(1);
  });

  it("waits for a save already in flight before discarding", async () => {
    let release: (v: unknown) => void = () => {};
    const order: string[] = [];
    t.apiFetch.mockImplementation(async (url: string) => {
      order.push(url);
      if (order.length === 1) await new Promise((r) => (release = r));
      return state(0);
    });
    const { useSaveDraft } = await import("@/components/settings/tuning-editors");
    let save: ReturnType<typeof useSaveDraft> = async () => false;
    function Saver() {
      save = useSaveDraft();
      return null;
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    qc = new QueryClient();
    qc.setQueryData(["dispatch-tuning-config"], state(1));
    act(() =>
      root.render(
        <QueryClientProvider client={qc}>
          <Saver />
          <PublishBar state={state(1)} />
        </QueryClientProvider>,
      ),
    );
    let saved: Promise<boolean> = Promise.resolve(false);
    act(() => {
      saved = save((d) => d);
    });
    await act(async () => discardButton()!.click());
    expect(order).toEqual(["/api/dispatch/tuning/config"]);
    await act(async () => {
      release(undefined);
      await saved;
    });
    await act(async () => {});
    expect(order).toEqual(["/api/dispatch/tuning/config", "/api/dispatch/tuning/discard"]);
  });
});

describe("running the tests from the publish dialog (§314)", () => {
  it("offers to run every test when some haven't run on this draft, and runs each on the draft", async () => {
    const withTests = { ...state(1), tests: { total: 2, passedOnDraft: 0, ranOnDraft: 0 } } as unknown as Parameters<typeof PublishBar>[0]["state"];
    const row = (id: string) => ({ id, question: "q", client: null, mustInclude: [], mustNotInclude: [], lastRunAt: null, lastRanOn: "draft", lastPassed: true, lastAnswer: "a", lastDetail: null });
    t.apiFetch.mockImplementation(async (url: string) => {
      if (url === "/api/dispatch/tuning/tests") return { tests: [row("t1"), row("t2")] };
      const id = /tests\/(\w+)\/run/.exec(url)?.[1];
      return id ? { test: row(id) } : state(0);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    qc = new QueryClient();
    act(() =>
      root.render(
        <QueryClientProvider client={qc}>
          <PublishBar state={withTests} />
        </QueryClientProvider>,
      ),
    );
    await act(async () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Publish")!.click());
    // The test list loads once the dialog opens; wait for it rather than assume a tick.
    const findRunAll = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Run all 2 now");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(findRunAll()).toBeDefined();
    });
    const runAll = findRunAll();
    await act(async () => runAll!.click());
    const runs = t.apiFetch.mock.calls.filter(([u]) => String(u).endsWith("/run"));
    expect(runs.map(([u]) => u)).toEqual(["/api/dispatch/tuning/tests/t1/run", "/api/dispatch/tuning/tests/t2/run"]);
    expect(JSON.parse(runs[0][1].body)).toEqual({ on: "draft" });
    expect(t.success).toHaveBeenCalledWith("2 of 2 pass on the draft");
  });
});

describe("what a publish changes (§312)", () => {
  it("groups the changes by area and says what happened to each", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <ChangeListView
          items={[
            { area: "rules", kind: "on", label: "British English" },
            { area: "vocabulary", kind: "added", label: "SOW" },
          ]}
        />,
      ),
    );
    const text = host.textContent ?? "";
    // Vocabulary comes first whatever order the items arrive in.
    expect(text.indexOf("Vocabulary")).toBeLessThan(text.indexOf("Answer rules"));
    expect(text).toContain("AddedSOW");
    expect(text).toContain("OnBritish English");
    expect(text).not.toContain("Approved answers");
  });
});
