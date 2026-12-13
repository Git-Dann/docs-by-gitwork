// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VocabPasteDialog } from "@/components/settings/tuning-editors";

/** Vocabulary → Paste a list (§313): a preview of what's added and skipped before anything saves. */

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

function type(value: string) {
  const area = document.body.querySelector("textarea") as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    set.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const addButton = () => [...document.body.querySelectorAll("button")].find((b) => b.getAttribute("type") === "submit") as HTMLButtonElement;

describe("pasting a list of terms (§313)", () => {
  it("previews the terms, says what it skips, and adds only on submit", async () => {
    const onAdd = vi.fn(async () => {});
    host = document.createElement("div");
    document.body.appendChild(host);
    act(() =>
      createRoot(host!).render(
        <VocabPasteDialog existing={[{ id: "v1", term: "MSA", meaning: "Master agreement", aliases: [] }]} onClose={() => {}} onAdd={onAdd} />,
      ),
    );
    expect(addButton().disabled).toBe(true);
    type("SOW — Statement of work\nmsa — again\nCO: Change order");
    const text = document.body.textContent ?? "";
    expect(text).toContain("2 terms to add · 1 skipped");
    expect(text).toContain("Line 2: Already a term.");
    expect(addButton().textContent).toBe("Add 2");
    expect(onAdd).not.toHaveBeenCalled();
    await act(async () => addButton().click());
    expect(onAdd).toHaveBeenCalledWith("SOW — Statement of work\nmsa — again\nCO: Change order");
  });
});

describe("copying the vocabulary as a list (§318)", () => {
  it("puts the paste format on the clipboard", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { VocabularyEditor } = await import("@/components/settings/tuning-editors");
    const { EMPTY_CONFIG } = await import("@/lib/dispatch/tuning-config");
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    const config = { ...EMPTY_CONFIG, vocabulary: [{ id: "v1", term: "SOW", meaning: "Statement of work", aliases: ["scope doc"] }] };
    act(() =>
      createRoot(host!).render(
        <QueryClientProvider client={new QueryClient()}>
          <VocabularyEditor config={config} />
        </QueryClientProvider>,
      ),
    );
    const copy = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Copy as a list")!;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith("SOW\tStatement of work\tscope doc");
  });
});
