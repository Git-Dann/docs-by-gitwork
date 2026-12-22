// §430: a reviewed expense's receipt can't be replaced; a submitted one's still can.
import { beforeEach, describe, expect, it, vi } from "vitest";

const expense = { findFirst: vi.fn(), update: vi.fn() };

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { expense } }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: vi.fn(), listExpenseReviewerEmails: vi.fn(), escapeHtml: (s: string) => s }));
vi.mock("@/server/auth/effective-user", () => ({
  ForbiddenError: class extends Error {
    status = 403;
  },
  canApproveBackstage: () => true,
  canManageExpenses: () => true,
  canManageHr: () => true,
  canReviewExpenses: () => true,
}));
vi.mock("@/server/backstage-people", () => ({
  isGitworkUser: vi.fn(async () => true),
  leaveApproverUserIds: vi.fn(async () => []),
  assertLooksAfterLeaveOf: vi.fn(async () => undefined),
  gitworkUserFilter: vi.fn(async () => ({})),
  staffFactsByUser: vi.fn(async () => new Map()),
  staffOnlyView: vi.fn(async () => false),
}));

const backstage = await import("@/server/backstage");
const ME = { id: "u1", role: "STAFF", workspaceId: "w1" } as unknown as Parameters<typeof backstage.attachReceipt>[0];

beforeEach(() => vi.clearAllMocks());

describe("attachReceipt", () => {
  it.each(["APPROVED", "REJECTED", "REIMBURSED"])("refuses a %s expense with a 409 and writes nothing", async (status) => {
    expense.findFirst.mockResolvedValue({ id: "e1", userId: "u1", status });
    await expect(backstage.attachReceipt(ME, "e1", Buffer.from("x"), "image/png")).rejects.toMatchObject({ status: 409 });
    expect(expense.update).not.toHaveBeenCalled();
  });
  it("replaces the receipt while the expense is still submitted", async () => {
    expense.findFirst.mockResolvedValue({ id: "e1", userId: "u1", status: "SUBMITTED" });
    expense.update.mockRejectedValue(new Error("reached the write"));
    await expect(backstage.attachReceipt(ME, "e1", Buffer.from("x"), "image/png")).rejects.toThrow("reached the write");
  });
});
