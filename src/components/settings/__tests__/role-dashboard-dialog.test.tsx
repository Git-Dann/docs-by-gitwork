// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A role's dashboard on Settings → Roles (§381): start from Foundry's default for the role,
 * take blocks off, put them back, move them, and save the order it shows.
 */

const saved = vi.hoisted(() => ({ calls: [] as Array<{ key: string; layout: unknown }> }));
vi.mock("@/lib/api", () => ({
  updateRoleDashboard: vi.fn(async (key: string, layout: unknown) => {
    saved.calls.push({ key, layout });
    return { layout };
  }),
}));

import { RoleDashboardDialog } from "@/components/settings/role-dashboard-dialog";
import { PEOPLE_OPS_PERMISSIONS } from "@/types/auth";
import type { WorkspaceRoleRow } from "@/lib/api";

const hrRole = { key: "STAFF", label: "HR", description: "", level: "STAFF", builtIn: true, archived: false } as WorkspaceRoleRow;

let root: Root;
let host: HTMLDivElement;
const onSaved = vi.fn(async () => {});

function render(current: Parameters<typeof RoleDashboardDialog>[0]["current"] = null) {
  act(() => {
    root.render(
      <RoleDashboardDialog role={hrRole} permissions={PEOPLE_OPS_PERMISSIONS} current={current} onClose={() => {}} onSaved={onSaved} />,
    );
  });
}

const shown = () =>
  [...document.querySelectorAll('[aria-labelledby="dash-shown"] li p.font-medium')].map((p) => p.textContent);
const click = (label: string) => {
  const el = document.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement | null;
  if (!el) throw new Error(`no button "${label}"`);
  act(() => el.click());
};
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

beforeEach(() => {
  saved.calls.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a role's dashboard", () => {
  it("opens on Foundry's HR dashboard for an HR role, and can't save it unchanged", () => {
    render();
    expect(shown().slice(0, 6)).toEqual(["Today's figures", "Needs you", "On your desk", "HR", "Team leave", "Expenses"]);
    expect(button("Save").disabled).toBe(true);
    // Nothing saved yet, so there's no default to go back to.
    expect(button("Use Foundry’s dashboard")).toBeUndefined();
  });

  it("takes a block off, moves another, and saves the new order", async () => {
    render();
    click("Take Needs you off");
    click("Move Expenses up");
    expect(shown().slice(0, 5)).toEqual(["Today's figures", "On your desk", "HR", "Expenses", "Team leave"]);
    expect(button("Save").disabled).toBe(false);
    await act(async () => button("Save").click());
    expect(saved.calls).toHaveLength(1);
    const layout = saved.calls[0].layout as { blocks: string[]; tabs: boolean };
    expect(saved.calls[0].key).toBe("STAFF");
    expect(layout.blocks.slice(0, 5)).toEqual(["today", "desk", "hr", "expenses", "team-leave"]);
    expect(layout.blocks).not.toContain("needs-you");
    expect(layout.tabs).toBe(false);
    expect(onSaved).toHaveBeenCalled();
  });

  it("keeps Today's figures first, and says when the role can't see a block", () => {
    render({ blocks: ["today", "standups"], tabs: false });
    expect(document.querySelector('[aria-label="Move Today\'s figures up"]')).toBeNull();
    expect(document.body.textContent).toContain("This role can't see it yet. Give it that under Access on the role");
  });

  it("puts a saved role back on Foundry's dashboard", async () => {
    render({ blocks: ["today", "hr"], tabs: true });
    await act(async () => button("Use Foundry’s dashboard").click());
    expect(saved.calls[0]).toEqual({ key: "STAFF", layout: null });
  });

  it("locks a block on, and drops the lock when the block comes off (§382)", async () => {
    render({ blocks: ["today", "needs-you", "hr", "expenses"], tabs: false });
    click("Lock Needs you on");
    click("Lock HR on");
    click("Take HR off");
    await act(async () => button("Save").click());
    expect(saved.calls[0].layout).toEqual({ blocks: ["today", "needs-you", "expenses"], tabs: false, locked: ["needs-you"] });
  });

  it("opens with the role's locks, and can't save a saved layout unchanged", () => {
    render({ blocks: ["today", "needs-you"], tabs: false, locked: ["needs-you"] });
    expect(document.querySelector('[aria-label="Unlock Needs you"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Save").disabled).toBe(true);
  });
});
