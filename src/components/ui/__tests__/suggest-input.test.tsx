// @vitest-environment jsdom
/** The house suggestion list that replaced <datalist> (§217). */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matchSuggestions, SuggestInput } from "@/components/ui/suggest-input";

describe("matchSuggestions", () => {
  it("everything before anything is typed; then what contains it, any case, the exact value left out", () => {
    const s = ["Rounds", "Bag", "Round history", "Bag"];
    expect(matchSuggestions(s, "Bag", false)).toEqual(["Rounds", "Bag", "Round history"]);
    expect(matchSuggestions(s, "round", true)).toEqual(["Rounds", "Round history"]);
    expect(matchSuggestions(s, "bag", true)).toEqual([]);
    expect(matchSuggestions(s, "  ", true)).toEqual(["Rounds", "Bag", "Round history"]);
  });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function mount(onKeyDown = vi.fn(), onPick = vi.fn()) {
  function Harness() {
    const [v, setV] = useState("");
    return <SuggestInput aria-label="Area" value={v} onValueChange={setV} onPick={(x) => { setV(x); onPick(x); }} onKeyDown={onKeyDown} suggestions={["Rounds", "Bag", "Leaderboards"]} />;
  }
  act(() => root.render(<Harness />));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Area"]')!;
  act(() => input.focus());
  return input;
}
const key = (el: HTMLElement, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

describe("SuggestInput", () => {
  it("opens on focus, in <body>, outside the input's parent so nothing clips it", () => {
    mount();
    const list = document.querySelector("[data-suggest-list]")!;
    expect(list.parentElement).toBe(document.body);
    expect(Array.from(list.querySelectorAll("[role=option]")).map((o) => o.textContent)).toEqual(["Rounds", "Bag", "Leaderboards"]);
  });

  it("↓ then Enter picks, and the caller's Enter isn't also run", () => {
    const onKeyDown = vi.fn();
    const onPick = vi.fn();
    const input = mount(onKeyDown, onPick);
    key(input, "ArrowDown");
    key(input, "ArrowDown");
    key(input, "Enter");
    expect(onPick).toHaveBeenCalledWith("Bag");
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it("Enter with nothing highlighted is the caller's (a cell saves what was typed)", () => {
    const onKeyDown = vi.fn();
    const input = mount(onKeyDown);
    key(input, "Enter");
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("the first Escape only closes the list; the second reaches the caller", () => {
    const onKeyDown = vi.fn();
    const input = mount(onKeyDown);
    key(input, "Escape");
    expect(document.querySelector("[data-suggest-list]")).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();
    key(input, "Escape");
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });
});
