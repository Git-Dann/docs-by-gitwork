// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RulesEditor, TestDialog } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG, type TuningConfig } from "@/lib/dispatch/tuning-config";

/** A contradictory test (§323) and your own rules (§325). */

const t = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));
vi.mock("@/components/settings/knowledge-library", () => ({ ClientSelect: () => null }));
vi.mock("@/lib/api", () => ({ apiFetch: t.apiFetch }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let qc = new QueryClient();
afterEach(() => {
  host?.remove();
  host = null;
  vi.clearAllMocks();
});

function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  qc = new QueryClient();
  act(() => createRoot(host!).render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>));
}

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe("a test that could never pass (§323)", () => {
  it("won't save a phrase in both lists, and says why", () => {
    mount(<TestDialog test={null} initial={{ question: "What is our day rate?", clientId: null, mustInclude: ["£650"] }} onClose={() => {}} />);
    const [, mustNot] = [...document.body.querySelectorAll("input")] as HTMLInputElement[];
    type(mustNot, "£650");
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("“£650” can't be in both lists");
    expect(button("Save")?.disabled).toBe(true);
    type(mustNot, "I don't know");
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
    expect(button("Save")?.disabled).toBe(false);
  });
});

describe("your own rules (§325)", () => {
  const withRules = (custom: string[]): TuningConfig => ({ ...EMPTY_CONFIG, rules: { ...EMPTY_CONFIG.rules, custom } });

  function render(custom: string[]) {
    t.apiFetch.mockImplementation(async (_url: string, init: { body: string }) => ({ draft: JSON.parse(init.body).config }));
    mount(<RulesEditor config={withRules(custom)} />);
    qc.setQueryData(["dispatch-tuning-config"], { draft: withRules(custom) });
  }
  const savedRules = () => JSON.parse(t.apiFetch.mock.calls.at(-1)![1].body).config.rules.custom;

  it("won't add a rule that's already there, case ignored", () => {
    render(["Quote prices without VAT"]);
    type(document.body.querySelector('input[aria-label="A new rule"]') as HTMLInputElement, "quote prices without vat ");
    expect(document.body.textContent).toContain("That rule is already there.");
    expect(button("Add")?.disabled).toBe(true);
  });

  it("takes out only the row asked for when two say the same", async () => {
    render(["Be brief", "Be brief", "Use first names"]);
    await act(async () => (document.body.querySelector('[aria-label="Delete rule 2"]') as HTMLButtonElement).click());
    expect(savedRules()).toEqual(["Be brief", "Use first names"]);
  });

  it("edits a rule in place", async () => {
    render(["Be brief", "Use first names"]);
    act(() => (document.body.querySelector('[aria-label="Edit rule 2"]') as HTMLButtonElement).click());
    type(document.body.querySelector('input[aria-label="Rule 2"]') as HTMLInputElement, "Use first names, never surnames");
    await act(async () => button("Save")!.click());
    expect(savedRules()).toEqual(["Be brief", "Use first names, never surnames"]);
  });
});
