/** On a client's page, only whoever made a recording is offered its sound (§481). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { osUpload: { findFirst } } }));
vi.mock("@/server/auth/effective-user", () => ({ canGenerateAi: () => true, ForbiddenError: class extends Error {} }));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: vi.fn() }));
vi.mock("@/server/os/filing", () => ({}));
vi.mock("@/server/os/meetings", () => ({}));
vi.mock("@/server/os/speakers", () => ({}));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { recordedLabel } from "@/lib/meeting-status";
import { filedRecordingSound } from "@/server/recordings";

const note = { id: "m", source: "FOUNDRY_OS", ownerUserId: "sam", workspaceId: "w" };
const as = (id: string, more = {}) => ({ id, workspaceId: "w", role: "SUPER_ADMIN", ...more }) as unknown as EffectiveUser;

describe("filedRecordingSound", () => {
  beforeEach(() => { findFirst.mockReset(); findFirst.mockResolvedValue({ audioDeletedAt: null, audioDeleteAfter: new Date("2027-01-22T00:00:00Z") }); });

  it("offers it to whoever made it, until it's deleted", async () => {
    expect(await filedRecordingSound(as("sam"), note)).toEqual({ mine: true, audio: true, audioUntil: "2027-01-22T00:00:00.000Z" });
    findFirst.mockResolvedValue({ audioDeletedAt: new Date(), audioDeleteAfter: new Date() });
    expect(await filedRecordingSound(as("sam"), note)).toEqual({ mine: true, audio: false, audioUntil: null });
  });

  it("not to anyone else: a Super Admin, someone viewing as them, another business, nobody", async () => {
    for (const who of [as("alex"), as("sam", { previewedBy: "alex" }), as("sam", { workspaceId: "other" }), null]) {
      expect(await filedRecordingSound(who, note)).toEqual({ mine: false, audio: false, audioUntil: null });
    }
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("says nothing of a call", async () => expect(await filedRecordingSound(as("sam"), { ...note, source: "GOOGLE_MEET" })).toBeNull());
});

it("a recorded video call isn't called a voice note", () => {
  expect(["VOICE_NOTE", null, "MEETING", "INTERVIEW", "LECTURE"].map(recordedLabel)).toEqual(["Voice note", "Voice note", "Recorded meeting", "Interview", "Recording"]);
});
