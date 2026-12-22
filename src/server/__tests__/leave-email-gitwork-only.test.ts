// §410: the leave-request email goes out only for Gitwork staff's leave, not a developer's.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendWorkspaceEmail = vi.fn(async () => undefined);
const isGitworkUser = vi.fn(async (_w: string, id: string) => id === "u-staff");

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findMany: vi.fn(async () => [{ email: "approver@gitwork.co.uk" }]) } },
}));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail, listExpenseReviewerEmails: vi.fn(async () => ["approver@gitwork.co.uk"]), escapeHtml: (s: string) => s }));
vi.mock("@/server/backstage-people", () => ({
  isGitworkUser,
  leaveApproverUserIds: vi.fn(async () => ["u-approver"]),
  assertLooksAfterLeaveOf: vi.fn(),
  gitworkUserFilter: vi.fn(),
  staffFactsByUser: vi.fn(),
  staffOnlyView: vi.fn(),
}));

const { notifyLeaveSubmitted, notifyExpenseSubmitted } = await import("@/server/backstage");

const lr = {
  user: { name: "Someone" },
  startDate: "2026-12-22",
  endDate: "2026-12-22",
  workingDays: 1,
  type: "OTHER",
  reason: null,
} as unknown as Parameters<typeof notifyLeaveSubmitted>[1];

describe("leave request email", () => {
  beforeEach(() => sendWorkspaceEmail.mockClear());

  it("is sent for Gitwork staff", async () => {
    await notifyLeaveSubmitted("w1", lr, "u-staff");
    expect(sendWorkspaceEmail).toHaveBeenCalledTimes(1);
  });

  it("is not sent for a developer", async () => {
    await notifyLeaveSubmitted("w1", lr, "u-dev");
    expect(sendWorkspaceEmail).not.toHaveBeenCalled();
  });
});

describe("the approvals link", () => {
  it("is absolute and opens the approvals tab", async () => {
    sendWorkspaceEmail.mockClear();
    await notifyLeaveSubmitted("w1", lr, "u-staff");
    const html = (sendWorkspaceEmail.mock.calls[0] as unknown as [{ html: string }])[0].html;
    expect(html).toMatch(/href="https:\/\/[^"]+\/app\/backstage\?area=approvals"/);
  });
});

describe("expense email", () => {
  const ex = { user: { name: "Someone" }, currency: "GBP", amount: 12, category: "TRAVEL", occurredOn: "2026-12-18", vendor: null, notes: null } as unknown as Parameters<typeof notifyExpenseSubmitted>[1];
  it("is sent for Gitwork staff and not for a developer", async () => {
    sendWorkspaceEmail.mockClear();
    await notifyExpenseSubmitted("w1", ex, "u-dev");
    expect(sendWorkspaceEmail).not.toHaveBeenCalled();
    await notifyExpenseSubmitted("w1", ex, "u-staff");
    expect(sendWorkspaceEmail).toHaveBeenCalledTimes(1);
  });
});
