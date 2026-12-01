/**
 * Big Wedge user analytics — built from the shape the LIVE API returned in Oct 2026, because
 * the OpenAPI spec does not document it and the adapter had been wrong about it twice: it
 * sent date params the report ignores, and an expired token blanked every month silently.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getJson, bearer } = vi.hoisted(() => ({ getJson: vi.fn(), bearer: vi.fn() }));
vi.mock("@/server/support-analytics/types", async (orig) => ({
  ...(await orig<typeof import("@/server/support-analytics/types")>()),
  getJson: (...a: unknown[]) => getJson(...a),
}));
vi.mock("@/server/bigwedge-api-auth", () => ({ bigWedgeBearer: (...a: unknown[]) => bearer(...a) }));

import {
  NOW_KEYS,
  bigwedgeAdapter,
  currencyUnit,
  dayBeforeMonth,
  estimateRevenueTaken,
  listsFromReport,
  metricsFromReport,
  monthRange,
  revenueIsRangeScoped,
} from "@/server/support-analytics/bigwedge";

/** Trimmed from the real response for August 2026. */
const AUGUST = {
  status: "success",
  data: {
    user_growth: { new_users: 8466, user_growth_pct: -20.26, total_users: 111675, active_users: 7837 },
    business_growth: { premium_users: 2, free_vs_premium_ratio: { free_pct: 100, premium_pct: 0 } },
    revenue: { monthly_revenue: 0, arpu: 0 },
    engagement: {
      rounds_created: 25010,
      rounds_played: 21399,
      avg_rounds_per_user: 2.73,
      score_entries: 301204,
      top_active_users: [{ id: 1 }],
    },
    retention: { returning_users: 20741, dau: 269, mau: 7646, dau_mau_ratio: 3.28 },
  },
  filters: { start_date: "2026-08-01T00:00:00Z", end_date: "2026-08-31T00:00:00Z", applied_filter: "custom" },
};

const ctx = { baseUrl: "https://apiv1.bigwedgegolf.com", year: 2026, month: 8 };

beforeEach(() => {
  getJson.mockReset();
  bearer.mockReset();
  bearer.mockResolvedValue({ ok: true, token: "fresh", via: "login" });
});

