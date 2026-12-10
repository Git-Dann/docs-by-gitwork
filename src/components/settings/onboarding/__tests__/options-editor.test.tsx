// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OptionsEditor } from "@/components/settings/onboarding/options-editor";
import type { OnboardingFieldOption } from "@/types/onboarding";

/**
 * Launchpad's options box used to be a "one per line" textarea that rebuilt the list from
 * its trimmed, non-empty lines on every keystroke: a trailing space vanished as it was
 * typed and Enter could never start a new option. Both builders now share OptionsEditor.
 */

let host: HTMLDivElement;
let root: Root;
let latest: OnboardingFieldOption[] = [];

function Harness({ initial }: { initial: OnboardingFieldOption[] }) {
  const [options, setOptions] = useState(initial);
  latest = options;
  return <OptionsEditor options={options} onChange={setOptions} />;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("OptionsEditor", () => {
  it("keeps a trailing space while typing, and the option's id", () => {
    act(() => root.render(<Harness initial={[{ id: "small", label: "Small" }]} />));
    const input = host.querySelector("input")!;
    act(() => type(input, "Small "));
    expect(latest).toEqual([{ id: "small", label: "Small " }]);
    expect(input.value).toBe("Small ");
  });

  it("Enter adds a new option after the current one and focuses it", () => {
    act(() =>
      root.render(
        <Harness
          initial={[
            { id: "a", label: "A" },
            { id: "c", label: "C" },
          ]}
        />,
      ),
    );
    const first = host.querySelectorAll("input")[0];
    act(() => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(latest).toHaveLength(3);
    expect(latest[0].id).toBe("a");
    expect(latest[2].id).toBe("c");
    expect(latest[1].id).not.toBe("a");
    expect(document.activeElement).toBe(host.querySelectorAll("input")[1]);
  });
});
