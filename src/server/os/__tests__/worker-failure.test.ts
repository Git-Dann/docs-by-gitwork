/**
 * Foundry OS failures that end (§430): a dead claim is retaken only while it has attempts left,
 * one that has used them all fails for good, and a final failure puts its meeting in ERROR with a
 * reason instead of leaving it AWAITING_TRANSCRIPT for ever. Also: the phone assistant's clock is
 * the person's own timezone, not always London.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Upload = { id: string; status: string; claimedAt: Date | null; attempts: number; meetingId: string | null; audioDeletedAt: Date | null; error?: string | null; suspended?: boolean };

const db = vi.hoisted(() => ({
  uploads: [] as Upload[],
  meetings: [] as { id: string; status: string; summaryError: string | null }[],
}));

function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    // `workspace: ACTIVE_WORKSPACE` — a row is in a suspended business only when it says so.
    if (k === "workspace") return !row.suspended;
    if (k === "OR") return (v as Record<string, unknown>[]).some((w) => matches(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const op = v as Record<string, number | Date>;
      if ("lt" in op) return row[k] != null && (row[k] as number) < (op.lt as number);
      if ("gte" in op) return row[k] != null && (row[k] as number) >= (op.gte as number);
    }
    if (v instanceof Date) return row[k] instanceof Date && (row[k] as Date).getTime() === v.getTime();
    return row[k] === v;
  });
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    osUpload: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.uploads.find((u) => matches(u, where)) ?? null),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.uploads.filter((u) => matches(u, where))),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.uploads.find((u) => u.id === where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = db.uploads.find((r) => r.id === where.id)!;
        Object.assign(u, data);
        return u;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = db.uploads.filter((u) => matches(u, where));
        for (const u of hit) {
          const { attempts, ...rest } = data as { attempts?: { increment: number } };
          Object.assign(u, rest);
          if (attempts) u.attempts += attempts.increment;
        }
        return { count: hit.length };
      }),
    },
    meeting: {
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const m = db.meetings.find((r) => r.id === where.id)!;
        Object.assign(m, data);
        return m;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = db.meetings.filter((m) => matches(m, where));
        for (const m of hit) Object.assign(m, data);
        return { count: hit.length };
      }),
    },
    // Interactive only; nothing here needs a rollback.
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn((await import("@/lib/prisma")).prisma)),
  },
}));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/server/mcp/handler", () => ({ mcpToolByName: () => undefined }));
vi.mock("@/server/dispatch/assistant/memory", async (orig) => ({
  ...(await orig<typeof import("@/server/dispatch/assistant/memory")>()),
  listMemories: vi.fn(async () => []),
}));
vi.mock("@/server/dispatch/assistant/time-zone", () => ({ askerTimeZone: vi.fn(async () => "America/New_York") }));

import { OS_MAX_ATTEMPTS, claimNext, failUpload, submitTranscript } from "@/server/os/worker";
import { systemFor } from "@/server/os/assistant";
import type { OsActor } from "@/server/os/auth";

const NOW = new Date("2026-12-22T12:00:00Z");
const LONG_AGO = new Date("2026-12-22T06:00:00Z"); // past the 3-hour stale window

beforeEach(() => {
  db.uploads = [];
  db.meetings = [];
});

describe("a dead claim", () => {
  it("is retaken while it has attempts left", async () => {
    db.uploads = [{ id: "u1", status: "PROCESSING", claimedAt: LONG_AGO, attempts: 1, meetingId: "m1", audioDeletedAt: null }];
    const claim = await claimNext(NOW);
    expect(claim?.uploadId).toBe("u1");
    expect(db.uploads[0].attempts).toBe(2);
  });

  it("that has used every attempt fails for good, and so does its meeting", async () => {
    db.uploads = [{ id: "u1", status: "PROCESSING", claimedAt: LONG_AGO, attempts: OS_MAX_ATTEMPTS, meetingId: "m1", audioDeletedAt: null }];
    db.meetings = [{ id: "m1", status: "AWAITING_TRANSCRIPT", summaryError: null }];
    expect(await claimNext(NOW)).toBeNull();
    expect(db.uploads[0].status).toBe("FAILED");
    expect(db.uploads[0].attempts).toBe(OS_MAX_ATTEMPTS);
    expect(db.meetings[0].status).toBe("ERROR");
    expect(db.meetings[0].summaryError).toMatch(/Transcription failed/);
  });
});

describe("a claim that was taken again (§430)", () => {
  it("refuses the first worker's late transcript and failure, and lets the new claim finish", async () => {
    db.uploads = [{ id: "u1", status: "PROCESSING", claimedAt: LONG_AGO, attempts: 1, meetingId: "m1", audioDeletedAt: null }];
    db.meetings = [{ id: "m1", status: "AWAITING_TRANSCRIPT", summaryError: null }];
    const oldToken = LONG_AGO.toISOString();
    const retaken = await claimNext(NOW);
    expect(retaken?.claimToken).toBe(NOW.toISOString());

    const status = (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number }) => e.status ?? -1);
    expect(await status(failUpload("u1", "late crash", oldToken))).toBe(409);
    expect(await status(submitTranscript("u1", { segments: [], turns: [] }, oldToken))).toBe(409);
    expect(db.uploads[0]).toMatchObject({ status: "PROCESSING", claimedAt: NOW });
    expect(db.meetings[0].status).toBe("AWAITING_TRANSCRIPT");

    await submitTranscript("u1", { segments: [], turns: [] }, retaken!.claimToken);
    expect(db.uploads[0].status).toBe("COMPLETED");
  });
});

describe("a suspended business (§430)", () => {
  it("has its queued recordings left alone", async () => {
    db.uploads = [{ id: "u1", status: "QUEUED", claimedAt: null, attempts: 0, meetingId: "m1", audioDeletedAt: null, suspended: true }];
    expect(await claimNext(NOW)).toBeNull();
    expect(db.uploads[0].status).toBe("QUEUED");
  });
});

describe("the worker's last failure", () => {
  it("puts the meeting in ERROR with the reason", async () => {
    db.uploads = [{ id: "u1", status: "PROCESSING", claimedAt: NOW, attempts: OS_MAX_ATTEMPTS, meetingId: "m1", audioDeletedAt: null }];
    db.meetings = [{ id: "m1", status: "AWAITING_TRANSCRIPT", summaryError: null }];
    expect(await failUpload("u1", "whisper crashed")).toEqual({ final: true });
    expect(db.meetings[0]).toMatchObject({ status: "ERROR", summaryError: "Transcription failed: whisper crashed" });
  });

  it("leaves the meeting waiting when there is another attempt", async () => {
    db.uploads = [{ id: "u1", status: "PROCESSING", claimedAt: NOW, attempts: 1, meetingId: "m1", audioDeletedAt: null }];
    db.meetings = [{ id: "m1", status: "AWAITING_TRANSCRIPT", summaryError: null }];
    expect(await failUpload("u1", "whisper crashed")).toEqual({ final: false });
    expect(db.meetings[0].status).toBe("AWAITING_TRANSCRIPT");
  });
});

describe("the phone assistant's clock", () => {
  it("is the person's own timezone", async () => {
    const actor = { userId: "u1", workspaceId: "w1", user: { id: "u1", name: "Dan", email: "dan@x.test" } } as unknown as OsActor;
    const about = (await systemFor(actor)).map((b) => b.text).join("\n");
    expect(about).toContain("(America/New_York)");
    expect(about).not.toContain("UK time");
  });
});

describe("a tool error the phone assistant sees", () => {
  it("never carries a Prisma message to the model", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "assistant.ts"), "utf8");
    const at = src.indexOf("That lookup failed: something went wrong on our side.");
    expect(at, "the database-error branch is missing").toBeGreaterThan(-1);
    expect(src.slice(at - 300, at)).toMatch(/if \(isDatabaseError\(err\)\)/);
  });
});
