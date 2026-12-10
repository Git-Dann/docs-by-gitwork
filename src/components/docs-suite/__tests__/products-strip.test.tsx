// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Driving the real component in a real DOM, because both bugs here were behavioural and both
 * looked fine in the source.
 *
 *  · `busy` was set before the create and cleared only in the `catch`. On SUCCESS it stayed set,
 *    and `busy` disables every card — so once you had made one document, the other create-cards
 *    were dead. "We navigate away anyway" was the assumption, and client navigation keeps this
 *    component's state, so it was wrong.
 *  · The Blocks card was a link to `?product=blocks`, a query nothing reads, so clicking it
 *    navigated to the page you were already on.
 *
 * Neither is visible to `tsc`, and neither would fail a render-only assertion.
 */

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const createProposal = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createProposal: (...args: unknown[]) => createProposal(...args),
}));

const { DocsProductsStrip } = await import("@/components/docs-suite/products-strip");

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.clearAllMocks();
});

function render(props: { onOpenWizard?: () => void } = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<DocsProductsStrip {...props} />));
  return host;
}

/** The card for a product, addressed the way a person would: by the name on it. */
function card(container: HTMLElement, name: string): HTMLElement {
  const found = [...container.querySelectorAll("button, a")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!found) throw new Error(`No card for ${name}`);
  return found as HTMLElement;
}

describe("creating a document", () => {
  it("leaves the other cards usable afterwards", async () => {
    createProposal.mockResolvedValue({ proposal: { id: "doc_1" } });
    const container = render();

    await act(async () => {
      card(container, "Press").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(push).toHaveBeenCalledWith("/app/docs/press/doc_1");
    // The regression: this was `true`, so the OTHER card could not be clicked until a full
    // reload. Grid was the other card until §247; Blocks carries the assertion now.
    expect((card(container, "Blocks") as HTMLButtonElement).disabled).toBe(false);
  });

  it("re-enables the cards after a failure, and says what went wrong", async () => {
    createProposal.mockRejectedValue(new Error("Nope"));
    const container = render();

    await act(async () => {
      card(container, "Press").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Nope");
    expect((card(container, "Press") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("each card says what clicking it does", () => {
  it("carries an action, not just a description", async () => {
    // They read as a row of descriptions until you notice they are buttons (§210). Three cards
    // until §247 parked Grid; two now.
    const container = render();

    for (const [name, cta] of [
      ["Press", "New Press document"],
      ["Blocks", "Choose a template"],
    ] as const) {
      expect(card(container, name).textContent, `${name} has no call to action`).toContain(cta);
    }
  });

  it("puts no button inside the card button", async () => {
    // The card itself is the control. A nested <button> is invalid HTML and unreachable by
    // keyboard, so the call to action has to be a span that only looks like one.
    const container = render();

    expect(card(container, "Press").querySelectorAll("button").length).toBe(0);
  });

  it("says which product a new document lands in", async () => {
    const container = render();

    expect(card(container, "Press").textContent).toContain("Default");
    expect(card(container, "Blocks").textContent).not.toContain("Default");
  });
});

describe("the Blocks card", () => {
  it("opens the New Document wizard instead of navigating nowhere", async () => {
    const onOpenWizard = vi.fn();
    const container = render({ onOpenWizard });

    await act(async () => {
      card(container, "Blocks").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onOpenWizard).toHaveBeenCalledTimes(1);
    // And it is no longer a link to a query string nobody reads.
    expect(card(container, "Blocks").tagName).toBe("BUTTON");
  });
});
