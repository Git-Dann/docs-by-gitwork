/** Bookmarks made while recording (§492): kept in order, once each, and only on the person's own recording. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateMany, findFirst } = vi.hoisted(() => ({ updateMany: vi.fn(), findFirst: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { osUpload: { updateMany }, meeting: { findFirst } } }));

import type { OsActor } from "@/server/os/auth";
import { getOsMeeting, setOsBookmarks } from "@/server/os/meetings";
import { osRecordingPatchSchema } from "@/server/validators";

const me = { userId: "u1", workspaceId: "w1" } as OsActor;
beforeEach(() => updateMany.mockReset().mockResolvedValue({ count: 1 }));

describe("bookmarks", () => {
  it("are kept in order, once each, on the caller's own recording", async () => {
    expect(await setOsBookmarks(me, "m1", [9000, 1000, 9000])).toEqual({ bookmarks: [1000, 9000] });
    expect(updateMany).toHaveBeenCalledWith({ where: { meetingId: "m1", userId: "u1", workspaceId: "w1" }, data: { bookmarks: [1000, 9000] } });
  });

  it("are a 404 on anyone else's", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await expect(setOsBookmarks(me, "m2", [1])).rejects.toMatchObject({ status: 404 });
  });

  it("come back with what was being said, beside the audio's dates", async () => {
    findFirst.mockResolvedValue({ id: "m1", transcriptData: [{ speaker: "Speaker 1", text: "Friday, then.", startTime: 8, endTime: 10 }], osUpload: { id: "up1", audioDeletedAt: null, bookmarks: [1000, 9000] } });
    expect(await getOsMeeting(me, "m1")).toMatchObject({ osUpload: { id: "up1", audioDeletedAt: null }, bookmarks: [{ at: 1000, words: null }, { at: 9000, words: "Friday, then." }] });
    findFirst.mockResolvedValue({ id: "m1", transcriptData: null, osUpload: null });
    expect(await getOsMeeting(me, "m1")).toMatchObject({ osUpload: null, bookmarks: [] });
  });

  it("are whole milliseconds, and can be a change on their own", () => {
    expect(osRecordingPatchSchema.safeParse({ bookmarks: [] }).success).toBe(true);
    for (const bad of [{}, { bookmarks: [-1] }, { bookmarks: [1.5] }]) expect(osRecordingPatchSchema.safeParse(bad).success).toBe(false);
  });
});
