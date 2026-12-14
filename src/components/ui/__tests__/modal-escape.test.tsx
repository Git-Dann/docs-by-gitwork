// @vitest-environment jsdom
/**
 * Escape closes a dialog even when something else on the page has already prevented it (§344):
 * Press's editor prevents every Escape on `document`, and honouring that left Share, Sign and
 * Check over Press unable to close by keyboard.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { Modal } from "@/components/ui/modal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Modal and Escape", () => {
  it("closes on an Escape another listener prevented", async () => {
    const onClose = vi.fn();
    const preventAll = (e: KeyboardEvent) => e.key === "Escape" && e.preventDefault();
    // Registered first, as an editor mounted before the dialog would be.
    document.addEventListener("keydown", preventAll);
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => root.render(<Modal open onClose={onClose} title="T"><button>x</button></Modal>));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", preventAll);
    await act(async () => root.unmount());
  });
});
