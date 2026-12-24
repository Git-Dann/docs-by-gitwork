// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { HqTodayBand } from "@/components/dashboard/hq-today-band";
import { OnYourDeskCard } from "@/components/dashboard/on-your-desk-card";
import CalendarWidget from "@/components/dashboard/calendar-widget";
import ClientsWidget from "@/components/dashboard/clients-widget";
import ExpensesWidget from "@/components/dashboard/expenses-widget";
import GmailWidget from "@/components/dashboard/gmail-widget";
import HrWidget from "@/components/dashboard/hr-widget";
import ProposalsWidget from "@/components/dashboard/proposals-widget";
import TeamLeaveWidget from "@/components/dashboard/team-leave-widget";
import { DailyRollup } from "@/components/tasks/daily-rollup";
import { MyDay } from "@/components/tasks/my-day";
import { TileHeader } from "@/components/dashboard/tile-header";

/** HQ's cards against a server that fails, refuses or answers (§486). */

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} data-next-link {...rest}>
      {children}
    </a>
  ),
}));

let root: Root;
let host: HTMLDivElement;
let calls: Array<{ url: string; method: string }>;
/** Path fragment ("POST /path" for a write) → the reply. Anything not listed answers 500. */
let answers: Record<string, unknown>;

beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  calls = [];
  answers = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      const wanted = `${init?.method ?? "GET"} ${url}`;
      const key = Object.keys(answers).find((k) => wanted.includes(k));
      return new Response(JSON.stringify(key ? answers[key] : { error: "boom" }), {
        status: key ? 200 : 500,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ToastProvider>{node}</ToastProvider>
      </QueryClientProvider>,
    ),
  );
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = async (label: string) => {
  const b = button(label);
  expect(b, `no "${label}" button`).toBeTruthy();
  await act(async () => b!.click());
  await act(async () => new Promise((r) => setTimeout(r, 10)));
};

describe("a failed load is said, never drawn as an answer", () => {
  it("every figure in Today's row", async () => {
    await render(<HqTodayBand access={{ tasks: true, myStandup: true, care: true, pulse: true, calendar: true, leave: true, expenses: true, hr: true }} />);
    const tiles = [...host.querySelectorAll('[data-hq-card="today"]')];
    expect(tiles).toHaveLength(8);
    for (const t of tiles) expect(t.textContent).toContain("Couldn't load");
  });

  it.each([
    ["clients", <ClientsWidget key="w" index={1} />],
    ["docs", <ProposalsWidget key="w" index={1} />],
    ["mail", <GmailWidget key="w" index={1} />],
    ["calendar", <CalendarWidget key="w" index={1} />],
    ["team leave", <TeamLeaveWidget key="w" index={1} />],
    ["expenses", <ExpensesWidget key="w" index={1} />],
    ["hr", <HrWidget key="w" index={1} />],
    ["roll-up", <DailyRollup key="w" index={1} />],
    ["my day", <MyDay key="w" />],
  ])("the %s card, with another go", async (_name, card) => {
    await render(card);
    expect(host.querySelector("[data-hq-failed]")?.textContent).toContain("Couldn't load");
    expect(host.textContent).not.toMatch(/not connected|No clients yet|No developers/);
    const before = calls.length;
    await click("Try again");
    expect(calls.length).toBeGreaterThan(before);
  });
});

describe("On your desk", () => {
  const me = { id: "u1", name: "Alex Smith", email: "a@x.test", avatarUrl: null };
  const task = { id: "t1", title: "Fix login", status: "DOING", dueDate: null, client: { id: "c1", name: "Acme", slug: "acme" }, assignees: [me] };
  const claim = { id: "e1", user: me, amount: 12, currency: "GBP", vendor: "Trainline", category: "TRAVEL" };

  it("shows expenses to someone who reviews expenses but not leave, and doesn't ask for leave", async () => {
    answers = { "/api/backstage/expenses": [claim], "/api/backstage/alerts": { alerts: [] } };
    await render(<OnYourDeskCard index={1} canApproveLeave={false} canReviewExpenses canSeeTasks={false} canSeeSignoff={false} />);
    expect(host.textContent).toContain("Trainline");
    expect(calls.map((c) => c.url).filter((u) => /leave|tasks|proposals/.test(u))).toEqual([]);
  });

  it("doesn't call a desk it couldn't load clear", async () => {
    await render(<OnYourDeskCard index={1} canApproveLeave canReviewExpenses canSeeTasks canSeeSignoff />);
    expect(host.textContent).not.toContain("Nothing waiting on you");
    expect(host.textContent).toContain("Couldn't load your tasks, leave requests, expenses, sign-offs and who's away");
  });

  it("posts a standup only after the preview is confirmed", async () => {
    answers = {
      "/api/tasks/attention": { overdue: [], overdueCount: 0, doing: [task], doingCount: 1, dueSoonCount: 0 },
      "GET /api/tasks/standup": { date: "2026-12-24", isMonday: false, doing: [task], done: [], upcoming: [], fromPlan: [], update: {} },
      "POST /api/tasks/standup": { posted: 0, slackFailures: ["Acme (not_in_channel)"] },
      "/api/backstage/alerts": { alerts: [] },
    };
    await render(<OnYourDeskCard index={1} canApproveLeave={false} canReviewExpenses={false} canSeeTasks canSeeSignoff={false} />);
    await click("Post AM");
    expect(document.body.textContent).toContain("Send morning standup");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await click("Send to Slack");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    // Slack refused: it says so, rather than "posted ✓".
    expect(host.textContent).toContain("Couldn't post to Acme (not_in_channel)");
  });

  it("asks before posting one task", async () => {
    answers = {
      "/api/tasks/attention": { overdue: [], overdueCount: 0, doing: [task], doingCount: 1, dueSoonCount: 0 },
      "/api/backstage/alerts": { alerts: [] },
    };
    await render(<OnYourDeskCard index={1} canApproveLeave={false} canReviewExpenses={false} canSeeTasks canSeeSignoff={false} />);
    await click("To Slack");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await click("Cancel");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("never offers to show 0 more", async () => {
    window.localStorage.setItem("foundry.hq.desk.expanded.v1", "1");
    const doing = Array.from({ length: 8 }, (_, i) => ({ ...task, id: `t${i}` }));
    answers = {
      "/api/tasks/attention": { overdue: [], overdueCount: 0, doing, doingCount: 8, dueSoonCount: 0 },
      "/api/backstage/alerts": { alerts: [] },
    };
    await render(<OnYourDeskCard index={1} canApproveLeave={false} canReviewExpenses={false} canSeeTasks canSeeSignoff={false} />);
    expect(host.textContent).toContain("+2 more in progress · Show fewer");
    window.localStorage.clear();
  });
});

describe("a tile's header link", () => {
  it("opens somewhere outside Foundry in a new tab, and a Foundry page in this one", async () => {
    await render(
      <>
        <TileHeader index={1} label="MAIL" href="https://mail.google.com" hrefLabel="Open Gmail" />
        <TileHeader index={2} label="DOCS" href="/app/docs" hrefLabel="View all" />
      </>,
    );
    const [out, inside] = [...host.querySelectorAll("a")];
    expect(out.target).toBe("_blank");
    expect(out.hasAttribute("data-next-link")).toBe(false);
    expect(inside.target).toBe("");
    expect(inside.hasAttribute("data-next-link")).toBe(true);
  });
});
