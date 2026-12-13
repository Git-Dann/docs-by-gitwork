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

function render(total: number) {
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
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