describe("the month asked for", () => {
  it("is the 1st to the LAST day — end_date is inclusive", () => {
    // Pinned "now": unpinned, this went red on 1 Dec 2026, when December became the current month.
    const now = new Date("2027-03-15T12:00:00Z");
    expect(monthRange(2026, 8, now)).toEqual({ from: "2026-08-01", to: "2026-08-31" });
    expect(monthRange(2026, 2, now)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange(2026, 12, now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("stops at today while the month is still going", () => {
    expect(monthRange(2026, 12, new Date("2026-12-01T09:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(monthRange(2026, 12, new Date("2026-12-31T09:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("is sent as start_date / end_date — the params the report actually honours", async () => {
    getJson.mockResolvedValue(AUGUST);
    await bigwedgeAdapter.fetchMonth(ctx);
    expect(getJson.mock.calls[0][0]).toBe(
      "https://apiv1.bigwedgegolf.com/api/v1/analytics/overall-report/?start_date=2026-08-01&end_date=2026-08-31",
    );
    expect(getJson.mock.calls[0][1]).toBe("fresh");
  });
});

describe("what is shown", () => {
  it("maps the report to labelled monthly metrics, skipping all-time counts, arrays and unclear ratios", () => {
    const m = metricsFromReport(AUGUST);
    expect(m.map((x) => `${x.label}=${x.value}`)).toEqual([
      "New users=8466",
      "Active users=7837",
      "Monthly active users=7646",
      "Daily active users=269",
      "Daily / monthly active=3.28",
      "Rounds played=21399",
      "Rounds started=25010",
      "Scores entered=301204",
      "Rounds per active user=2.73",
      // August's report has no `mrr` and no subscription counts.
      "Premium subscribers=2",
      "Revenue per subscriber / month=0",
      "Premium share of users=0",
    ]);
  });

  it("leaves a missing field out rather than reporting it as zero", () => {
    const m = metricsFromReport({ data: { user_growth: { new_users: 10 } } });
    expect(m).toEqual([{ key: "users_new", label: "New users", value: 10, group: "Users" }]);
  });
});

/**
 * October 2026, 1st–20th, as the live API returned it on Premium's launch day. Reconciles to
 * the plan prices Big Wedge confirmed: 5 × 5.45 + 5 × 29.99 / 12 = 39.75 (one of the yearly
 * subs is a test account from August, still active — hence Syed's "real customers" 37.25).
 */
const OCTOBER_SO_FAR = {
  status: "success",
  data: {
    user_growth: { new_users: 49, total_users: 112121, active_users: 165 },
    business_growth: { premium_users: 10, free_vs_premium_ratio: { free_pct: 99.9, premium_pct: 0.1 }, user_churn_rate: 0 },
    revenue: { monthly_revenue: 39.75, mrr: 39.75, arpu: 3.98, active_monthly_subs: 5, active_yearly_subs: 5 },
    engagement: { rounds_created: 183, rounds_played: 73, avg_rounds_per_user: 1.11, score_entries: 1243 },
    retention: { returning_users: 20838, dau: 165, mau: 7931 },
  },
  filters: { start_date: "2026-10-01T00:00:00Z", end_date: "2026-10-20T00:00:00Z", applied_filter: "custom" },
};

describe("revenue", () => {
  const revenue = (json: unknown) =>
    metricsFromReport(json).filter((m) => m.group === "Revenue").map((m) => `${m.label}=${m.value}${m.unit ?? ""}`);

  it("is its own group: subscribers, the two plan counts, and MRR", () => {
    expect(revenue(OCTOBER_SO_FAR)).toEqual([
      "Premium subscribers=10",
      "Monthly subscriptions=5",
      "Yearly subscriptions=5",
      "MRR=39.75",
      "Revenue per subscriber / month=3.98",
      "Premium share of users=0.1%",
      "Subscription churn=0%",
    ]);
  });

  it("total, monthly, yearly and premium share are ONE Subscriptions card, total first", () => {
    const parts = metricsFromReport(OCTOBER_SO_FAR)
      .filter((m) => m.card?.id === "subs")
      .map((m) => `${m.card!.part}=${m.value}`);
    expect(parts).toEqual(["Total=10", "Monthly=5", "Yearly=5", "Of all users=0.1"]);
  });

  it("related figures share a card, so the page reads in a few lines, not a wall of tiles", () => {
    const report = {
      data: {
        revenue: { arpu: 3.36, average_revenue_per_user: 22.94 },
        retention: { dau: 428, dau_mau_ratio: 5.9 },
      },
    };
    const cards = (id: string) =>
      metricsFromReport(report)
        .filter((m) => m.card?.id === id)
        .map((m) => m.card!.part);
    expect(cards("per_sub")).toEqual(["A month", "In total"]);
    expect(cards("daily")).toEqual(["Daily", "Of monthly active"]);
  });

  it("⚠️ has no currency symbol when the report names no currency — never a guessed £", () => {
    for (const m of metricsFromReport(OCTOBER_SO_FAR).filter((x) => x.money)) expect(m.unit, m.key).toBeUndefined();
    // A percentage still says so.
    expect(metricsFromReport(OCTOBER_SO_FAR).find((x) => x.key === "premium_share")?.unit).toBe("%");
  });

  it("puts the report's currency on money figures only", () => {
    const withCurrency = {
      ...OCTOBER_SO_FAR,
      data: { ...OCTOBER_SO_FAR.data, revenue: { ...OCTOBER_SO_FAR.data.revenue, currency: "gbp" } },
    };
    const m = metricsFromReport(withCurrency);
    expect(m.find((x) => x.key === "revenue_mrr")?.unit).toBe("£");
    expect(m.find((x) => x.key === "subs_monthly")?.unit).toBeUndefined();
    expect(currencyUnit("USD")).toBe("$");
    expect(currencyUnit("AUD")).toBe("AUD");
    expect(currencyUnit("")).toBeUndefined();
  });

  it("shows cash taken in the month (yearly counted in full) once the report carries it", () => {
    expect(revenue(OCTOBER_SO_FAR)).not.toContain(expect.stringMatching(/^Revenue this month/));
    const withCash = {
      ...OCTOBER_SO_FAR,
      data: { ...OCTOBER_SO_FAR.data, revenue: { ...OCTOBER_SO_FAR.data.revenue, cash_revenue: 176.2 } },
    };
    expect(revenue(withCash)).toContain("Revenue this month=176.2");
  });
});

describe("revenue taken — the total MRR cannot give", () => {
  /** The day before October: only the August test yearly sub was active (live, 20 Oct). */
  const SEP_30 = { status: "success", data: { revenue: { active_monthly_subs: 0, active_yearly_subs: 1, mrr: 2.5 } } };
  const octCtx = { ...ctx, month: 10, now: new Date("2026-10-20T14:00:00Z") };

  it("monthly plans paid once each, NEW yearly plans paid in full", () => {
    // Live counts at 17:29 on launch day: 6 monthly, 6 yearly active, 1 yearly already on 30 Sep.
    expect(estimateRevenueTaken({ monthly: 6, yearly: 6 }, { monthly: 0, yearly: 1 })).toBe(182.65);
  });

  it("⚠️ a yearly sub from an earlier month is not counted again", () => {
    // September: the one August yearly sub is active in the month AND the day before it.
    expect(estimateRevenueTaken({ monthly: 0, yearly: 1 }, { monthly: 0, yearly: 1 })).toBe(0);
  });

  it("never goes negative when subscriptions lapse", () => {
    expect(estimateRevenueTaken({ monthly: 0, yearly: 1 }, { monthly: 0, yearly: 3 })).toBe(0);
  });

  it("the day before a month rolls back over a year end", () => {
    expect(dayBeforeMonth(2026, 10)).toBe("2026-09-30");
    expect(dayBeforeMonth(2027, 1)).toBe("2026-12-31");
  });

  it("reads the day before the month, and sits beside MRR labelled as an estimate", async () => {
    getJson.mockResolvedValueOnce(OCTOBER_SO_FAR).mockResolvedValueOnce(SEP_30);
    const snap = await bigwedgeAdapter.fetchMonth(octCtx);
    expect(getJson.mock.calls[1][0]).toBe(
      "https://apiv1.bigwedgegolf.com/api/v1/analytics/overall-report/?start_date=2026-09-30&end_date=2026-09-30",
    );
    const keys = snap.metrics.map((m) => m.key);
    expect(keys.indexOf("revenue_cash")).toBe(keys.indexOf("revenue_mrr") + 1);
    const total = snap.metrics.find((m) => m.key === "revenue_cash")!;
    // 5 × 5.45 + (5 − 1) × 29.99 — Syed's "real customers only" sum.
    expect(total).toMatchObject({ label: "Revenue this month (est.)", value: 147.21, money: true });
  });

  it("uses Big Wedge's own figure once it follows the date range", async () => {
    const withCash = (n: number) => ({
      ...OCTOBER_SO_FAR,
      data: { ...OCTOBER_SO_FAR.data, revenue: { ...OCTOBER_SO_FAR.data.revenue, cash_revenue: n } },
    });
    getJson.mockResolvedValueOnce(withCash(150)).mockResolvedValueOnce(withCash(5.45));
    const snap = await bigwedgeAdapter.fetchMonth(octCtx);
    expect(snap.metrics.find((m) => m.key === "revenue_cash")).toMatchObject({ label: "Revenue this month", value: 150 });
  });

  /** The live report on 22 Oct 2026: the same revenue block for every range asked. */
  const LIVE_REVENUE = { currency: "GBP", cash_revenue: 373.81, monthly_revenue: 373.81, mrr: 71.41, arpu: 3.76, active_monthly_subs: 8, active_yearly_subs: 11 };
  const live = (users: number) => ({
    ...OCTOBER_SO_FAR,
    data: { ...OCTOBER_SO_FAR.data, user_growth: { new_users: users }, business_growth: { premium_users: 19 }, revenue: LIVE_REVENUE },
  });

  it("⚠️ drops 'Revenue this month' when Big Wedge gives the same revenue for a day as for the month", async () => {
    getJson.mockResolvedValueOnce(live(2365)).mockResolvedValueOnce(live(70));
    const snap = await bigwedgeAdapter.fetchMonth(octCtx);
    expect(snap.metrics.some((m) => m.key === "revenue_cash")).toBe(false);
    // True NOW, and October is the month still running, so these stay.
    expect(snap.metrics.find((m) => m.key === "subs_yearly")?.value).toBe(11);
    // …and so does Big Wedge's total, as of now and named as such — what their admin shows.
    expect(snap.metrics.find((m) => m.key === "revenue_total")).toMatchObject({
      label: "Total estimated revenue",
      value: 373.81,
      money: true,
    });
    expect(snap.metrics.some((m) => m.key === "users_new")).toBe(true);
  });

  it("⚠️ a month that has ENDED keeps no revenue figures when they are today's, not its own", async () => {
    getJson.mockResolvedValueOnce(live(4712)).mockResolvedValueOnce(live(150));
    const snap = await bigwedgeAdapter.fetchMonth({ ...ctx, month: 9, now: new Date("2026-10-22T09:00:00Z") });
    expect(snap.metrics.some((m) => m.group === "Revenue")).toBe(false);
    expect(snap.metrics.find((m) => m.key === "users_new")?.value).toBe(4712);
    expect(snap.metrics.some((m) => m.key === "revenue_total")).toBe(false);
  });

  it("drops Big Wedge's total when the day before cannot be read to check it", async () => {
    getJson.mockResolvedValueOnce(live(2365)).mockRejectedValueOnce(new Error("503"));
    const snap = await bigwedgeAdapter.fetchMonth(octCtx);
    expect(snap.metrics.some((m) => m.key === "revenue_cash")).toBe(false);
  });

  it("revenueIsRangeScoped: equal non-zero cash means not scoped; no cash means can't tell", () => {
    const r = (cash?: number) => ({ data: { revenue: cash === undefined ? {} : { cash_revenue: cash } } });
    expect(revenueIsRangeScoped(r(373.81), r(373.81))).toBe(false);
    expect(revenueIsRangeScoped(r(150), r(5.45))).toBe(true);
    expect(revenueIsRangeScoped(r(0), r(0))).toBe(true);
    expect(revenueIsRangeScoped(r(), r(5))).toBeNull();
  });

  it("⚠️ leaves the total OUT when the day before cannot be read — the month still loads", async () => {
    getJson.mockResolvedValueOnce(OCTOBER_SO_FAR).mockRejectedValueOnce(new Error("503"));
    const snap = await bigwedgeAdapter.fetchMonth(octCtx);
    expect(snap.metrics.some((m) => m.key === "revenue_cash")).toBe(false);
    expect(snap.metrics.some((m) => m.key === "revenue_mrr")).toBe(true);
  });

  it("money figures are flagged so they keep their pence", () => {
    const m = metricsFromReport(OCTOBER_SO_FAR);
    expect(m.find((x) => x.key === "revenue_mrr")?.money).toBe(true);
    expect(m.find((x) => x.key === "subs_monthly")?.money).toBeUndefined();
  });
});

describe("the month still running", () => {
  it("ends its range TODAY, not on a day that has not happened", () => {
    const now = new Date("2026-10-20T14:00:00Z");
    expect(monthRange(2026, 10, now)).toEqual({ from: "2026-10-01", to: "2026-10-20" });
    // A finished month is unaffected, and so is the last day of the running one.
    expect(monthRange(2026, 9, now)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(monthRange(2026, 10, new Date("2026-10-31T09:00:00Z"))).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("the adapter opts in to showing it", () => {
    expect(bigwedgeAdapter.monthToDate).toBe(true);
  });
});

describe("a month that cannot be read is an error, never an empty month", () => {
  it("throws when Foundry cannot log in", async () => {
    bearer.mockResolvedValue({ ok: false, error: "Big Wedge rejected Foundry's login (bad password)." });
    await expect(bigwedgeAdapter.fetchMonth(ctx)).rejects.toThrow(/rejected Foundry's login/);
    expect(getJson).not.toHaveBeenCalled();
  });

  it("throws when the report ignored the range — those figures are not that month's", async () => {
    getJson.mockResolvedValue({ ...AUGUST, filters: { applied_filter: "current_month" } });
    await expect(bigwedgeAdapter.fetchMonth(ctx)).rejects.toThrow(/ignored the date range/);
  });

  it("throws when the report carries none of the expected figures", async () => {
    getJson.mockResolvedValue({ status: "success", data: {}, filters: { applied_filter: "custom" } });
    await expect(bigwedgeAdapter.fetchMonth(ctx)).rejects.toThrow(/none of the expected figures/);
  });

  it("passes a request failure through", async () => {
    getJson.mockRejectedValue(new Error("https://apiv1… → 503: down"));
    await expect(bigwedgeAdapter.fetchMonth(ctx)).rejects.toThrow(/503/);
  });
});

describe("retired metrics", () => {
  it("⚠️ an all-time count stored in an older month is not shown", async () => {
    const { withoutRetired } = await import("@/server/wiki-metrics");
    const sept = {
      period: "2026-09",
      capturedAt: "2026-10-16T10:49:59.610Z",
      metrics: [
        { key: "users_total", label: "Total users", value: 111676 },
        { key: "users_new", label: "New users", value: 4712 },
        { key: "users_returning", label: "Returning users", value: 20742 },
      ],
    };
    const out = withoutRetired([sept], bigwedgeAdapter.retiredKeys);
    expect(out[0].metrics.map((m) => m.key)).toEqual(["users_new"]);
    // Nothing retired → nothing changes.
    expect(withoutRetired([sept], undefined)[0].metrics).toHaveLength(3);
  });
});

describe("everything the live report carries (30 Oct 2026)", () => {
  /** The live October report's shape and figures, trimmed of user names. */
  const LIVE_OCT = {
    status: true,
    data: {
      user_growth: { new_users: 3918, user_growth_pct: -16.8, total_users: 113774, active_users: 7255 },
      business_growth: { premium_users: 139, free_vs_premium_ratio: { free_pct: 99.8, premium_pct: 0.2 }, user_churn_rate: 0 },
      revenue: { currency: "GBP", cash_revenue: 3188.61, monthly_revenue: 3188.61, mrr: 467.02, arpu: 3.36, average_revenue_per_user: 22.94, active_monthly_subs: 40, active_yearly_subs: 99 },
      engagement: { rounds_created: 14404, rounds_played: 7672, avg_rounds_per_user: 1.99, score_entries: 115059, engagement_growth_pct: -23.42, top_active_users: [{ username: "x", count: 1 }] },
      retention: { returning_users: 20886, dau: 428, mau: 7255, dau_mau_ratio: 5.9 },
      golf_metrics: { average_handicap: 21.56, average_scores: 5.63 },
    },
    filters: { applied_filter: "custom" },
  };
  const at = (now: string) => ({ baseUrl: "https://apiv1.bigwedgegolf.com", year: 2026, month: 10, now: new Date(now) });

  it("shows the running month's figures, today's ones included, plus recent feedback", async () => {
    getJson.mockImplementation(async (url: string) =>
      url.includes("feedback") ? { total_count: 762, recent_count_30_days: 43, recent_count_7_days: 20 } : LIVE_OCT,
    );
    const snap = await bigwedgeAdapter.fetchMonth(at("2026-10-30T20:00:00Z"));
    const v = Object.fromEntries(snap.metrics.map((m) => [m.key, m.value]));
    expect(v).toMatchObject({
      users_dau: 428,
      users_stickiness: 5.9,
      golf_handicap: 21.56,
      revenue_arpu: 3.36,
      revenue_per_sub: 22.94,
      premium_share: 0.2,
      churn_rate: 0,
      feedback_30d: 43,
      feedback_7d: 20,
    });
    // Never names (top_active_users), never all-time counts, never unexplained ratios.
    expect(snap.metrics.some((m) => /users_total|users_returning|average_scores|growth_pct/.test(m.key))).toBe(false);
  });

  it("⚠️ a finished month's own read drops every today's-state figure", async () => {
    getJson.mockImplementation(async () => LIVE_OCT);
    const snap = await bigwedgeAdapter.fetchMonth(at("2026-11-01T00:10:00Z"));
    const keys = snap.metrics.map((m) => m.key);
    for (const k of NOW_KEYS) expect(keys, k).not.toContain(k);
    expect(keys).not.toContain("feedback_30d");
    // …while the month's own counts stay.
    expect(keys).toContain("users_new");
    // And every one of them is carried from the month's last capture instead.
    for (const k of NOW_KEYS) expect(bigwedgeAdapter.carryAtMonthEnd, k).toContain(k);
  });

  it("asks for the month, the day before and feedback at the same time, not one after another", async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    getJson.mockImplementation(async (url: string) => {
      started.push(url);
      await gate;
      return url.includes("feedback") ? { recent_count_30_days: 1 } : LIVE_OCT;
    });
    const pending = bigwedgeAdapter.fetchMonth(at("2026-10-30T20:00:00Z"));
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toHaveLength(3);
    release();
    await pending;
  });

  it("a failed feedback read leaves feedback out and the month intact", async () => {
    getJson.mockImplementation(async (url: string) => {
      if (url.includes("feedback")) throw new Error("503");
      return LIVE_OCT;
    });
    const snap = await bigwedgeAdapter.fetchMonth(at("2026-10-30T20:00:00Z"));
    expect(snap.metrics.some((m) => m.key.startsWith("feedback"))).toBe(false);
    expect(snap.metrics.some((m) => m.key === "users_new")).toBe(true);
  });
});

describe("the report's rankings, as lists", () => {
  const REPORT = {
    data: {
      golf_metrics: {
        most_played_courses: [
          { course_name: "Old Course", club_name: "St Andrews Links", count: 312 },
          { course_name: "Wentworth", club_name: "Wentworth Club", count: 200 },
          { course_name: "", club_name: "Brechin Golf Club", count: 90 },
          { course_name: "No count", club_name: "x" },
        ],
      },
      game_modes: {
        most_used_mode: "Stroke play",
        distribution: [
          { mode_name: "Stroke play", count: 900, percentage: 81.5 },
          { mode_name: "Stableford", count: 200, percentage: 18.5 },
        ],
      },
      engagement: { top_active_users: [{ username: "someone", count: 99 }] },
    },
  };

  it("courses are ranked rows keyed by rank, the club added only when it says something new", () => {
    const rows = listsFromReport(REPORT).filter((m) => m.card?.id === "courses");
    expect(rows.map((m) => `${m.key}|${m.card!.part}|${m.value}`)).toEqual([
      "course_1|Old Course · St Andrews Links|312",
      "course_2|Wentworth|200",
      "course_3|Brechin Golf Club|90",
    ]);
    expect(rows.every((m) => m.card?.list)).toBe(true);
  });

  it("game modes are keyed by name and shown as a share", () => {
    const rows = listsFromReport(REPORT).filter((m) => m.card?.id === "modes");
    expect(rows.map((m) => `${m.key}=${m.value}${m.unit}`)).toEqual(["mode_stroke_play=81.5%", "mode_stableford=18.5%"]);
  });

  it("⚠️ never reads a user name", () => {
    expect(JSON.stringify(listsFromReport(REPORT))).not.toContain("someone");
  });
});
