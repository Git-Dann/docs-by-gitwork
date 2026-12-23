// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const error = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ error }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => api }));

import { useAutosave } from "../autosave";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ value, ready }: { value: unknown; ready: boolean }) {
  useAutosave("k", value, ready);
  return null;
}

describe("useAutosave (§469)", () => {
  let root: Root;
  const show = (value: unknown, ready = true) => act(async () => root.render(<Probe value={value} ready={ready} />));

  beforeEach(() => {
    window.localStorage.clear();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    error.mockClear();
  });

  it("keeps the design once it has loaded, and not before", async () => {
    await show({ a: 1 }, false);
    expect(window.localStorage.getItem("k")).toBeNull();
    await show({ a: 1 });
    expect(window.localStorage.getItem("k")).toBe('{"a":1}');
  });

  it("says once when the browser can't keep it, not on every change", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await show(1);
    await show(2);
    await show(3);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
