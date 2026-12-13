// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublishBar } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";

/** Tuning → History (§317): each published version says what it changed. */

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));
vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

const at = new Date().toISOString();
const state = {
  draft: EMPTY_CONFIG,
  live: { version: 2, publishedAt: at, by: null, note: null },
  changes: { vocabulary: 0, rules: 0, approved: 0, total: 0 },
  history: [
    { version: 2, publishedAt: at, by: null, note: null, changes: [{ area: "vocabulary", kind: "added", label: "MSA" }, { area: "rules", kind: "on", label: "Cite sources" }] },
    { version: 1, publishedAt: at, by: null, note: null, changes: [] },
  ],
  tests: { total: 0, passedOnDraft: 0, ranOnDraft: 0 },
} as unknown as Parameters<typeof PublishBar>[0]["state"];

const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === text);

describe("published versions (§317)", () => {
  it("shows a version's changes on request, and says when one changed nothing", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    act(() =>
      createRoot(host!).render(
        <QueryClientProvider client={new QueryClient()}>
          <PublishBar state={state} />
        </QueryClientProvider>,
      ),
    );
    act(() => button("History")!.click());
    expect(document.body.textContent).toContain("No changes from the version before");
    expect(document.body.textContent).not.toContain("MSA");
    act(() => button("2 changes")!.click());
    expect(document.body.textContent).toContain("MSA");
    expect(document.body.textContent).toContain("Cite sources");
    expect(button("Hide changes")?.getAttribute("aria-expanded")).toBe("true");
    act(() => button("Hide changes")!.click());
    expect(document.body.textContent).not.toContain("MSA");
  });
});
