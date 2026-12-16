// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Settings → Roles, simplified (§383): one row per role holding its Access, Dashboard and Edit;
 * Who HR looks after is a line under the roles that confirms in place, not a toast; the
 * side-by-side table and the fixed rules are there on request.
 */

const api = vi.hoisted(() => ({
  matrixSaves: [] as unknown[],
  roleSaves: [] as Array<{ key: string; body: unknown }>,
  coverage: [] as boolean[],
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("@/lib/api", async () => {
  const { DEFAULT_ROLE_PERMISSIONS } = await import("@/types/auth");
  const matrix = {
    ADMIN: [...DEFAULT_ROLE_PERMISSIONS.ADMIN],
    STAFF: [...DEFAULT_ROLE_PERMISSIONS.STAFF],
    DEVELOPER: [...DEFAULT_ROLE_PERMISSIONS.DEVELOPER],
    GUEST: [],
  };
  return {
    getRolePermissions: vi.fn(async () => ({ matrix })),
    updateRolePermissions: vi.fn(async (m: unknown) => {
      api.matrixSaves.push(m);
      return { matrix: m };
    }),
    updateWorkspaceRole: vi.fn(async (key: string, body: unknown) => {
      api.roleSaves.push({ key, body });
      return {};
    }),
    createWorkspaceRole: vi.fn(),
    updateRoleDashboard: vi.fn(),
    getHrCoverage: vi.fn(async () => ({
      everyone: true,
      employees: [
        { id: "u1", name: "Dan" },
        { id: "u2", name: "Siân" },
      ],
    })),
    updateHrCoverage: vi.fn(async (everyone: boolean) => {
      api.coverage.push(everyone);
      return { everyone };
    }),
  };
});
// One stable object, as React Query hands back: a fresh array each render would loop the page's
// "start the columns from the server's list" effect.
const rolesData = vi.hoisted(() => ({
  roles: [
    { key: "SUPER_ADMIN", label: "Super Admin", description: "Everything.", level: "SUPER_ADMIN", builtIn: true, archived: false, members: 2 },
    { key: "ADMIN", label: "Admin", description: "Runs the business.", level: "ADMIN", builtIn: true, archived: false, members: 5 },
    { key: "STAFF", label: "HR", description: "People and office.", level: "STAFF", builtIn: true, archived: false, members: 1, defaultLabel: "Staff" },
    { key: "DEVELOPER", label: "Team", description: "Delivery.", level: "DEVELOPER", builtIn: true, archived: false, members: 19 },
    { key: "GUEST", label: "Guest", description: "", level: "GUEST", builtIn: true, archived: false, members: 0 },
    { key: "c_ops", label: "Ops", description: "", level: "STAFF", builtIn: false, archived: false, members: 0, permissions: ["clients"] },
  ],
  dashboards: {},
}));
vi.mock("@/hooks/use-workspace-roles", () => ({
  WORKSPACE_ROLES_KEY: ["workspace-roles"],
  useWorkspaceRoles: () => rolesData,
}));

import { RolesSection } from "@/components/settings/roles-section";
import { DEFAULT_ROLE_PERMISSIONS } from "@/types/auth";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => {});
}

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <RolesSection />
      </QueryClientProvider>,
    );
  });
  await flush();
}

const byLabel = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;

