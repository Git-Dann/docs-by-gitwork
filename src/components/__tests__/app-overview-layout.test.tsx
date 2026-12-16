// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * HQ draws a role's layout (§381). Every card is stubbed to a marker, so this checks which
 * blocks appear, in what order, and that the agency dashboard is unchanged for a Super Admin.
 */

const state = vi.hoisted(() => ({
  account: { role: "SUPER_ADMIN", permissions: [] as string[], name: "Dan", dashboard: null as unknown },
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
vi.mock("@/components/dashboard/on-your-desk-card", () => ({ OnYourDeskCard: marker("desk") }));
vi.mock("@/components/dashboard/dev-overview", () => ({ DevOverview: marker("my-day") }));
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
  await act(async () => root.render(<AppOverview />));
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
