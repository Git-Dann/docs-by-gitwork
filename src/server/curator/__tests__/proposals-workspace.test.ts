// @vitest-environment node
/** Curator runs are only acted on, or restored, inside the caller's own workspace. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const update = vi.fn();
const queryRaw = vi.fn();
const recordAuditEntry = vi.fn();
vi.mock("@/lib/prisma", () => {
  const curatorRun = { findFirst: (a: unknown) => findFirst(a), update: (a: unknown) => update(a) };
  const tx = { curatorRun, $queryRaw: (...a: unknown[]) => queryRaw(...a) };
  return {
    prisma: { curatorRun, starter: { updateMany: vi.fn() }, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) },
  };
});
vi.mock("@/server/audit-log", () => ({ recordAuditEntry: (a: unknown) => recordAuditEntry(a) }));
vi.mock("@/server/starters", () => ({ updateStarter: vi.fn() }));
vi.mock("@/server/check-config", () => ({ saveCheckConfig: vi.fn() }));

const { applyProposal, dismissProposal } = await import("../apply");
const { restoreCuratorRun } = await import("../restore");

beforeEach(() => {
  findFirst.mockReset().mockResolvedValue(null);
  update.mockReset();
  queryRaw.mockReset();
  recordAuditEntry.mockReset();
});

describe("curator runs stay inside the caller's workspace", () => {
  it("looks the run up by id AND workspace", async () => {
    await applyProposal("ws-b", "run-a", "p1");
    await dismissProposal("ws-b", "run-a", "p1");
    await restoreCuratorRun("ws-b", "run-a");
    for (const [arg] of findFirst.mock.calls) {
      expect((arg as { where: unknown }).where).toEqual({ id: "run-a", workspaceId: "ws-b" });
    }
    expect(findFirst).toHaveBeenCalledTimes(3);
  });

  it("another workspace's run reads as not found", async () => {
    expect(await applyProposal("ws-b", "run-a", "p1")).toEqual({ ok: false, reason: "Run not found" });
    expect((await restoreCuratorRun("ws-b", "run-a")).ok).toBe(false);
  });
});

// §430: the proposals array is read, changed and written back under a row lock, and the
// approver is recorded on the audit entry.
describe("acting on a proposal", () => {
  const run = (status: string) => ({
    workspaceId: "ws-a",
    proposals: [
      { id: "p1", kind: "CHECK_DISABLE", target: "k1", rationale: "r", status },
      { id: "p2", kind: "CHECK_DISABLE", target: "k2", rationale: "r", status: "applied" },
    ],
  });

  it("locks the run row before reading it, keeps the other proposals, and records the actor", async () => {
    findFirst.mockResolvedValue(run("open"));
    const out = await dismissProposal("ws-a", "run-a", "p1", "user-1");
    expect(out.ok).toBe(true);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toMatch(/FOR UPDATE/);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(findFirst.mock.invocationCallOrder[0]);
    const written = (update.mock.calls[0][0] as { data: { proposals: Array<{ id: string; status: string }> } }).data.proposals;
    expect(written.map((p) => [p.id, p.status])).toEqual([["p1", "dismissed"], ["p2", "applied"]]);
    expect(recordAuditEntry).toHaveBeenCalledWith(expect.objectContaining({ actorId: "user-1", action: "curator.proposal.dismissed" }));
  });

  it("a proposal already acted on is refused and nothing is written", async () => {
    findFirst.mockResolvedValue(run("applied"));
    expect(await applyProposal("ws-a", "run-a", "p1", "user-1")).toEqual({ ok: false, reason: "Proposal already applied" });
    expect(update).not.toHaveBeenCalled();
    expect(recordAuditEntry).not.toHaveBeenCalled();
  });
});