beforeEach(() => {
  api.matrixSaves.length = 0;
  api.roleSaves.length = 0;
  api.coverage.length = 0;
  toast.success.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Settings → Roles", () => {
  it("lists one row per role with its own Access, Dashboard and Edit, and no Guest", async () => {
    await render();
    const rows = [...document.querySelectorAll("[data-role-row]")].map((r) => r.getAttribute("data-role-row"));
    expect(rows).toEqual(["SUPER_ADMIN", "ADMIN", "STAFF", "DEVELOPER", "c_ops"]);
    expect(byLabel("What Super Admin can do")).toBeNull();
    for (const label of ["Admin", "HR", "Team", "Ops"]) {
      expect(byLabel(`What ${label} can do`), label).not.toBeNull();
      expect(byLabel(`${label}'s dashboard`), label).not.toBeNull();
      expect(byLabel(`Edit ${label}`), label).not.toBeNull();
    }
    const hr = document.querySelector('[data-role-row="STAFF"]')!.textContent!;
    expect(hr).toContain("1 person");
    expect(hr).toContain("was Staff");
  });

  it("opens without the big table or the fixed rules, and shows them on request", async () => {
    await render();
    expect(document.getElementById("roles-compare")).toBeNull();
    expect(document.getElementById("roles-fixed")).toBeNull();
    act(() => button("Compare all roles")!.click());
    expect(document.getElementById("roles-compare")).not.toBeNull();
    act(() => button("What roles don’t control")!.click());
    expect(document.getElementById("roles-fixed")!.textContent).toContain("Platform admins only");
  });

  it("saves one role from its Access dialog, and only that role", async () => {
    await render();
    act(() => byLabel("What HR can do")!.click());
    const dialog = document.querySelector("[data-role-access]")!;
    expect(dialog.textContent).toContain("What HR can do");
    const save = button("Save")!;
    expect(save.disabled).toBe(true);

    // Find a permission HR has, and switch it off.
    const search = document.querySelector('input[placeholder^="Find a permission"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(search, "rates");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.checked && !b.disabled)!;
    act(() => box.click());
    expect(button("Save")!.disabled).toBe(false);
    await act(async () => button("Save")!.click());
    await flush();

    expect(api.matrixSaves).toHaveLength(1);
    const sent = api.matrixSaves[0] as Record<string, string[]>;
    expect(sent.STAFF.length).toBe(DEFAULT_ROLE_PERMISSIONS.STAFF.length - 1);
    // The other roles go up as they were.
    expect(sent.ADMIN).toEqual([...DEFAULT_ROLE_PERMISSIONS.ADMIN]);
    expect(document.querySelector("[data-role-access]")).toBeNull();
  });

  it("saves a business's own role to itself, and never offers per-person permissions", async () => {
    await render();
    act(() => byLabel("What Ops can do")!.click());
    expect(button("Use Foundry’s defaults")).toBeUndefined();
    const search = document.querySelector('input[placeholder^="Find a permission"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(search, "expenses");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelector("[data-role-access]")!.parentElement!.textContent).toContain("Given per person, on Members");
  });

  it("changes who HR looks after in place, without a toast", async () => {
    await render();
    const line = document.querySelector("[data-hr-coverage]")!;
    expect(line.textContent).toContain("HR looks after");
    const employees = [...line.querySelectorAll("button")].find((b) => b.textContent === "Employees")!;
    await act(async () => employees.click());
    await flush();
    expect(api.coverage).toEqual([false]);
    expect(line.textContent).toContain("Saved");
    expect(line.textContent).toContain("Employees and directors");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("names who counts as an employee under Employees, with a way to change it (§387)", async () => {
    await render();
    // On Everyone, the names would be beside the point.
    expect(document.querySelector("[data-hr-employees]")).toBeNull();
    const line = document.querySelector("[data-hr-coverage]")!;
    const employees = [...line.querySelectorAll("button")].find((b) => b.textContent === "Employees")!;
    await act(async () => employees.click());
    await flush();
    const list = document.querySelector("[data-hr-employees]")!;
    expect(list.textContent).toContain("2 employees: Dan, Siân.");
    expect(list.querySelector("a")!.getAttribute("href")).toBe("/app/staff");
  });

  it("picks a product from the rail, and turns a whole product on or off (§389)", async () => {
    await render();
    act(() => byLabel("What HR can do")!.click());
    const rail = document.querySelector('nav[aria-label="Products"]')!;
    const staff = [...rail.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Staff"))!;
    act(() => staff.click());
    expect(staff.getAttribute("aria-current")).toBe("true");
    const pane = document.querySelector("[data-role-access]")!.parentElement!;
    expect(pane.querySelector("h3")!.textContent).toContain("Staff");
    const all = (button("Turn all on") ?? button("Turn all off"))!;
    expect(all).toBeDefined();
    act(() => all.click());
    expect(button("Save")!.disabled).toBe(false);
  });

  it("shows a role as it stands beside its fields, with a way to its Access (§389)", async () => {
    await render();
    act(() => byLabel("Edit Admin")!.click());
    const summary = document.querySelector("aside")!;
    expect(summary.textContent).toContain("Admin");
    expect(summary.textContent).toMatch(/\d+ of \d+ on/);
    act(() => button("Change what it can do")!.click());
    expect(document.querySelector("[data-role-access]")!.textContent).toContain("What Admin can do");
  });

  it("never offers Super Admin's access to change (§389)", async () => {
    await render();
    act(() => byLabel("Edit Super Admin")!.click());
    expect(document.querySelector("aside")!.textContent).toContain("Everything, always");
    expect(button("Change what it can do")).toBeUndefined();
  });
});
