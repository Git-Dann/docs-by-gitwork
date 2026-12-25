// A journey that can't run looks the same as one that finds nothing wrong, so three in a row is
// said once. And a scheduled run that never happened gives its turn back, once.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({ journey: {} as Record<string, unknown>, runs: [] as (Record<string, unknown> & { id: string })[], clock: 0 }));
const notify = vi.hoisted(() => vi.fn());

const fits = (row: Record<string, unknown>, where: Record<string, unknown>): boolean => Object.entries(where).every(([k, v]) => {
  if (k === "workspace") return true;
  if (k === "OR") return (v as Record<string, unknown>[]).some((w) => fits(row, w));
  const have = row[k] ?? null;
  if (v === null || typeof v !== "object" || v instanceof Date) return v instanceof Date ? (have as Date | null)?.getTime() === v.getTime() : have === v;
  const op = v as { not?: unknown; lt?: Date; lte?: Date; gt?: Date; in?: unknown[] };
  if ("not" in op) return have !== op.not;
  if (op.in) return op.in.includes(have);
  if (have === null) return false;
  const t = (have as Date).getTime();
  return (!op.lt || t < op.lt.getTime()) && (!op.lte || t <= op.lte.getTime()) && (!op.gt || t > op.gt.getTime());
});

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: notify }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listAdminEmails: async () => [], escapeHtml: (s: string) => s }));
vi.mock("@/server/slack/client", () => ({ getSlackBotToken: () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: async () => null },
    pulseJourney: {
      findUnique: async () => ({ ...db.journey }),
      findMany: async ({ where }: { where: Record<string, unknown> }) => (fits(db.journey, where) ? [{ ...db.journey }] : []),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!fits(db.journey, where)) return { count: 0 };
        Object.assign(db.journey, data);
        return { count: 1 };
      },
    },
    pulseJourneyRun: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const run = { id: `r${db.runs.length + 1}`, status: "RUNNING", message: null, startedAt: new Date(), ...data } as Row;
        db.runs.push(run);
        return run;
      },
      findUnique: async ({ where }: { where: { id: string } }) => { const r = db.runs.find((x) => x.id === where.id); return r ? { ...r, journey: { ...db.journey } } : null; },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => [...db.runs].filter((r) => fits(r, where)).pop() ?? null,
      findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) => [...db.runs].filter((r) => fits(r, where)).reverse().slice(0, take),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = db.runs.filter((r) => fits(r, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      },
      deleteMany: async () => ({ count: 0 }),
    },
  },
}));

import { NO_TURN } from "../due";
import { runDueJourneys } from "../schedule";
import { executeRun } from "../store";
import type { RunStatus } from "@/lib/pulse-journeys/steps";

const outcome = (status: RunStatus, message = "x") => ({ status, message, durationMs: 1, failedStep: null, steps: [], consoleErrors: [], failedRequests: [], finalUrl: null, failureShot: null, endShot: null });
const HOUR = 60 * 60_000;
/** One tick of the scheduler, each an hour and a bit after the last. */
const tick = async (status: RunStatus, message?: string) => {
  vi.setSystemTime(db.clock += HOUR);
  return runDueJourneys({ execute: (id) => executeRun(id, (async () => outcome(status, message)) as never) });
};
const said = () => notify.mock.calls.map((c) => c[0].title as string);

beforeEach(() => {
  notify.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  db.clock = Date.UTC(2026, 11, 1, 9);
  db.runs = [];
  db.journey = {
    id: "j1", workspaceId: "w1", name: "Sign in", targetKey: "url:harbour.test", baseUrl: "https://harbour.test", steps: [], viewport: "DESKTOP", frequency: "HOURLY", isActive: true,
    claimedAt: null, alertedAt: null, stuckAlertedAt: null, lastPassedAt: null, notifyOnBreak: true, notifyOnRecovery: true, secretsEncrypted: null,
  };
});

describe("a journey that can't be run", () => {
  it("is said on the third in a row, once, and again only after it has run properly", async () => {
    await tick("COULD_NOT_RUN");
    await tick("COULD_NOT_RUN");
    expect(said()).toEqual([]);
    await tick("COULD_NOT_RUN", "The site refused Pulse's browser.");
    expect(said()).toEqual([`"Sign in" can't be checked on harbour.test`]);
    expect(notify.mock.calls[0][0].body).toMatch(/^The site refused Pulse's browser\. That is 3 times in a row/);
    await tick("COULD_NOT_RUN");
    await tick("COULD_NOT_RUN");
    expect(said()).toHaveLength(1);

    await tick("PASSED");
    for (let i = 0; i < 3; i++) await tick("COULD_NOT_RUN");
    expect(said()).toHaveLength(2);
  });

  it("isn't counted across a run that worked", async () => {
    for (const s of ["COULD_NOT_RUN", "COULD_NOT_RUN", "PASSED", "COULD_NOT_RUN", "COULD_NOT_RUN"] as const) await tick(s);
    expect(said()).toEqual([]);
  });
});

describe("a run that never happened", () => {
  it("lost to a restart is due again at the next tick, not the next day", async () => {
    db.journey.frequency = "DAILY";
    const started = new Date(db.clock);
    db.journey.claimedAt = started;
    db.runs.push({ id: "r0", journeyId: "j1", status: "RUNNING", trigger: "SCHEDULE", message: null, startedAt: started });
    const out = await tick("PASSED");
    expect(out).toMatchObject({ lost: 1, ran: 1, passed: 1 });
  });

  it("is given back once: a journey lost twice running waits its turn", async () => {
    db.journey.frequency = "DAILY";
    const started = new Date(db.clock);
    db.journey.claimedAt = started;
    db.runs.push({ id: "r0", journeyId: "j1", status: "RUNNING", trigger: "SCHEDULE", message: null, startedAt: started });
    // The second try takes the server down as well: it is left RUNNING.
    vi.setSystemTime(db.clock += HOUR);
    await runDueJourneys({ execute: async () => "RUNNING" as never });
    expect(db.runs).toHaveLength(2);
    const out = await tick("PASSED");
    expect(out).toMatchObject({ lost: 1, due: 0 });
  });

  it("because no browser came free is due again too", async () => {
    db.journey.frequency = "DAILY";
    await tick("COULD_NOT_RUN", NO_TURN);
    expect(db.journey.claimedAt).toBeNull();
    // Twice running, and the usual wait stands.
    await tick("COULD_NOT_RUN", NO_TURN);
    expect(db.journey.claimedAt).not.toBeNull();
  });
});
