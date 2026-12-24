/**
 * Pulse journeys against a real database: a password never reaches a row, two overlapping
 * scheduler ticks walk a journey once, a breakage is said once and so is its recovery, and a
 * suspended business is left alone. The browser is stood in for; it has its own tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as string[]);
vi.mock("@/server/notifications", async (original) => ({ ...(await original<object>()), dispatchNotification: (n: { title: string; body?: string }) => { sent.push(`${n.title} | ${n.body}`); } }));
vi.mock("@/server/email", async (original) => ({ ...(await original<object>()), listAdminEmails: async () => [] }));

import { prisma } from "@/lib/prisma";
import { step } from "@/lib/pulse-journeys/steps";
import { startShop } from "@/server/pulse-journeys/__tests__/fixture-shop";
import { runJourney as walk, type JourneyOutcome, type runJourney } from "@/server/pulse-journeys/runner";
import { runDueJourneys, runScheduledJourney } from "@/server/pulse-journeys/schedule";
import { createRun, executeRun, getJourney, updateJourney, type JourneyScope } from "@/server/pulse-journeys/store";
import { IDS, seedBoth } from "./fixtures";

const SECRET = "Zx9-isolation&secret/1";
const scope: JourneyScope = { workspaceId: IDS.a.workspace, userId: IDS.a.user, clientIds: null };
const id = IDS.a.journey;

const outcome = (status: JourneyOutcome["status"]): JourneyOutcome => ({ status, failedStep: status === "FAILED" ? 2 : null, message: status === "PASSED" ? null : "Step 2: gone.", steps: [], consoleErrors: [], failedRequests: [], finalUrl: "https://iso-a.test/", failureShot: null, endShot: Buffer.from([1]), durationMs: 5 });
let answers: JourneyOutcome["status"][] = [];
let given: Record<string, string> | null = null;
const fake = (async (input: { secrets: Record<string, string> }) => { given = input.secrets; return outcome(answers.shift() ?? "PASSED"); }) as unknown as typeof runJourney;
const execute = (runId: string) => executeRun(runId, fake);
const due = () => runDueJourneys({ execute });

beforeAll(async () => {
  await seedBoth(prisma);
}, 120_000);
afterAll(async () => { await prisma.$disconnect(); });
beforeEach(async () => {
  sent.length = 0;
  answers = [];
  await prisma.pulseJourney.updateMany({ data: { frequency: "OFF" } });
  await prisma.pulseJourney.update({ where: { id }, data: { frequency: "HOURLY", claimedAt: null, alertedAt: null, lastPassedAt: new Date() } });
});

describe("Pulse journeys in the database", () => {
  // First, because a server reads its key once.
  it("refuses to save a secret with no encryption key", async () => {
    delete process.env.ENCRYPTION_KEY;
    await expect(updateJourney(scope, id, { secrets: { Password: SECRET } })).rejects.toThrow(/no encryption key/);
    expect((await getJourney(scope, id)).secretNames).toEqual([]);
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("gives the runner the password and puts it in no row and no answer", async () => {
    await updateJourney(scope, id, { secrets: { Password: SECRET } });
    await execute(await createRun(await prisma.pulseJourney.findUniqueOrThrow({ where: { id } }), "MANUAL"));
    expect(given).toEqual({ Password: SECRET });
    for (const table of ["PulseJourney", "PulseJourneyRun"]) {
      const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(`SELECT row_to_json(t)::text AS row FROM "${table}" t`);
      expect(rows.length).toBeGreaterThan(0);
      for (const { row } of rows) expect(row).not.toContain(SECRET);
    }
    const seen = JSON.stringify(await getJourney(scope, id));
    expect(seen).toContain('"secretNames":["Password"]');
    expect(seen).not.toContain(SECRET);
    expect(seen).not.toMatch(/secretsEncrypted/);
  });

  // The real browser against a shop that says the password back, logs it and puts it in an address.
  it.skipIf(!process.env.PUPPETEER_EXECUTABLE_PATH)("keeps the password out of every row after a real sign-in that fails", async () => {
    const shop = await startShop();
    // A step's words can't carry it either: only the saved secret does.
    const steps = [
      step("open", { value: "/login" }), step("secret", { target: "Email address", secret: "Email" }), step("secret", { target: "Password", secret: "Password" }),
      step("click", { target: "Sign in", submits: true }), step("expectText", { value: "Sign out", seconds: 2 }),
    ];
    try {
      await updateJourney(scope, id, { steps, secrets: { Email: "someone@example.test", Password: SECRET } });
      await prisma.pulseJourney.update({ where: { id }, data: { baseUrl: shop.origin } });
      const runId = await createRun(await prisma.pulseJourney.findUniqueOrThrow({ where: { id } }), "MANUAL");
      const real = ((input: Parameters<typeof runJourney>[0], options: Parameters<typeof runJourney>[1]) => walk(input, { ...options, allowOriginsForTest: [shop.origin], online: async () => true })) as typeof runJourney;
      expect(await executeRun(runId, real)).toBe("FAILED");
      const run = await prisma.pulseJourneyRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run).toMatchObject({ failedStep: 5 });
      expect(JSON.stringify(run.consoleErrors)).toContain("[Password]");
      expect(run.failureShot).not.toBeNull();
      for (const table of ["PulseJourney", "PulseJourneyRun"]) {
        const [{ all }] = await prisma.$queryRawUnsafe<{ all: string }[]>(`SELECT string_agg(row_to_json(t)::text, ' ') AS all FROM "${table}" t`);
        for (const form of [SECRET, encodeURIComponent(SECRET), SECRET.replace(/&/g, "&amp;"), Buffer.from(SECRET).toString("base64"), "someone@example.test"]) expect(all.toLowerCase()).not.toContain(form.toLowerCase());
      }
    } finally {
      await prisma.pulseJourney.update({ where: { id }, data: { baseUrl: "https://iso-a.test" } });
      await shop.close();
    }
  });

  it("walks a journey once when two ticks overlap", async () => {
    const ran = await Promise.all([runScheduledJourney(id, null, execute), runScheduledJourney(id, null, execute)]);
    expect(ran.filter(Boolean)).toEqual(["PASSED"]);
    expect((await due()).due).toBe(0);
  });

  it("tries a failure again at once, says it broke once, and says it recovered once", async () => {
    const again = () => prisma.pulseJourney.update({ where: { id }, data: { claimedAt: null } });
    answers = ["FAILED", "PASSED"];
    expect((await due()).passed).toBe(1);
    expect(sent).toEqual([]); // a blip
    await again();
    answers = ["FAILED", "FAILED"];
    await due();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/stopped working.*Step 2: gone\. It was tried twice/);
    await again();
    answers = ["FAILED"];
    await due();
    await again();
    answers = ["COULD_NOT_RUN"];
    await due();
    expect(sent).toHaveLength(1);
    await again();
    await due();
    await again();
    await due();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/works again/);
  });

  it("leaves a suspended business alone", async () => {
    await prisma.workspace.update({ where: { id: IDS.a.workspace }, data: { suspendedAt: new Date() } });
    try {
      expect((await due()).due).toBe(0);
      expect(await runScheduledJourney(id, null, execute)).toBeNull();
    } finally {
      await prisma.workspace.update({ where: { id: IDS.a.workspace }, data: { suspendedAt: null } });
    }
  });

  it("answers a run whose server went away, and keeps the newest fifty", async () => {
    await prisma.pulseJourneyRun.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ journeyId: id, workspaceId: IDS.a.workspace, trigger: "SCHEDULE", status: i === 0 ? "RUNNING" : "PASSED", startedAt: new Date(Date.now() - (i + 20) * 60_000), endShot: new Uint8Array([1]) })) });
    expect((await due()).lost).toBe(1);
    expect(await prisma.pulseJourneyRun.count({ where: { journeyId: id } })).toBe(50);
    expect(await prisma.pulseJourneyRun.count({ where: { journeyId: id, endShot: { not: null } } })).toBeLessThanOrEqual(10);
  });

  it("is not found from another business, or without its client", async () => {
    await expect(getJourney({ ...scope, workspaceId: IDS.b.workspace }, id)).rejects.toThrow("Journey not found.");
    await expect(getJourney({ ...scope, userId: "someone", clientIds: [] }, id)).rejects.toThrow("Journey not found.");
    expect((await getJourney({ ...scope, userId: "someone", clientIds: [IDS.a.client] }, id)).id).toBe(id);
  });
});
