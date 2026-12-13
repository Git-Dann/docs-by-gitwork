// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { SHORTCUTS } from "./tools";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("ShortcutsDialog (§335)", () => {
  it("lists every shortcut when open, and nothing when closed", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<ShortcutsDialog open={false} onClose={() => {}} />));
    expect(document.body.textContent).not.toContain("Keyboard shortcuts");
    act(() => root.render(<ShortcutsDialog open onClose={() => {}} />));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Keyboard shortcuts");
    for (const s of SHORTCUTS) {
      expect(text).toContain(s.keys);
      expect(text).toContain(s.does);
    }
    act(() => root.unmount());
  });
});
