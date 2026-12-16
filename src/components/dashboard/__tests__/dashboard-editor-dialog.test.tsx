// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardEditorDialog } from "@/components/dashboard/dashboard-editor-dialog";
import { sameLayout, type HqLayout } from "@/lib/hq-layout";

/**
 * A person's own dashboard (§382): what the role locks on stays on, what the role has gained
 * since is marked New, and Save sends their arrangement.
 */

let root: Root;
let host: HTMLDivElement;
const onSave = vi.fn(async (draft: HqLayout) => void draft);

const start: HqLayout = { blocks: ["today", "needs-you", "hr"], tabs: false };

function render() {
  act(() => {
    root.render(
      <DashboardEditorDialog
        title="Your dashboard"
        intro="Arrange HQ."
        start={start}
        offered={["today", "needs-you", "desk", "hr", "expenses"]}
        lockMode="respect"
        lockedByRole={["needs-you"]}
        fresh={["expenses"]}
        isUnchanged={(d) => sameLayout(start, d)}
        onSave={onSave}
        onClose={() => {}}
      />,
    );
  });
}
const byLabel = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement | null;
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

beforeEach(() => {
  onSave.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("your own dashboard", () => {
  it("can't take off what the role keeps on, and offers no locks of its own", () => {
    render();
    expect(byLabel("Needs you is kept on by your role")?.disabled).toBe(true);
    expect(byLabel("Take HR off")?.disabled).toBe(false);
    expect(byLabel("Lock HR on")).toBeNull();
    expect(document.body.textContent).toContain("Your role keeps this on.");
  });

  it("marks what the role gained as New, and saves it once added", async () => {
    render();
    const row = document.querySelector('[aria-labelledby="dash-hidden"] [data-dash-block="expenses"]');
    expect(row?.textContent).toContain("New");
    expect(button("Save").disabled).toBe(true);
    act(() => (row!.querySelector("button") as HTMLButtonElement).click());
    act(() => byLabel("Take HR off")!.click());
    await act(async () => button("Save").click());
    expect(onSave).toHaveBeenCalledWith({ blocks: ["today", "needs-you", "expenses"], tabs: false });
  });
});
