/** Hearing a recording on the web, and naming who's in it (§465). Both only ever for its owner. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  meeting: { findFirst: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
  meetingActionItem: { update: vi.fn() },
  osUploadSegment: { findUnique: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { osRecordingAudio, parseRange, readWav, wavHeader } from "@/server/os/audio";
import { nameOsSpeakers } from "@/server/os/speakers";

const actor = { user: { id: "u1" } as EffectiveUser, userId: "u1", workspaceId: "w1" };
const rec = { id: "m1", workspaceId: "w1" };
const own = { workspaceId: "w1", ownerUserId: "u1", source: "FOUNDRY_OS" };

/** 16 kHz mono 16-bit, as the phone writes it. */
const fmt = Buffer.from([1, 0, 1, 0, 0x80, 0x3e, 0, 0, 0, 0x7d, 0, 0, 2, 0, 16, 0]);
const wav = (...sound: number[]) => Buffer.concat([wavHeader(fmt, sound.length), Buffer.from(sound)]);
const pieces: Record<string, Buffer> = { a: wav(1, 2, 3, 4), b: wav(5, 6, 7, 8), c: wav(9, 10) };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  db.meeting.findFirst.mockResolvedValue({ id: "m1", osUpload: { audioDeletedAt: null, segments: Object.entries(pieces).map(([id, b]) => ({ id, bytes: b.length })) } });
  db.osUploadSegment.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({ storageKey: null, data: pieces[where.id] }));
});

const bytes = async (r: Response) => [...new Uint8Array(await r.arrayBuffer())];

describe("audio", () => {
  it("joins the pieces into one WAV whose header matches its length", async () => {
    const r = await osRecordingAudio(rec, null);
    const all = Buffer.from(await bytes(r));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-length")).toBe(String(all.length));
    expect(readWav(all)).toMatchObject({ offset: 44, length: 10 });
    expect([...all.subarray(44)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(db.meeting.findFirst.mock.calls[0][0].where).toEqual({ ...rec, source: "FOUNDRY_OS" });
  });

  it("every range is the same bytes as that part of the whole", async () => {
    const all = await bytes(await osRecordingAudio(rec, null));
    for (let s = 40; s < all.length; s++)
      for (let e = s; e < all.length; e++) {
        const r = await osRecordingAudio(rec, `bytes=${s}-${e}`);
        expect(r.status).toBe(206);
        expect(r.headers.get("content-range")).toBe(`bytes ${s}-${e}/${all.length}`);
        expect(await bytes(r)).toEqual(all.slice(s, e + 1));
      }
  });

  it("reads only the pieces a range needs", async () => {
    await bytes(await osRecordingAudio(rec, "bytes=52-53"));
    expect(db.osUploadSegment.findUnique.mock.calls.map((c) => c[0].where.id)).toEqual(["a", "c"]); // the first for its format
  });

  it("a missing one is a 404, deleted audio a 410, past the end a 416", async () => {
    expect((await osRecordingAudio(rec, "bytes=999-")).status).toBe(416);
    db.meeting.findFirst.mockResolvedValueOnce({ osUpload: { audioDeletedAt: new Date(), segments: [{ id: "a", bytes: 48 }] } });
    await expect(osRecordingAudio(rec, null)).rejects.toMatchObject({ status: 410 });
    db.meeting.findFirst.mockResolvedValueOnce(null);
    await expect(osRecordingAudio({ ...rec, id: "m2" }, null)).rejects.toMatchObject({ status: 404 });
  });

  it("reads ranges as browsers write them", () => {
    expect(parseRange("bytes=0-", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=-4", 10)).toEqual({ start: 6, end: 9 });
    expect(parseRange("bytes=2-99", 10)).toEqual({ start: 2, end: 9 });
    expect(parseRange("bytes=0-1,4-5", 10)).toBeNull();
    expect(readWav(Buffer.from("not a wav"))).toBeNull();
  });
});

describe("naming speakers", () => {
  beforeEach(() =>
    db.meeting.findUniqueOrThrow.mockResolvedValue({
      transcriptData: [
        { speaker: "Speaker 1", voice: "SPEAKER_00", text: "I'll send it", startTime: 0, endTime: 1 },
        { speaker: "Speaker 2", voice: "SPEAKER_01", text: "Thanks", startTime: 1, endTime: 2 },
      ],
      summary: "Speaker 1 will send it.",
      decisions: ["Speaker 1 sends it"],
      analysis: { people: [{ name: "Speaker 1" }] },
      actionItems: [
        { id: "i1", title: "Send it", text: "Speaker 1 sends it", owner: "Speaker 1" },
        { id: "i2", title: "Wait", text: "Wait", owner: null },
      ],
    }),
  );

  it("changes the transcript and the notes written from it", async () => {
    await expect(nameOsSpeakers(actor, { uploadId: "up1" }, { SPEAKER_00: "Sam" })).resolves.toMatchObject({ speakers: [{ name: "Sam" }, { name: "Speaker 2" }] });
    expect(db.meeting.findFirst.mock.calls[0][0].where).toEqual({ osUpload: { id: "up1" }, ...own });
    expect(db.meeting.update.mock.calls[0][0].data).toMatchObject({
      transcriptText: "Sam: I'll send it\nSpeaker 2: Thanks",
      summary: "Sam will send it.",
      decisions: ["Sam sends it"],
      analysis: { people: [{ name: "Sam" }] },
    });
    expect(db.meetingActionItem.update.mock.calls.map((c) => c[0])).toEqual([{ where: { id: "i1" }, data: { title: "Send it", text: "Sam sends it", owner: "Sam" } }]);
  });

  it("a missing one is a 404, and one with no transcript yet a 409", async () => {
    db.meeting.findUniqueOrThrow.mockResolvedValueOnce({ transcriptData: null, actionItems: [] });
    await expect(nameOsSpeakers(actor, { meetingId: "m1" }, { SPEAKER_00: "Sam" })).rejects.toMatchObject({ status: 409 });
    db.meeting.findFirst.mockResolvedValue(null);
    await expect(nameOsSpeakers(actor, { meetingId: "m2" }, { SPEAKER_00: "Sam" })).rejects.toMatchObject({ status: 404 });
    expect(db.meeting.update).not.toHaveBeenCalled();
  });
});
