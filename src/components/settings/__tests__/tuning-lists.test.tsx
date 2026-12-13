// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovedEditor, TestsEditor, VocabularyEditor } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG, FIND_FROM } from "@/lib/dispatch/tuning-config";

/** Tuning lists: Find a test (§319), run the failed tests (§320), unused answers (§321), name clashes (§322). */

const t = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));
vi.mock("@/components/settings/knowledge-library", () => ({ ClientSelect: () => null }));
vi.mock("@/lib/api", () => ({ apiFetch: t.apiFetch }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  vi.clearAllMocks();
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

const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const rows = () => [...document.body.querySelectorAll("li")].map((l) => l.textContent ?? "");

const test = (i: number, lastPassed: boolean | null) => ({
  id: `t${i}`,
  question: `Question ${i}?`,
  client: i === 4 ? { id: "c", name: "Acme Ltd" } : null,
  mustInclude: i === 2 ? ["£650"] : [],
  mustNotInclude: [],
  lastRunAt: lastPassed === null ? null : new Date().toISOString(),
  lastRanOn: lastPassed === null ? null : "draft",
  lastPassed,
  lastAnswer: null,
  lastDetail: null,
});

describe("test questions", () => {
  it("finds a test by question, client or fact (§319)", async () => {
    const tests = Array.from({ length: FIND_FROM + 1 }, (_, i) => test(i, null));
    t.apiFetch.mockResolvedValue({ tests });
    mount(<TestsEditor />);
    await vi.waitFor(() => expect(document.body.querySelector('input[aria-label="Find a test"]')).not.toBeNull());
    const box = document.body.querySelector('input[aria-label="Find a test"]') as HTMLInputElement;
    type(box, "acme");
    expect(rows()).toEqual([expect.stringContaining("Question 4?")]);
    type(box, "£650");
    expect(rows()).toEqual([expect.stringContaining("Question 2?")]);
    type(box, "nothing like it");
    expect(document.body.textContent).toContain("No tests match “nothing like it”.");
  });

  it("runs only the tests that failed (§320)", async () => {
    const tests = [test(0, true), test(1, false), test(2, false), test(3, null)];
    t.apiFetch.mockImplementation(async (url: string) => (url.endsWith("/run") ? { test: { ...tests.find((x) => url.includes(`/${x.id}/`))!, lastPassed: true } } : { tests }));
    mount(<TestsEditor />);
    await vi.waitFor(() => expect(button("Run 2 that failed")).toBeDefined());
    await act(async () => button("Run 2 that failed")!.click());
    const runs = t.apiFetch.mock.calls.map((c) => c[0] as string).filter((u) => u.endsWith("/run"));
    expect(runs).toEqual(["/api/dispatch/tuning/tests/t1/run", "/api/dispatch/tuning/tests/t2/run"]);
  });

  it("doesn't offer it when every test failed, since Run all does the same", async () => {
    t.apiFetch.mockResolvedValue({ tests: [test(0, false), test(1, false)] });
    mount(<TestsEditor />);
    await vi.waitFor(() => expect(button("Run all")).toBeDefined());
    expect(button("Run 2 that failed")).toBeUndefined();
  });
});

describe("approved answers not used in 90 days (§321)", () => {
  const approved = [0, 1, 2].map((i) => ({ id: `a${i}`, question: `Q${i}?`, answer: `A${i}.`, clientId: null }));

  it("shows only live answers Dispatch hasn't been handed", () => {
    // a0 used, a1 live and unused, a2 not published yet.
    mount(<ApprovedEditor config={{ ...EMPTY_CONFIG, approved }} clientName={() => null} use={{ a0: { count: 2, lastAt: new Date().toISOString() } }} liveIds={new Set(["a0", "a1"])} />);
    expect(rows()).toHaveLength(3);
    act(() => (document.body.querySelector('[aria-label="Show"] button:nth-child(2)') as HTMLButtonElement).click());
    expect(rows()).toEqual([expect.stringContaining("Q1?")]);
  });

  it("isn't offered before anything is published", () => {
    mount(<ApprovedEditor config={{ ...EMPTY_CONFIG, approved }} clientName={() => null} liveIds={null} />);
    expect(document.body.querySelector('[aria-label="Show"]')).toBeNull();
  });
});

describe("vocabulary name clashes (§322)", () => {
  it("warns on the row whose other name belongs to another term", () => {
    const vocabulary = [
      { id: "v1", term: "SOW", meaning: "Statement of work", aliases: ["brief"] },
      { id: "v2", term: "Brief", meaning: "What the client asked for", aliases: [] },
    ];
    mount(<VocabularyEditor config={{ ...EMPTY_CONFIG, vocabulary }} />);
    expect(rows()[0]).toContain("“brief” is also a name for Brief");
    expect(rows()[1]).not.toContain("also a name");
  });
});
