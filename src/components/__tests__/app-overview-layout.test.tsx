// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * HQ draws a role's layout (§381). Every card is stubbed to a marker, so this checks which
 * blocks appear, in what order, and that the agency dashboard is unchanged for a Super Admin.
 */

const state = vi.hoisted(() => ({
  account: { role: "SUPER_ADMIN", permissions: [] as string[], name: "Dan", dashboard: null as unknown, myDashboard: null as unknown } as Record<string, unknown>,
  dashboards: {} as Record<string, unknown>,
}));

const marker = (name: string) => {
  const Marker = ({ index }: { index?: number }) => <div data-block={name} data-index={index} />;
  Marker.displayName = `Marker(${name})`;
  return Marker;
};

vi.mock("@/hooks/use-account", () => ({ useAccount: () => ({ isPending: false, data: state.account }) }));
vi.mock("@/hooks/use-proposals", () => ({ useClientList: () => ({ data: { clients: [] } }) }));
vi.mock("@/hooks/use-workspace-roles", () => ({ useWorkspaceRoles: () => ({ dashboards: state.dashboards }) }));
vi.mock("@/lib/view-as", () => ({ useViewAs: () => ({ viewAs: null, viewAsUser: null, effectivePermissions: null }) }));
vi.mock("next/dynamic", () => ({ default: () => marker("agentic") }));
vi.mock("@/components/dashboard/getting-started-card", () => ({ GettingStartedCard: () => null }));
vi.mock("@/components/dashboard/member-tour-card", () => ({ MemberTourCard: () => null }));
vi.mock("@/components/achievements/celebrate", () => ({ AchievementCelebrator: () => null }));
vi.mock("@/components/dashboard/hq-today-band", () => ({
  HqTodayBand: ({ access }: { access: Record<string, unknown> }) => <div data-block="today" data-access={JSON.stringify(access)} />,
}));
vi.mock("@/components/dashboard/needs-you-card", () => ({ NeedsYouCard: marker("needs-you") }));
vi.mock("@/components/dashboard/on-your-desk-card", () => ({
  OnYourDeskCard: (p: { index: number; canApproveLeave: boolean; canReviewExpenses: boolean }) => (
    <div data-block="desk" data-index={p.index} data-leave={String(p.canApproveLeave)} data-expenses={String(p.canReviewExpenses)} />
  ),
}));
vi.mock("@/components/dashboard/dev-overview", () => ({
  DevOverview: ({ startIndex }: { startIndex: number }) => <div data-block="my-day" data-index={startIndex} />,
}));
vi.mock("@/components/tasks/daily-rollup", () => ({ DailyRollup: marker("rollup") }));
vi.mock("@/components/tasks/broadcast-composer", () => ({ BroadcastComposer: marker("broadcast") }));
for (const [path, name] of [
  ["pulse-widget", "pulse"],
  ["care-widget", "care"],
  ["launchpad-widget", "launchpad"],
  ["proposals-widget", "docs"],
  ["clients-widget", "clients"],
  ["gmail-widget", "mail"],
  ["calendar-widget", "calendar"],
  ["team-leave-widget", "team-leave"],
  ["hr-widget", "hr"],
  ["expenses-widget", "expenses"],
] as const) {
  vi.doMock(`@/components/dashboard/${path}`, () => ({ default: marker(name) }));
}

let root: Root;
let host: HTMLDivElement;

async function render() {
  const { AppOverview } = await import("@/components/app-overview");
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AppOverview />
      </QueryClientProvider>,
    ),
  );
}
const blocks = () => [...host.querySelectorAll("[data-block]")].map((e) => e.getAttribute("data-block"));
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((e) => e.textContent);
const layoutKind = () => host.querySelector("[data-hq-layout]")?.getAttribute("data-hq-layout");

