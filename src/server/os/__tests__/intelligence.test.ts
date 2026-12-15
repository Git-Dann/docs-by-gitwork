/**
 * Foundry OS steps 3, 4 and 12 to 14 (§231): the parts with no model in the loop. The speaker
 * merge, the guard on Claude's reply, the worker's secret, and the approval claim that stops a
 * double tap running a change twice.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ pendingClaims: 0, memoriesDeleted: 0 }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    osPendingAction: { updateMany: vi.fn(async () => ({ count: db.pendingClaims })) },
    // The phone's memory is the person's Dispatch memory (§375).
    dispatchMemory: { deleteMany: vi.fn(async () => ({ count: db.memoriesDeleted })) },
    osAgentHost: {
      update: vi.fn(async () => ({})),
      findMany: vi.fn(async () => [{ id: "h1", name: "Mac", actions: [], lastSeenAt: new Date(1_700_000_000_000) }]),
    },
    osAgentSession: {
      findFirst: vi.fn(async () => ({
        id: "s1", hostId: "h1", action: "echo", args: {}, state: "QUEUED", events: [], result: null, approvalId: null,
        userId: "u", workspaceId: "w", idempotencyKey: "k", createdAt: new Date(1_700_000_000_000), updatedAt: new Date(1_700_000_001_000),
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  },
}));
vi.mock("@/server/mcp/handler", () => ({ mcpToolByName: () => undefined }));

import { flattenTranscript, mergeSpeakers } from "@/server/os/transcript";
import { normaliseAnalysis } from "@/server/os/analysis";
import { isWorker } from "@/server/os/worker";
import { chat, deleteMemory, resolvePending } from "@/server/os/assistant";
import { OsIngestError } from "@/server/os/ingest";
import { listHosts, nextSession } from "@/server/os/agent";
import type { OsActor } from "@/server/os/auth";

const actor = { userId: "u", workspaceId: "w", user: { name: "Dan" } } as unknown as OsActor;
const statusOf = async (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof OsIngestError ? e.status : -1));

beforeEach(() => {
  db.pendingClaims = 0;
  db.memoriesDeleted = 0;
});

describe("mergeSpeakers", () => {
  it("gives each line the speaker it overlaps most, labelled in order of appearance", () => {
    const out = mergeSpeakers(
      [
        { start: 0, end: 3, text: " Morning all." },
        { start: 3.2, end: 6, text: "Shall we start?" },
        { start: 7, end: 9, text: "Yes, go." },
        { start: 9, end: 10, text: "   " },
        { start: 20, end: 22, text: "Anyone else?" },
      ],
      [
        { start: 0, end: 6.5, speaker: "SPEAKER_03" },
        { start: 6.5, end: 9.5, speaker: "SPEAKER_00" },
      ],
    );
    expect(out.map((e) => [e.speaker, e.text])).toEqual([
      ["Speaker 1", "Morning all. Shall we start?"],
      ["Speaker 2", "Yes, go."],
      ["Speaker 2", "Anyone else?"],
    ]);
    expect(flattenTranscript(out).split("\n")[0]).toBe("Speaker 1: Morning all. Shall we start?");
  });

  it("with no diarisation everything is Speaker 1, and nothing is dropped", () => {
    expect(mergeSpeakers([{ start: 0, end: 1, text: "Hi" }, { start: 5, end: 6, text: "Bye" }], []).map((e) => e.speaker)).toEqual(["Speaker 1", "Speaker 1"]);
  });
});

describe("normaliseAnalysis", () => {
  it("keeps well-formed entries and drops junk", () => {
    const a = normaliseAnalysis({
      summary: " We agreed the launch. ",
      decisions: [{ text: "Launch on Friday" }, { text: "" }, "nonsense"],
      actionItems: [
        { title: "Send the deck", owner: "Sam", dueDate: "2026-12-11", confidence: "high" },
        { title: "Chase legal", dueDate: "next week", confidence: "certain" },
        { detail: "no title" },
      ],
      people: [{ name: "Sam", evidence: "Sam: I'll send it" }, { role: "nameless" }],
      dates: [{ date: "2026-13-40", text: "Friday", what: "launch" }],
    });
    expect(a?.summary).toBe("We agreed the launch.");
    expect(a?.decisions).toEqual([{ text: "Launch on Friday", speaker: null }]);
    expect(a?.actionItems.map((i) => [i.title, i.dueDate, i.confidence])).toEqual([
      ["Send the deck", "2026-12-11", "high"],
      ["Chase legal", null, "low"],
    ]);
    expect(a?.people).toHaveLength(1);
    expect(a?.dates[0].date).toBeNull();
    expect(a?.followUps).toEqual([]);
  });

  it("no summary means the reply is unusable", () => {
    expect(normaliseAnalysis({ decisions: [] })).toBeNull();
    expect(normaliseAnalysis(null)).toBeNull();
  });
});

describe("isWorker", () => {
  const secret = "s".repeat(40);
  const req = (auth?: string) => new Request("https://x/api/os/v1/worker/claim", { headers: auth ? { authorization: auth } : {} });
  it("needs the exact secret, and refuses everything when the secret is unset or short", () => {
    expect(isWorker(req(`Bearer ${secret}`), secret)).toBe(true);
    expect(isWorker(req(`Bearer ${secret}x`), secret)).toBe(false);
    expect(isWorker(req(), secret)).toBe(false);
    expect(isWorker(req("Bearer "), undefined)).toBe(false);
    expect(isWorker(req("Bearer short"), "short")).toBe(false);
  });
});

describe("assistant guards", () => {
  it("an expired or already-answered approval is a 410 and runs nothing", async () => {
    expect(await statusOf(resolvePending(actor, "p1", true))).toBe(410);
  });
  it("the last message must be the person's", async () => {
    expect(await statusOf(chat(actor, [{ role: "assistant", text: "Hello" }]))).toBe(400);
  });
  it("forgetting someone else's memory is a 404", async () => {
    expect(await statusOf(deleteMemory(actor, "m1"))).toBe(404);
  });
});

describe("agent wire format", () => {
  it("sends times as epoch milliseconds, as the phone and host expect", async () => {
    const [h] = await listHosts(actor);
    expect(h.lastSeenAt).toBe(1_700_000_000_000);
    const s = await nextSession({ hostId: "h1", userId: "u", workspaceId: "w" });
    expect(s).toMatchObject({ id: "s1", state: "WORKING", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_001_000, pendingApproval: null });
    expect(s).not.toHaveProperty("userId");
    expect(s).not.toHaveProperty("idempotencyKey");
  });
});
