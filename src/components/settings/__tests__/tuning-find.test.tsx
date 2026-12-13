// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovedEditor, VocabularyEditor } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG, FIND_FROM, matchesFind } from "@/lib/dispatch/tuning-config";

/** Find on the long Tuning lists (§316). */

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));
vi.mock("@/components/settings/knowledge-library", () => ({ ClientSelect: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  act(() => createRoot(host!).render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>));
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("matchesFind", () => {
  it("needs every word, anywhere, ignoring case and accents", () => {
    expect(matchesFind("", ["anything"])).toBe(true);
    expect(matchesFind("  sow  ", ["SOW", "Statement of work"])).toBe(true);
    expect(matchesFind("work statement", ["SOW", "Statement of work"])).toBe(true);
    expect(matchesFind("cafe", ["Café menu"])).toBe(true);
    expect(matchesFind("sow retainer", ["SOW", "Statement of work"])).toBe(false);
    expect(matchesFind("x", [null, undefined])).toBe(false);
  });
});

describe("the Find box (§316)", () => {
  const terms = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}`, term: `Term ${i}`, meaning: i === 3 ? "Statement of work" : `Meaning ${i}`, aliases: i === 5 ? ["Retainer"] : [] }));

  it("is not shown on a short list", () => {
    mount(<VocabularyEditor config={{ ...EMPTY_CONFIG, vocabulary: terms(FIND_FROM) }} />);
    expect(document.body.querySelector('input[type="search"]')).toBeNull();
  });

  it("narrows the vocabulary by term, meaning and other names, and says when nothing matches", () => {
    mount(<VocabularyEditor config={{ ...EMPTY_CONFIG, vocabulary: terms(FIND_FROM + 2) }} />);
    const box = document.body.querySelector('input[aria-label="Find a term"]') as HTMLInputElement;
    type(box, "statement");
    expect([...document.body.querySelectorAll("li")].map((l) => l.textContent)).toEqual([expect.stringContaining("Term 3")]);
    expect(document.body.textContent).toContain(`1 of ${FIND_FROM + 2}`);
    type(box, "retainer");
    expect(document.body.querySelectorAll("li")).toHaveLength(1);
    type(box, "nothing like this");
    expect(document.body.querySelectorAll("li")).toHaveLength(0);
    expect(document.body.textContent).toContain("No terms match “nothing like this”.");
  });

  it("finds approved answers by their client's name", () => {
    const approved = Array.from({ length: FIND_FROM + 1 }, (_, i) => ({ id: `a${i}`, question: `Question ${i}?`, answer: `Answer ${i}.`, clientId: i === 2 ? "acme" : null }));
    mount(<ApprovedEditor config={{ ...EMPTY_CONFIG, approved }} clientName={(id) => (id === "acme" ? "Acme Ltd" : null)} liveIds={null} />);
    type(document.body.querySelector('input[aria-label="Find an answer"]') as HTMLInputElement, "acme");
    expect([...document.body.querySelectorAll("li")].map((l) => l.textContent)).toEqual([expect.stringContaining("Question 2?")]);
  });
});