beforeEach(() => {
  // jsdom has no matchMedia; the bento band asks it for its column count.
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  state.dashboards = {};
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("HQ follows the role's layout (§381)", () => {
  it("draws the agency dashboard for a Super Admin as before: figures, Needs you, five tabs", async () => {
    state.account = { role: "SUPER_ADMIN", permissions: [], name: "Dan", dashboard: null };
    await render();
    expect(layoutKind()).toBe("tabs");
    expect(tabs()).toEqual(["Desk", "Standups", "Clients", "Mail & calendar", "Workspace"]);
    expect(blocks().slice(0, 3)).toEqual(["today", "needs-you", "desk"]);
    const access = JSON.parse(host.querySelector('[data-block="today"]')!.getAttribute("data-access")!);
    // The agency figure row: no leave, expenses or HR figures on a tabbed dashboard.
    expect(access).toMatchObject({ tasks: true, pulse: true, calendar: true, leave: false, expenses: false, hr: false });
  });

  it("draws HR's dashboard on one page for someone who looks after people", async () => {
    state.account = {
      role: "STAFF",
      permissions: ["backstage", "backstage.approve", "backstage.expenses", "hr.manage"],
      name: "Siân",
      dashboard: null,
    };
    await render();
    expect(layoutKind()).toBe("page");
    expect(blocks()).toEqual(["today", "needs-you", "desk", "hr", "team-leave", "expenses"]);
    const access = JSON.parse(host.querySelector('[data-block="today"]')!.getAttribute("data-access")!);
    expect(access).toMatchObject({ leave: true, expenses: true, hr: true, tasks: false });
  });

  it("draws the developer view for a developer", async () => {
    state.account = { role: "DEVELOPER", permissions: ["clients", "backstage"], name: "Ali", dashboard: null };
    await render();
    expect(blocks()).toEqual(["today", "my-day"]);
  });

  it("draws a role's own layout, in its order, and drops what the viewer can't see", async () => {
    state.account = {
      role: "STAFF",
      permissions: ["backstage", "backstage.approve", "hr.manage"],
      name: "Siân",
      dashboard: { blocks: ["today", "team-leave", "hr", "pulse", "standups", "needs-you"], tabs: false },
    };
    await render();
    // No Pulse permission, no standups: both dropped. The rest in the saved order.
    expect(blocks()).toEqual(["today", "team-leave", "hr", "needs-you"]);
  });

  it("falls back to Foundry's default when a saved layout has nothing usable", async () => {
    state.account = { role: "DEVELOPER", permissions: ["clients"], name: "Ali", dashboard: { blocks: ["retired-block"], tabs: false } };
    await render();
    expect(blocks()).toEqual(["today", "my-day"]);
  });
});

describe("what each card is told (§486)", () => {
  const desk = () => host.querySelector('[data-block="desk"]')!;

  it("keeps leave and expenses apart, and gives an Admin neither by role", async () => {
    state.account = { role: "ADMIN", permissions: ["clients", "seeAllClients", "backstage"], name: "Ada", dashboard: null };
    await render();
    expect([desk().getAttribute("data-leave"), desk().getAttribute("data-expenses")]).toEqual(["false", "false"]);

    act(() => root.unmount());
    root = createRoot(host);
    state.account = { role: "STAFF", permissions: ["clients", "seeAllClients", "backstage", "backstage.expenses"], name: "Eli", dashboard: null };
    await render();
    expect([desk().getAttribute("data-leave"), desk().getAttribute("data-expenses")]).toEqual(["false", "true"]);
  });

  it("numbers straight through, whatever comes before", async () => {
    state.account = {
      role: "SUPER_ADMIN",
      permissions: [],
      name: "Dan",
      dashboard: { blocks: ["desk", "my-day", "pulse", "docs", "agentic"], tabs: false },
    };
    await render();
    const numbers = [...host.querySelectorAll("[data-index]")].map((e) => [e.getAttribute("data-block"), e.getAttribute("data-index")]);
    // My day is three cards, so what follows it starts three on.
    expect(numbers).toEqual([["desk", "1"], ["my-day", "2"], ["pulse", "5"], ["docs", "6"], ["agentic", "7"]]);
  });

  it("numbers the Workspace tab's card after its tiles, not from the top again", async () => {
    window.localStorage.setItem("foundry.hq.tab.v1", "workspace");
    state.account = { role: "SUPER_ADMIN", permissions: [], name: "Dan", dashboard: null };
    await render();
    await act(async () => (host.querySelector("#hq-tab-workspace") as HTMLElement).click());
    const numbers = [...host.querySelectorAll("#hq-panel [data-index]")].map((e) => Number(e.getAttribute("data-index")));
    expect(numbers.length).toBeGreaterThan(3);
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0] + i));
    window.localStorage.clear();
  });
});

describe("each person's own dashboard (§382)", () => {
  const agencySeen = ["today", "needs-you", "desk", "standups", "clients", "mail", "calendar", "pulse", "care", "docs", "launchpad", "team-leave", "expenses", "hr", "agentic"];

  it("draws their own arrangement, and offers to edit it", async () => {
    state.account = {
      role: "SUPER_ADMIN",
      permissions: [],
      name: "Dan",
      dashboard: null,
      myDashboard: { blocks: ["pulse", "today", "desk"], tabs: false, seen: agencySeen },
    };
    await render();
    expect(layoutKind()).toBe("page");
    expect(blocks()).toEqual(["today", "pulse", "desk"]);
    expect(host.textContent).toContain("Your own layout");
    expect(host.querySelector("[data-hq-edit] button")?.textContent).toContain("Edit dashboard");
    expect(host.querySelector("[data-hq-fresh]")).toBeNull();
  });

  it("puts back what the role locks on, whatever they took off", async () => {
    state.account = {
      role: "STAFF",
      permissions: ["backstage", "backstage.approve", "hr.manage"],
      name: "Siân",
      dashboard: { blocks: ["today", "needs-you", "desk", "hr"], tabs: false, locked: ["needs-you"] },
      myDashboard: { blocks: ["hr", "desk"], tabs: false, seen: ["today", "needs-you", "desk", "hr"] },
    };
    await render();
    expect(blocks()).toEqual(["needs-you", "hr", "desk"]);
  });

  it("offers what the role gained since, without adding it", async () => {
    state.account = {
      role: "STAFF",
      permissions: ["backstage", "backstage.approve", "backstage.expenses", "hr.manage"],
      name: "Siân",
      dashboard: { blocks: ["today", "hr", "expenses"], tabs: false },
      myDashboard: { blocks: ["today", "hr"], tabs: false, seen: ["today", "hr"] },
    };
    await render();
    expect(blocks()).toEqual(["today", "hr"]);
    expect(host.querySelector("[data-hq-fresh]")?.textContent).toContain("Your role’s dashboard now has Expenses");
  });
});
