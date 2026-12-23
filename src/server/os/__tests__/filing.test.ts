/** Filing a recording under a client (§449): only your own, only a client you can open, and never onto a wiki by accident. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  meeting: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  osUpload: { findFirst: vi.fn(), deleteMany: vi.fn() },
  knowledgeChunk: { deleteMany: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  workspaceClient: { findFirst: vi.fn(), findMany: vi.fn() },
  clientAssignment: { findFirst: vi.fn(), findMany: vi.fn() },
  placement: { findMany: vi.fn() },
}));
const analyse = vi.hoisted(() => vi.fn());
const unstore = vi.hoisted(() => vi.fn());
const forgetFacts = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/blob-storage", () => ({ deleteStoredUpload: unstore, placeUpload: vi.fn() }));
vi.mock("@/server/client-facts/extract", () => ({ removeSourceFacts: forgetFacts }));
vi.mock("@/server/os/analysis", () => ({ analyseOsMeeting: analyse }));

import type { EffectiveUser } from "@/server/auth/effective-user";
import { deleteOsRecording, fileOsMeeting, fileOsUpload, filingClients, renameOsMeeting } from "@/server/os/filing";
import { asRecorder, changeRecording, loadRecordings, retryRecordingSummary } from "@/server/recordings";

const user = (over: Partial<EffectiveUser> = {}) => ({ id: "u1", email: "a@b.c", role: "STAFF", permissions: [], workspaceId: "w1", ...over }) as EffectiveUser;
const actor = (over: Partial<EffectiveUser> = {}) => ({ user: user(over), userId: "u1", workspaceId: "w1" });
const own = { workspaceId: "w1", ownerUserId: "u1", source: "FOUNDRY_OS" };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  unstore.mockResolvedValue(true);
  db.placement.findMany.mockResolvedValue([]);
  db.clientAssignment.findMany.mockResolvedValue([]);
  db.meeting.findFirst.mockResolvedValue({ id: "m1", clientId: null, source: "FOUNDRY_OS", ownerUserId: "u1" });
  db.meeting.findUnique.mockResolvedValue({ client: { id: "c1", name: "Northwind", slug: "northwind" } });
  db.meeting.update.mockResolvedValue({ id: "m1" });
  db.workspaceClient.findFirst.mockResolvedValue({ id: "c1" });
});

describe("filing", () => {
  it("files your own recording under a client you're assigned to", async () => {
    db.clientAssignment.findFirst.mockResolvedValue({ id: "a1" });
    await expect(fileOsMeeting(actor(), "m1", "c1")).resolves.toEqual({ client: { id: "c1", name: "Northwind", slug: "northwind" } });
    expect(db.meeting.findFirst.mock.calls[0][0].where).toEqual({ id: "m1", ...own });
    expect(db.meeting.update.mock.calls[0][0].data).toEqual({ clientId: "c1", sharedWithClientAt: null });
  });

  it("refuses a client you can't open, before touching the recording", async () => {
    db.clientAssignment.findFirst.mockResolvedValue(null);
    await expect(fileOsMeeting(actor(), "m1", "c9")).rejects.toMatchObject({ status: 403 });
    expect(db.meeting.findFirst).not.toHaveBeenCalled();
    expect(db.meeting.update).not.toHaveBeenCalled();
  });

  it("someone else's recording is a 404, for a Super Admin too", async () => {
    db.meeting.findFirst.mockResolvedValue(null);
    await expect(fileOsMeeting(actor({ role: "SUPER_ADMIN" }), "m2", "c1")).rejects.toMatchObject({ status: 404 });
    expect(db.meeting.update).not.toHaveBeenCalled();
  });

  it("another business's client is refused", async () => {
    db.workspaceClient.findFirst.mockResolvedValue(null);
    await expect(fileOsMeeting(actor({ role: "SUPER_ADMIN" }), "m1", "other")).rejects.toMatchObject({ status: 422 });
    expect(db.meeting.update).not.toHaveBeenCalled();
  });

  it("taking it back needs no client access, and takes it off the wiki", async () => {
    db.meeting.findFirst.mockResolvedValue({ id: "m1", clientId: "c1", source: "FOUNDRY_OS", ownerUserId: "u1" });
    db.meeting.findUnique.mockResolvedValue({ client: null });
    await expect(fileOsMeeting(actor(), "m1", null)).resolves.toEqual({ client: null });
    expect(db.meeting.update.mock.calls[0][0].data).toEqual({ clientId: null, sharedWithClientAt: null });
  });

  it("filing it where it already is leaves the wiki alone", async () => {
    db.clientAssignment.findFirst.mockResolvedValue({ id: "a1" });
    db.meeting.findFirst.mockResolvedValue({ id: "m1", clientId: "c1", source: "FOUNDRY_OS", ownerUserId: "u1" });
    await fileOsMeeting(actor(), "m1", "c1");
    expect(db.meeting.update.mock.calls[0][0].data).toEqual({ clientId: "c1" });
  });

  it("by upload: 404 for someone else's, 409 until it has finished uploading", async () => {
    db.osUpload.findFirst.mockResolvedValueOnce(null);
    await expect(fileOsUpload(actor(), "up1", "c1")).rejects.toMatchObject({ status: 404 });
    expect(db.osUpload.findFirst.mock.calls[0][0].where).toEqual({ id: "up1", userId: "u1", workspaceId: "w1" });
    db.osUpload.findFirst.mockResolvedValueOnce({ meetingId: null });
    await expect(fileOsUpload(actor(), "up1", "c1")).rejects.toMatchObject({ status: 409 });
  });

  it("offers only the clients you can open", async () => {
    db.clientAssignment.findMany.mockResolvedValue([{ clientId: "c1" }]);
    await filingClients(user());
    expect(db.workspaceClient.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "w1", hidden: false, id: { in: ["c1"] } });
    await filingClients(user({ role: "SUPER_ADMIN" }));
    expect(db.workspaceClient.findMany.mock.calls[1][0].where).toEqual({ workspaceId: "w1", hidden: false });
  });
});

describe("deleting and renaming", () => {
  const source = { workspaceId: "w1", sourceType: "meeting", sourceId: "m1" };

  it("deletes your own for good, with its audio and what was learned from it", async () => {
    db.osUpload.findFirst.mockResolvedValue({ id: "up1", meetingId: "m1", segments: [{ storageKey: "k1" }, { storageKey: null }] });
    await expect(deleteOsRecording(actor(), { uploadId: "up1" })).resolves.toEqual({ deleted: true });
    expect(db.osUpload.findFirst.mock.calls[0][0].where).toEqual({ id: "up1", userId: "u1", workspaceId: "w1" });
    expect(db.meeting.findFirst.mock.calls[0][0].where).toEqual({ id: "m1", ...own });
    expect(db.meeting.deleteMany).toHaveBeenCalledWith({ where: { id: "m1" } });
    expect(db.osUpload.deleteMany).toHaveBeenCalledWith({ where: { id: "up1" } });
    expect(forgetFacts).toHaveBeenCalledWith("w1", "meeting", ["m1"]);
    expect(db.knowledgeChunk.deleteMany).toHaveBeenCalledWith({ where: source });
    expect(unstore.mock.calls[0][0]).toBe("k1");
    const [locked] = db.$queryRaw.mock.invocationCallOrder;
    expect(db.$queryRaw.mock.calls[0][0].join("?")).toMatch(/FOR UPDATE/);
    expect(locked).toBeLessThan(db.osUpload.findFirst.mock.invocationCallOrder[1]); // read again under the lock
  });

  it("says so, and keeps the recording, when its audio won't go", async () => {
    db.osUpload.findFirst.mockResolvedValue({ id: "up1", meetingId: "m1", segments: [{ storageKey: "k1" }, { storageKey: "k2" }] });
    unstore.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(deleteOsRecording(actor(), { uploadId: "up1" })).rejects.toMatchObject({ status: 503 });
    expect(db.meeting.deleteMany).not.toHaveBeenCalled();
    expect(db.osUpload.deleteMany).not.toHaveBeenCalled();
    expect(forgetFacts).not.toHaveBeenCalled();
  });

  it("does nothing to someone else's, or to one already gone", async () => {
    db.osUpload.findFirst.mockResolvedValue(null);
    db.meeting.findFirst.mockResolvedValue(null);
    await expect(deleteOsRecording(actor({ role: "SUPER_ADMIN" }), { meetingId: "m2" })).resolves.toEqual({ deleted: false });
    expect(db.meeting.deleteMany).not.toHaveBeenCalled();
    expect(db.osUpload.deleteMany).not.toHaveBeenCalled();
    expect(unstore).not.toHaveBeenCalled();
  });

  it("deletes an upload that never finished", async () => {
    db.osUpload.findFirst.mockResolvedValue({ id: "up1", meetingId: null, segments: [] });
    await expect(deleteOsRecording(actor(), { uploadId: "up1" })).resolves.toEqual({ deleted: true });
    expect(db.meeting.deleteMany).not.toHaveBeenCalled();
  });

  it("renames only your own", async () => {
    db.meeting.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(renameOsMeeting(actor(), { uploadId: "up1" }, "Kick-off")).resolves.toEqual({ title: "Kick-off" });
    expect(db.meeting.updateMany.mock.calls[0][0].where).toEqual({ osUpload: { id: "up1" }, ...own });
    await expect(renameOsMeeting(actor(), { meetingId: "m2" }, "x")).rejects.toMatchObject({ status: 404 });
  });

  it("a refused client leaves the name alone too", async () => {
    await expect(changeRecording(actor(), "m1", { title: "New", clientId: "c9" })).rejects.toMatchObject({ status: 403 });
    expect(db.meeting.updateMany).not.toHaveBeenCalled();
  });

  it("moving it forgets what was learned for the last client", async () => {
    db.meeting.findFirst.mockResolvedValue({ id: "m1", clientId: "c1", source: "FOUNDRY_OS", ownerUserId: "u1" });
    await fileOsMeeting(actor(), "m1", null);
    expect(forgetFacts).toHaveBeenCalledWith("w1", "meeting", ["m1"]);
  });
});

describe("the web page", () => {
  it("refuses a guest and a view-as preview", async () => {
    expect(() => asRecorder(user({ role: "GUEST" }))).toThrow(/own team/);
    await expect(loadRecordings(user({ previewedBy: "u9" } as unknown as Partial<EffectiveUser>))).rejects.toMatchObject({ status: 403 });
    expect(db.meeting.findMany).not.toHaveBeenCalled();
  });

  it("writes a summary again only when it failed, and only with Use AI", async () => {
    await expect(retryRecordingSummary(user(), "m1")).rejects.toMatchObject({ status: 403 });
    const ai = user({ permissions: ["ai.generate"] });
    db.meeting.findFirst.mockResolvedValue({ id: "m1", status: "SUMMARISED" });
    await expect(retryRecordingSummary(ai, "m1")).rejects.toMatchObject({ status: 409 });
    expect(analyse).not.toHaveBeenCalled();
    db.meeting.findFirst.mockResolvedValue({ id: "m1", status: "ERROR" });
    analyse.mockResolvedValue({ ok: false, reason: "The AI call failed. It will be retried." });
    await expect(retryRecordingSummary(ai, "m1")).rejects.toMatchObject({ status: 422 });
  });
});
