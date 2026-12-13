// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovedEditor } from "@/components/settings/tuning-editors";
import { EMPTY_CONFIG } from "@/lib/dispatch/tuning-config";

/** Approved answers → Make a test (§315): the dialog opens on the answer's question, client and facts. */

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), undo: vi.fn() }) }));
vi.mock("@/components/settings/knowledge-library", () => ({ ClientSelect: ({ value }: { value: string | null }) => <span data-client={value ?? ""} /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

describe("making a test from an approved answer (§315)", () => {
  it("prefills the question, the client and the facts to check for", async () => {
    const config = { ...EMPTY_CONFIG, approved: [{ id: "a1", question: "What is our day rate?", answer: "It's £650 a day, 10% off over 12 weeks.", clientId: "acme" }] };
    host = document.createElement("div");
    document.body.appendChild(host);
    act(() =>
      createRoot(host!).render(
        <QueryClientProvider client={new QueryClient()}>
          <ApprovedEditor config={config} clientName={() => "Acme"} liveIds={null} />
        </QueryClientProvider>,
      ),
    );
    await act(async () => (document.body.querySelector('[aria-label="Make a test from What is our day rate?"]') as HTMLButtonElement).click());
    const values = [...document.body.querySelectorAll("textarea, input")].map((e) => (e as HTMLInputElement).value);
    expect(values).toContain("What is our day rate?");
    expect(values).toContain("£650, 10%, 12 weeks");
    expect(document.body.querySelector("[data-client]")?.getAttribute("data-client")).toBe("acme");
  });
});
