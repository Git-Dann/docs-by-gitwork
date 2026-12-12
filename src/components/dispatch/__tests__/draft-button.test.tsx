/**
 * "Draft with Dispatch" only shows when it can help (Dan, Dec 2026: "it doesn't get in the way").
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

let available = true;
vi.mock("@/hooks/use-dispatch", () => ({
  useDispatchAvailable: () => available,
  useDispatchDraft: () => ({ mutateAsync: async () => ({ kind: "not_enough", reason: "" }), isPending: false }),
}));
import { DraftButton, WELL_WRITTEN_CHARS, useFieldDraft } from "../draft-with-dispatch";

function Harness({ text, ready }: { text?: string; ready: boolean }) {
  const state = useFieldDraft(() => ({ field: "description", taskId: "t1" }));
  return <DraftButton state={state} text={text} ready={ready} from={["the card it delivers", "the client's code"]} />;
}

let root: Root;
let host: HTMLDivElement;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  available = true;
});
function render(el: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(el));
  return host.querySelector("button");
}

describe("DraftButton", () => {
  it("shows when Dispatch has something to go on, and says what", () => {
    const b = render(<Harness ready />);
    expect(b?.textContent).toContain("Draft with Dispatch");
    expect(b?.title).toBe("Dispatch drafts this from the card it delivers and the client's code");
  });

  it("offers to improve a short field", () => {
    expect(render(<Harness ready text="Imported from Forge #256." />)?.textContent).toContain("Improve with Dispatch");
  });

  it("renders nothing with only a title to go on", () => {
    expect(render(<Harness ready={false} />)).toBeNull();
  });

  it("renders nothing once the field is properly written", () => {
    expect(render(<Harness ready text={"x".repeat(WELL_WRITTEN_CHARS)} />)).toBeNull();
  });

  it("renders nothing for someone without Dispatch", () => {
    available = false;
    expect(render(<Harness ready />)).toBeNull();
  });
});
