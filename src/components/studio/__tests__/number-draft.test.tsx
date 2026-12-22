// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { FieldInput, NumberInput, commitNumberDraft, liveNumberDraft } from "../studio-ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("commitNumberDraft", () => {
  it("clamps a typed number into range", () => {
    expect(commitNumberDraft("2", 8, 200)).toBe(8);
    expect(commitNumberDraft("24", 8, 200)).toBe(24);
    expect(commitNumberDraft("900", 8, 200)).toBe(200);
  });
  it("keeps the old value for an empty or unreadable field", () => {
    expect(commitNumberDraft("", 8, 200)).toBeNull();
    expect(commitNumberDraft("  ", 8, 200)).toBeNull();
    expect(commitNumberDraft("abc", 8, 200)).toBeNull();
  });
  it("rounds when asked", () => {
    expect(commitNumberDraft("1080.6", 100, 5000, { round: true })).toBe(1081);
  });
});

describe("liveNumberDraft", () => {
  it("only passes values already in range", () => {
    expect(liveNumberDraft("2", 8, 200)).toBeNull();
    expect(liveNumberDraft("24", 8, 200)).toBe(24);
    expect(liveNumberDraft("", 8, 200)).toBeNull();
  });
});

// React tracks an input's value itself, so a test has to go through the native setter.
function typeInto(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return host.querySelector("input") as HTMLInputElement;
}

describe("FieldInput typing", () => {
  it("typing 24 into a min-8 field gives 24, not 84", () => {
    const seen: number[] = [];
    const input = mount(<FieldInput value={40} onChange={(n) => seen.push(n)} min={8} max={200} />);
    act(() => input.focus());
    typeInto(input, "2");
    expect(seen).toEqual([]); // 2 is below the minimum: not clamped mid-typing
    expect(input.value).toBe("2");
    typeInto(input, "24");
    expect(seen).toEqual([24]);
  });

  it("an emptied field keeps its value on blur, and a too-small one clamps on blur", () => {
    const seen: number[] = [];
    const input = mount(<FieldInput value={40} onChange={(n) => seen.push(n)} min={8} max={200} />);
    act(() => input.focus());
    typeInto(input, "");
    act(() => input.blur());
    expect(seen).toEqual([]);
    expect(input.value).toBe("40");
    act(() => input.focus());
    typeInto(input, "3");
    act(() => input.blur());
    expect(seen).toEqual([8]);
  });
});

describe("NumberInput typing", () => {
  it("can type 1080 with a minimum of 100", () => {
    const seen: number[] = [];
    const input = mount(<NumberInput value={500} onChange={(n) => seen.push(n)} />);
    act(() => input.focus());
    for (const t of ["1", "10", "108", "1080"]) typeInto(input, t);
    expect(seen).toEqual([108, 1080]);
    expect(input.value).toBe("1080");
  });
});

// §430: the Slider's readout box clamped on every keystroke, so typing 48 into a min-24 slider
// went 24 → 248 → the max. It now holds the text while focused and clamps on blur or Enter.
describe("Slider readout typing", () => {
  it("typing 48 into a min-24 slider gives 48", async () => {
    const { Slider } = await import("../controls");
    const seen: number[] = [];
    const input = mount(
      <Slider label="Size" value={60} min={24} max={160} step={1} onChange={(n) => seen.push(n)} />,
    );
    act(() => input.focus());
    typeInto(input, "4");
    expect(seen).toEqual([]);
    expect(input.value).toBe("4");
    typeInto(input, "48");
    expect(seen).toEqual([48]);
  });

  it("an out-of-range value clamps on Enter, and an emptied box keeps the value", async () => {
    const { Slider } = await import("../controls");
    const seen: number[] = [];
    const input = mount(
      <Slider label="Size" value={60} min={24} max={160} step={1} onChange={(n) => seen.push(n)} />,
    );
    act(() => input.focus());
    typeInto(input, "900");
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(seen).toEqual([160]);
    act(() => input.focus());
    typeInto(input, "");
    act(() => input.blur());
    expect(seen).toEqual([160]);
    expect(input.value).toBe("60");
  });
});
