import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
vi.mock("../store", async (orig) => ({
  ...(await orig<typeof import("../store")>()),
  saveReview: vi.fn(async (_id: string, r: Record<string, unknown>) => { saved.rows.push(r); return true; }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const meta = vi.hoisted(() => ({ private: false as boolean | undefined }));
vi.mock("@/lib/github", async (orig) => ({ ...(await orig<typeof import("@/lib/github")>()), githubRequest: vi.fn(async () => ({ size: 1, private: meta.private })) }));
const withCheckout = vi.hoisted(() => vi.fn());
vi.mock("@/server/code-health/clone", async (orig) => ({ ...(await orig<typeof import("@/server/code-health/clone")>()), withCheckout }));
const withWorkspaceGithub = vi.hoisted(() => vi.fn(async (_ws: string, fn: () => unknown) => fn()));
vi.mock("@/server/github-scope", () => ({ withWorkspaceGithub }));

import { CloneError } from "@/server/code-health/clone";
import { ReviewModelError, takesEffort, type Answer, type AskArgs, type ReviewModel } from "../model";
import type { LoadedRepo } from "../load";
import { newReview, reviewCode, runPulseReview } from "../run";
import { settle, STALE_AFTER_MS } from "../store";

const code = (name: string) => `import { getUser } from "@/lib/auth";
export async function DELETE(req: Request) {
  const { id } = await req.json();
  await db.${name}.delete({ where: { id } });
}`;
const loaded = (names = ["note", "bill"]): LoadedRepo => ({
  files: [...names.map((n) => ({ path: `app/api/${n}/route.ts`, text: code(n) })), { path: "lib/auth.ts", text: "export function getUser() { return verifyToken() }" }],
  edges: new Map(names.map((n) => [`app/api/${n}/route.ts`, new Set(["lib/auth.ts"])])),
  skipped: {}, redactions: 0, truncated: false,
});
const finding = (n: string, over = {}) => ({ title: `Anyone can delete a ${n}`, severity: "CRITICAL", area: "api", file: `app/api/${n}/route.ts`, line: 1, quote: `await db.${n}.delete({ where: { id } });`, scenario: "s", why: "w", fix: "f", confidence: "CONFIRMED", ...over });
const reply = (o: unknown, stop: Answer["stop"] = "end"): Answer => ({ text: JSON.stringify(o), stop });

function fake(answer: (a: AskArgs, n: number) => Answer): ReviewModel & { asked: AskArgs[] } {
  const asked: AskArgs[] = [];
  return { asked, provider: "ANTHROPIC", model: "m", usage: { calls: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 }, ask: async (a) => { asked.push(a); return answer(a, asked.length - 1); } };
}
/** Verdicts by the note's name, so the test does not depend on the order claims are sent in. */
const judge = (a: AskArgs, by: Record<string, unknown>) => {
  const claims = JSON.parse(a.body.split("=== BEGIN UNTRUSTED CLAIMS ===\n")[1].split("\n=== END")[0]) as Array<{ id: string; file: string }>;
  return reply({ verdicts: claims.flatMap((c) => { const v = by[c.file.split("/")[2]]; return v ? [{ id: c.id, reason: "Because.", ...v }] : []; }) });
};
const small = { totalTokens: 50_000, batchTokens: 100, sharedTokens: 400, fileTokens: 5_000, helperTokens: 1_000 };

describe("reviewCode", () => {
  it("shows only what the second read upholds, and keeps why the rest went", async () => {
    const model = fake((a) => a.operation === "review"
      ? reply({ findings: [finding("note"), finding("bill"), finding("cat"), finding("dog")] })
      : judge(a, { note: { verdict: "confirmed", severity: "HIGH" }, bill: { verdict: "refuted" }, cat: { verdict: "likely", severity: "MEDIUM" } }));
    const r = await reviewCode({ repo: "a/b", loaded: loaded(["note", "bill", "cat", "dog"]), model });
    expect(r.findings.map((f) => [f.file, f.severity, f.confidence, f.line])).toEqual([["app/api/note/route.ts", "HIGH", "CONFIRMED", 4]]);
    expect(r.ruledOut.map((x) => x.file).sort()).toEqual(["app/api/bill/route.ts", "app/api/cat/route.ts"]);
    expect(r.uncheckedCount).toBe(1); // no verdict for "dog": neither shown nor quietly dropped
    expect(r.notes.join(" ")).toMatch(/1 possible problem could not be checked/);
  });

  it("still shows a mistake in one file when the same one in another is refuted", async () => {
    const title = "Anyone can delete another user's record";
    const model = fake((a) => a.operation === "review"
      ? reply({ findings: [finding("bill", { title }), finding("note", { title })] })
      : judge(a, { bill: { verdict: "refuted" }, note: { verdict: "confirmed" } }));
    const r = await reviewCode({ repo: "a/b", loaded: loaded(), model });
    expect(r.findings.map((f) => f.file)).toEqual(["app/api/note/route.ts"]);
  });

  it("never raises a severity on the second read", async () => {
    const model = fake((a) => (a.operation === "review" ? reply({ findings: [finding("note", { severity: "MEDIUM" })] }) : judge(a, { note: { verdict: "confirmed", severity: "CRITICAL" } })));
    expect((await reviewCode({ repo: "a/b", loaded: loaded(["note"]), model })).findings[0].severity).toBe("MEDIUM");
  });

  it("sends the same shared part every time, so it is cached, and gives the checker the guard's code", async () => {
    const model = fake((a) => (a.operation === "review" ? reply({ findings: [finding("note")] }) : judge(a, { note: { verdict: "confirmed" } })));
    await reviewCode({ repo: "a/b", loaded: loaded(), model });
    expect(new Set(model.asked.map((a) => a.shared)).size).toBe(1);
    expect(model.asked.at(-1)!.body).toContain("=== FILE lib/auth.ts");
  });

  it("does not count a part it could not read as read", async () => {
    const model = fake((_a, n) => (n === 1 ? { text: "", stop: "declined" } : reply({ findings: [] })));
    const r = await reviewCode({ repo: "a/b", loaded: loaded(), model, limits: small });
    expect(r.coverage.readFiles.filter((p) => p.startsWith("app/"))).toHaveLength(1);
    expect(r.coverage.notRead[0].reason).toMatch(/could not finish/);
    expect(r.notes[0]).toMatch(/1 file could not be read. The AI model declined/);
  });

  it("says when an answer was cut short", async () => {
    const model = fake((a) => (a.operation === "review" ? reply({ findings: [] }, "cut") : judge(a, {})));
    expect((await reviewCode({ repo: "a/b", loaded: loaded(), model })).notes[0]).toMatch(/cut short/);
  });

  it("fails, rather than reporting nothing found, when nothing was read", async () => {
    const model = fake(() => { throw new ReviewModelError("The AI provider refused the key in Settings → Integrations.", true); });
    await expect(reviewCode({ repo: "a/b", loaded: loaded(), model, limits: small })).rejects.toThrow(/refused the key/);
    expect(model.asked).toHaveLength(1); // a bad key is not tried again on every part
  });
});

describe("runPulseReview", () => {
  const args = { scanId: "s1", workspaceId: "w1", userId: null, repoInput: "https://github.com/a/b", review: newReview("a/b"), aiConfig: { provider: "ANTHROPIC" as const, apiKey: "k", model: "m", baseUrl: null } };
  beforeEach(() => { saved.rows = []; meta.private = false; withCheckout.mockReset(); withWorkspaceGithub.mockClear(); });

  it("records a repository it cannot download as failed, in plain words, using the workspace's own GitHub access", async () => {
    withCheckout.mockRejectedValue(new CloneError("not_found", "x"));
    const r = await runPulseReview({ ...args, publicOnly: false });
    expect(r).toMatchObject({ status: "FAILED", findings: [], error: expect.stringMatching(/could not be downloaded/) });
    expect(saved.rows.at(-1)).toMatchObject({ status: "FAILED" });
    expect(withWorkspaceGithub).toHaveBeenCalledWith("w1", expect.any(Function));
  });

  it.each([[true], [undefined]])("refuses a guest before downloading when private is %s", async (p) => {
    meta.private = p;
    const r = await runPulseReview({ ...args, publicOnly: true });
    expect(r.error).toMatch(/public repositories/);
    expect(withCheckout).not.toHaveBeenCalled();
  });
});

describe("a run that died", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const running = (ago: number) => ({ ...newReview("a/b"), updatedAt: new Date(now - ago).toISOString() });
  it("reads as failed once it stops touching its record, and not before", () => {
    expect(settle(running(STALE_AFTER_MS + 1), now)).toMatchObject({ status: "FAILED", error: expect.stringMatching(/stopped part-way/) });
    expect(settle(running(60_000), now)?.status).toBe("RUNNING");
  });
});

describe("running again", () => {
  const done = { ...newReview("a/b"), status: "COMPLETED" as const, notes: ["kept"] };
  it("puts the last finished review back when the new one fails or dies, and says so", async () => {
    saved.rows = [];
    withCheckout.mockRejectedValue(new CloneError("timeout", "x"));
    const review = newReview("a/b", done);
    const r = await runPulseReview({ scanId: "s1", workspaceId: "w1", userId: null, repoInput: "a/b", review, aiConfig: { provider: "ANTHROPIC", apiKey: "k", model: "m", baseUrl: null }, publicOnly: false });
    expect(r).toMatchObject({ status: "COMPLETED", runId: done.runId, notes: ["kept"], error: expect.stringMatching(/did not finish.*took too long/) });
    expect(settle({ ...review, updatedAt: new Date(0).toISOString() })).toMatchObject({ status: "COMPLETED", runId: done.runId });
  });
  it("keeps only a finished one, and never a chain of them", () => {
    expect(newReview("a/b", { ...done, status: "FAILED" }).previous).toBeNull();
    expect(newReview("a/b", newReview("a/b", done)).previous).toBeNull();
    expect(newReview("a/b", { ...done, previous: done }).previous?.previous).toBeNull();
  });
});

describe("takesEffort", () => {
  it.each(["claude-opus-5-6", "claude-sonnet-4-6", "claude-sonnet-5", "claude-haiku-5-5"])("%s", (m) => expect(takesEffort(m)).toBe(true));
  it.each(["claude-3-5-sonnet-20241022", "claude-haiku-4-5", "claude-sonnet-4-20250514", "gpt-4o"])("not %s", (m) => expect(takesEffort(m)).toBe(false));
});
