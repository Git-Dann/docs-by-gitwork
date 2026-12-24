/** Recordings made in the Foundry app (§491): who may send one, and what a question about one may read. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  upload: vi.fn(), meeting: vi.fn(), workspace: vi.fn(), complete: vi.fn(), ai: vi.fn(), gate: vi.fn(),
  Forbidden: class extends Error { status = 403; },
  Ingest: class extends Error { constructor(m: string, public status: number) { super(m); } },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { osUpload: { findFirst: h.upload }, meeting: { findFirst: h.meeting }, workspace: { findUnique: h.workspace } } }));
vi.mock("@/server/auth/effective-user", () => ({ canGenerateAi: () => true, ForbiddenError: h.Forbidden }));
vi.mock("@/server/client-assignments", () => ({ assertClientAccess: vi.fn() }));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: vi.fn() }));
vi.mock("@/server/os/filing", () => ({}));
vi.mock("@/server/os/ingest", () => ({ completeUpload: h.complete, OsIngestError: h.Ingest }));
vi.mock("@/server/os/meetings", () => ({ ownOsMeetings: (a: { userId: string; workspaceId: string }) => ({ workspaceId: a.workspaceId, ownerUserId: a.userId, source: "FOUNDRY_OS" }) }));
vi.mock("@/server/os/speakers", () => ({}));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({ assertAssistantAvailable: h.gate }));
vi.mock("@/server/ai-provider", () => ({ completeText: h.ai, resolveAiConfig: (w: { key?: string }) => ({ apiKey: w.key ?? null }) }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { asRecorder, finishUpload } from "@/server/recordings";
import { ASK_SYSTEM, askRecording } from "@/server/recordings-ask";
import { recordingAskSchema } from "@/server/validators";

const sam = (more = {}) => ({ id: "sam", workspaceId: "w", role: "MEMBER", permissions: [], ...more }) as unknown as EffectiveUser;
const asked = [{ role: "user" as const, text: "What did we agree?" }];
const note = { title: "Kick-off", startedAt: new Date("2026-12-24T10:00:00Z"), summary: "They agreed a date.", transcriptText: "Speaker 1: The fifth.", client: null };

beforeEach(() => {
  vi.resetAllMocks();
  h.complete.mockResolvedValue({ jobId: "u" });
  h.meeting.mockResolvedValue(note);
  h.workspace.mockResolvedValue({ key: "k" });
  h.ai.mockResolvedValue("The fifth.");
});

describe("sending one", () => {
  it("is refused to a guest and to someone viewing as another person", () => {
    expect(() => asRecorder(sam({ role: "GUEST" }))).toThrow(h.Forbidden);
    expect(() => asRecorder(sam({ previewedBy: "admin" }))).toThrow(h.Forbidden);
  });

  it("answers with the recording's id once it is complete, looked up as the caller's own", async () => {
    h.upload.mockResolvedValue({ meetingId: "m" });
    expect(await finishUpload(asRecorder(sam()), "u")).toEqual({ uploadId: "u", recordingId: "m" });
    expect(h.upload).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "u", userId: "sam", workspaceId: "w" } }));
  });

  it("is a 404 when it was deleted in between", async () => {
    h.upload.mockResolvedValue(null);
    await expect(finishUpload(asRecorder(sam()), "u")).rejects.toMatchObject({ status: 404 });
  });
});

describe("asking about one", () => {
  it("reads only the caller's own recording, and logs the call against the business", async () => {
    expect(await askRecording(sam(), "m", asked)).toBe("The fifth.");
    expect(h.meeting).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "m", workspaceId: "w", ownerUserId: "sam", source: "FOUNDRY_OS" } }));
    const call = h.ai.mock.calls[0][0];
    expect(call).toMatchObject({ system: ASK_SYSTEM, tier: "light", usageContext: { workspaceId: "w" } });
    expect(call.user).toContain("Speaker 1: The fifth.");
    expect(call.user.trimEnd().endsWith("What did we agree?")).toBe(true);
    // What was said never sits with the instructions.
    expect(call.system).not.toContain("The fifth");
  });

  it("never reaches the AI for someone without Dispatch, a view-as, someone else's, or one with no words", async () => {
    h.gate.mockRejectedValueOnce(new h.Forbidden("no"));
    await expect(askRecording(sam(), "m", asked)).rejects.toMatchObject({ status: 403 });
    await expect(askRecording(sam({ previewedBy: "x" }), "m", asked)).rejects.toMatchObject({ status: 403 });
    h.meeting.mockResolvedValueOnce(null);
    await expect(askRecording(sam(), "m", asked)).rejects.toMatchObject({ status: 404 });
    h.meeting.mockResolvedValueOnce({ ...note, transcriptText: null });
    await expect(askRecording(sam(), "m", asked)).rejects.toMatchObject({ status: 409 });
    h.workspace.mockResolvedValueOnce({});
    await expect(askRecording(sam(), "m", asked)).rejects.toMatchObject({ status: 409 });
    expect(h.ai).not.toHaveBeenCalled();
  });

  it("wants a question last", () => {
    expect(recordingAskSchema.safeParse({ messages: asked }).success).toBe(true);
    expect(recordingAskSchema.safeParse({ messages: [...asked, { role: "assistant", text: "The fifth." }] }).success).toBe(false);
    expect(recordingAskSchema.safeParse({ messages: [] }).success).toBe(false);
  });
});
