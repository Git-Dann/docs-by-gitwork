// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreviewDialog } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG, type TuningConfig } from "@/lib/dispatch/tuning-config";

/** Tuning → Preview (§310): what the draft tells Dispatch, and which approved answers a question brings in. */

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

function render(config: TuningConfig) {
  host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<PreviewDialog open onClose={() => {}} config={config} clientName={(id) => (id === "acme" ? "Acme" : null)} />));
  return root;
}

function type(value: string) {
  const input = document.body.querySelector("input") as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the tuning preview (§310)", () => {
  it("says there's nothing yet on an empty draft", () => {
    render(EMPTY_CONFIG);
    expect(document.body.textContent).toContain("Nothing yet.");
  });

  it("shows the block Dispatch is given, and the approved answers a question matches", () => {
    render({
      ...EMPTY_CONFIG,
      vocabulary: [{ id: "v", term: "SOW", meaning: "Statement of work", aliases: ["statement of work"] }],
      rules: { ...EMPTY_CONFIG.rules, british: true },
      approved: [
        { id: "1", question: "What's in the SOW for Acme?", answer: "Phase one.", clientId: "acme" },
        { id: "2", question: "What is our day rate?", answer: "£650.", clientId: null },
      ],
    });
    const pre = document.body.querySelector("pre")!.textContent!;
    expect(pre).toContain("<vocabulary>");
    expect(pre).toContain("SOW (also: statement of work): Statement of work");
    expect(pre).toContain("<answer_rules>");

    type("what's in the statement of work for acme");
    expect(document.body.textContent).toContain("What's in the SOW for Acme?");
    expect(document.body.textContent).toContain("Acme");
    expect(document.body.textContent).not.toContain("What is our day rate?");

    type("when is the release");
    expect(document.body.textContent).toContain("No approved answer matches.");
  });
});
