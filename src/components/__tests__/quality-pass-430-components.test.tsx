// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAmountDraft } from "@/components/money/record-deal-dialog";
import { WikiPageEditor } from "@/components/clients/wiki/wiki-page-editor";
import { MentionInput } from "@/components/tasks/mention-input";

/**
 * §430 component fixes: a deal amount keeps "1250." and "0" while typing; a wiki page edit still
 * inside its 2.5s auto-save window is saved when the editor unmounts (switching section); and
 * Escape in an open @-list doesn't reach a document-level Escape-to-close listener.
 */

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function typeInto(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("parseAmountDraft", () => {
  it("keeps a trailing point and a zero as typed", () => {
    expect(parseAmountDraft("1250.")).toEqual({ draft: "1250.", amount: 1250 });
    expect(parseAmountDraft("0")).toEqual({ draft: "0", amount: 0 });
    expect(parseAmountDraft("0.5")).toEqual({ draft: "0.5", amount: 0.5 });
  });

  it("drops anything but digits and the first point", () => {
    expect(parseAmountDraft("£1,250.50")).toEqual({ draft: "1250.50", amount: 1250.5 });
    expect(parseAmountDraft("1.2.3")).toEqual({ draft: "1.23", amount: 1.23 });
    expect(parseAmountDraft(".")).toEqual({ draft: ".", amount: 0 });
    expect(parseAmountDraft("")).toEqual({ draft: "", amount: 0 });
  });
});

describe("WikiPageEditor", () => {
  it("saves an unsaved edit when it unmounts, instead of dropping the auto-save", () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => {});
    act(() =>
      root.render(
        <WikiPageEditor section="dashboard" title="Overview" content="old" isNew={false} onSave={onSave} mode="edit" />,
      ),
    );
    const ta = host.querySelector("textarea")!;
    act(() => typeInto(ta, "new text"));
    act(() => vi.advanceTimersByTime(1000)); // still inside the 2.5s window
    expect(onSave).not.toHaveBeenCalled();

    act(() => root.render(<div />)); // the workspace re-keys the editor on a section switch
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("Overview", "new text");

    act(() => vi.advanceTimersByTime(5000)); // the cancelled timer doesn't save a second time
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("doesn't save on unmount when nothing changed", () => {
    const onSave = vi.fn(async () => {});
    act(() =>
      root.render(
        <WikiPageEditor section="dashboard" title="Overview" content="same" isNew={false} onSave={onSave} mode="edit" />,
      ),
    );
    act(() => root.render(<div />));
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("MentionInput", () => {
  it("closes the @-list on Escape without the Escape reaching the document", () => {
    const docEscape = vi.fn();
    const onKey = (e: KeyboardEvent) => {
      // Deliberately ignores defaultPrevented: the input must stop the event itself.
      if (e.key === "Escape") docEscape();
    };
    document.addEventListener("keydown", onKey);
    try {
      act(() =>
        root.render(
          <MentionInput
            value="@"
            onChange={() => {}}
            candidates={[{ id: "u1", name: "Ada Lovelace", email: "ada@example.com" }]}
          />,
        ),
      );
      const ta = host.querySelector("textarea")!;
      ta.setSelectionRange(1, 1);
      act(() => ta.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(host.querySelector('[role="listbox"]')).not.toBeNull();

      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => ta.dispatchEvent(esc));
      expect(host.querySelector('[role="listbox"]')).toBeNull();
      expect(docEscape).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", onKey);
    }
  });
});
