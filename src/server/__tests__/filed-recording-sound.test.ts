/** A recording is its maker's to hear, and, once filed under a client, that client's team's (§485). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, meeting, access, Forbidden } = vi.hoisted(() => ({ findFirst: vi.fn(), meeting: vi.fn(), access: vi.fn(), Forbidden: class extends Error {} }));
vi.mock("@/lib/prisma", () => ({ prisma: { osUpload: { findFirst }, meeting: { findFirst: meeting } } }));
vi.mock("@/server/auth/effective-user", () => ({ canGenerateAi: () => true, ForbiddenError: Forbidden }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: access }));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: vi.fn() }));
vi.mock("@/server/os/filing", () => ({}));
vi.mock("@/server/os/meetings", () => ({}));
vi.mock("@/server/os/speakers", () => ({}));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { recordedLabel } from "@/lib/meeting-status";
import { filedRecordingSound, playableRecording } from "@/server/recordings";

const note = { id: "m", source: "FOUNDRY_OS", ownerUserId: "sam", workspaceId: "w", clientId: "northwind" };
const as = (id: string, more = {}) => ({ id, workspaceId: "w", role: "MEMBER", ...more }) as unknown as EffectiveUser;

const until = "2027-01-22T00:00:00.000Z";
const none = { mine: false, allowed: false, audio: false, audioUntil: null };

describe("filedRecordingSound", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    findFirst.mockResolvedValue({ audioDeletedAt: null, audioDeleteAfter: new Date(until) });
    // Alex and Sam's client; nobody else's.
    access.mockImplementation(async (u: { id: string }) => { if (u.id !== "alex") throw new Forbidden(); });
  });

  it("offers it to whoever made it, until it's deleted", async () => {
    expect(await filedRecordingSound(as("sam"), note)).toEqual({ mine: true, allowed: true, audio: true, audioUntil: until });
    findFirst.mockResolvedValue({ audioDeletedAt: new Date(), audioDeleteAfter: new Date() });
    expect(await filedRecordingSound(as("sam"), note)).toEqual({ mine: true, allowed: true, audio: false, audioUntil: null });
  });

  it("and to someone else on that client's team, though it isn't theirs", async () => {
    expect(await filedRecordingSound(as("alex"), note)).toEqual({ mine: false, allowed: true, audio: true, audioUntil: until });
    expect(access).toHaveBeenCalledWith(expect.objectContaining({ id: "alex" }), "northwind");
  });

  it("not to someone off the client, a guest, a view-as, another business, or nobody", async () => {
    for (const who of [as("kit"), as("alex", { role: "GUEST" }), as("alex", { previewedBy: "x" }), as("sam", { previewedBy: "x" }), as("alex", { workspaceId: "other" }), null]) {
      expect(await filedRecordingSound(who, note)).toEqual(none);
    }
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("says nothing of a call", async () => expect(await filedRecordingSound(as("sam"), { ...note, source: "GOOGLE_MEET" })).toBeNull());
});

describe("playing one", () => {
  beforeEach(() => { vi.resetAllMocks(); access.mockResolvedValue(undefined); });

  it("an unfiled one is only its maker's, whoever asks", async () => {
    meeting.mockResolvedValue({ ...note, clientId: null });
    await expect(playableRecording(as("alex"), "m")).rejects.toMatchObject({ status: 404 });
    expect(access).not.toHaveBeenCalled();
    expect(await playableRecording(as("sam"), "m")).toMatchObject({ id: "m" });
  });

  it("off the client is the same 404 as one that isn't there; a broken lookup isn't a yes or a no", async () => {
    meeting.mockResolvedValue(note);
    access.mockRejectedValue(new Forbidden());
    await expect(playableRecording(as("kit"), "m")).rejects.toMatchObject({ status: 404 });
    access.mockRejectedValue(new Error("db down"));
    await expect(playableRecording(as("kit"), "m")).rejects.toThrow("db down");
    meeting.mockResolvedValue(null);
    await expect(playableRecording(as("sam"), "m")).rejects.toMatchObject({ status: 404 });
    expect(meeting).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "m", workspaceId: "w", source: "FOUNDRY_OS" } }));
  });
});

it("a recorded video call isn't called a voice note", () => {
  expect(["VOICE_NOTE", null, "MEETING", "INTERVIEW", "LECTURE"].map(recordedLabel)).toEqual(["Voice note", "Voice note", "Recorded meeting", "Interview", "Recording"]);
});
