/**
 * A transcript made on the phone (§443): taken while the upload waits, or once the worker has
 * given up; never over a claim or a finished transcript; only for the person's own upload.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ upload: {} as Row, meeting: {} as Row, claimedMeanwhile: false }));
const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => (v && typeof v === "object" ? (v as { in: unknown[] }).in.includes(row[k]) : row[k] === v));

vi.mock("@/lib/prisma", () => {
  const prisma = {
    osUpload: {
      findFirst: async ({ where }: { where: Row }) => (matches(db.upload, where) ? { ...db.upload } : null),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (db.claimedMeanwhile) db.upload.status = "PROCESSING";
        if (!matches(db.upload, where)) return { count: 0 };
        Object.assign(db.upload, data);
        return { count: 1 };
      },
    },
    meeting: {
      update: async ({ data }: { data: Row }) => Object.assign(db.meeting, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const count = matches(db.meeting, where) ? 1 : 0;
        if (count) Object.assign(db.meeting, data);
        return { count };
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: vi.fn(async () => ({ ok: true })) }));

import { analyseOsMeeting } from "@/server/os/analysis";
import type { OsActor } from "@/server/os/auth";
import { submitPhoneTranscript } from "@/server/os/worker";

const me = { userId: "u1", workspaceId: "w1" } as OsActor;
const body = {
  segments: [{ start: 0, end: 2, text: "Shall we start?" }, { start: 3, end: 5, text: "Yes, go ahead." }],
  turns: [{ start: 0, end: 2.5, speaker: "a" }, { start: 2.5, end: 6, speaker: "b" }],
};
const status = (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status ?? -1);

beforeEach(() => {
  vi.mocked(analyseOsMeeting).mockClear();
  db.upload = { id: "up1", userId: "u1", workspaceId: "w1", status: "QUEUED", meetingId: "m1" };
  db.meeting = { id: "m1", status: "AWAITING_TRANSCRIPT", summaryError: null, transcriptText: null };
  db.claimedMeanwhile = false;
});

describe("a transcript from the phone", () => {
  it("is stored with its speakers and analysed", async () => {
    expect(await submitPhoneTranscript(me, "up1", body)).toMatchObject({ lines: 2, analysis: { ok: true } });
    expect(db.upload.status).toBe("COMPLETED");
    expect(db.meeting.status).toBe("TRANSCRIBED");
    expect(db.meeting.transcriptText).toContain("Shall we start?");
    expect((db.meeting.transcriptData as { speaker: string }[]).map((l) => l.speaker)).toEqual(["Speaker 1", "Speaker 2"]);
    expect(analyseOsMeeting).toHaveBeenCalledWith("m1");
  });

  it("rescues an upload the worker gave up on, and clears its error", async () => {
    db.upload.status = "FAILED";
    Object.assign(db.meeting, { status: "ERROR", summaryError: "Transcription failed: whisper crashed" });
    await submitPhoneTranscript(me, "up1", body);
    expect(db.meeting).toMatchObject({ status: "TRANSCRIBED", summaryError: null });
  });

  it.each(["RECEIVING", "PROCESSING", "COMPLETED"])("is refused with 409 when the upload is %s", async (s) => {
    db.upload.status = s;
    expect(await status(submitPhoneTranscript(me, "up1", body))).toBe(409);
    expect(db.meeting.status).toBe("AWAITING_TRANSCRIPT");
  });

  it("loses to a worker that claims it in the same moment", async () => {
    db.claimedMeanwhile = true;
    expect(await status(submitPhoneTranscript(me, "up1", body))).toBe(409);
    expect(db.meeting.status).toBe("AWAITING_TRANSCRIPT");
    expect(analyseOsMeeting).not.toHaveBeenCalled();
  });

  it("is a 404 for someone else's upload, or the same person in another business", async () => {
    expect(await status(submitPhoneTranscript({ ...me, userId: "u2" }, "up1", body))).toBe(404);
    expect(await status(submitPhoneTranscript({ ...me, workspaceId: "w2" }, "up1", body))).toBe(404);
  });

  const silent = { segments: [{ start: 0, end: 1, text: " " }], turns: [] };

  it("with no words says nothing was heard, and the worker may still find some (§492)", async () => {
    expect(await submitPhoneTranscript(me, "up1", silent)).toMatchObject({ lines: 0, analysis: { ok: false } });
    expect(db.meeting.status).toBe("NO_TRANSCRIPT");
    expect(db.upload.status).toBe("QUEUED");
    expect(analyseOsMeeting).not.toHaveBeenCalled();
    await submitPhoneTranscript(me, "up1", body);
    expect(db.meeting.status).toBe("TRANSCRIBED");
  });

  it("with no words never replaces words that arrived first", async () => {
    Object.assign(db.meeting, { status: "ERROR", transcriptText: "Speaker 1: Shall we start?" });
    await submitPhoneTranscript(me, "up1", silent);
    expect(db.meeting.status).toBe("ERROR");
    db.upload.status = "PROCESSING";
    expect(await status(submitPhoneTranscript(me, "up1", silent))).toBe(409);
  });
});
