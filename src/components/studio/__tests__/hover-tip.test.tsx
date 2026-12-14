// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IconBtn } from "../studio-ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("IconBtn hover label", () => {
  it("shows its label on hover and focus, outside the panel, and hides it again", () => {
    const host = document.createElement("div");
    host.style.overflow = "hidden";
    document.body.appendChild(host);
    const root = createRoot(host);
    const click = vi.fn();
    act(() => root.render(<IconBtn aria="Bring to front" onClick={click}>x</IconBtn>));
    const btn = host.querySelector("button")!;
    expect(btn.getAttribute("aria-label")).toBe("Bring to front");
    expect(btn.hasAttribute("title")).toBe(false);
    expect(document.querySelector("[role=tooltip]")).toBeNull();

    act(() => {
      // React listens for pointerenter through pointerover/pointerout pairs.
      btn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    });
    let tip = document.querySelector("[role=tooltip]");
    expect(tip?.textContent).toBe("Bring to front");
    // Portalled to <body>, so a clipping panel cannot hide it.
    expect(host.contains(tip)).toBe(false);

    act(() => btn.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    expect(document.querySelector("[role=tooltip]")).toBeNull();

    act(() => btn.focus());
    tip = document.querySelector("[role=tooltip]");
    expect(tip?.textContent).toBe("Bring to front");
    act(() => btn.blur());
    expect(document.querySelector("[role=tooltip]")).toBeNull();
    act(() => root.unmount());
  });
});
