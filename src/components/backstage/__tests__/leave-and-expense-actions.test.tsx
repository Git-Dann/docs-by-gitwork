// @vitest-environment jsdom
/**
 * Two Backstage actions that did more than was asked: pressing Cancel on the rejection note still
 * rejected the leave, and sending an expense again after its receipt failed filed it twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const h = vi.hoisted(() => ({ reject: vi.fn(), create: vi.fn(), upload: vi.fn() }));

vi.mock("@/hooks/use-backstage", () => ({
  useLeaveRequests: () => ({
    data: [{ id: "l1", type: "ANNUAL", status: "PENDING", startDate: "2027-01-04", endDate: "2027-01-05", workingDays: 2, halfDayStart: false, halfDayEnd: false, reason: null, countsToAllowance: true, createdAt: "2026-12-01T00:00:00Z", user: { id: "u2", name: "Sam", email: "s@x", avatarUrl: null }, approvedBy: null, rejectionNote: null }],
    isLoading: false, isError: false,
  }),
  useExpenses: () => ({ data: [], isLoading: false, isError: false }),
  useApproveLeaveRequest: () => ({ mutate: vi.fn(), isPending: false }),
  useRejectLeaveRequest: () => ({ mutate: h.reject, isPending: false }),
  useReviewExpense: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateExpense: () => ({ mutateAsync: h.create, isPending: false }),
  useUploadReceipt: () => ({ mutateAsync: h.upload, isPending: false }),
  useBackstageTeam: () => ({ data: [] }),
}));
vi.mock("@/components/backstage/access", () => ({
  useBackstageAccess: () => ({ canApprove: true, canManageExpenses: true, isAdmin: true, userId: "u1", role: "ADMIN" }),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));
vi.mock("browser-image-compression", () => ({ default: async (f: File) => f }));

import { ApprovalsTab } from "@/components/backstage/approvals-tab";
import { ExpenseForm } from "@/components/backstage/expense-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const render = async (el: React.ReactElement) => act(async () => root.render(el));
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text))!;

beforeEach(() => {
  h.reject.mockReset();
  h.create.mockReset().mockResolvedValue({ id: "e1" });
  h.upload.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("rejecting leave", () => {
  it("does nothing when the note is cancelled", async () => {
    vi.spyOn(window, "prompt").mockReturnValue(null);
    await render(createElement(ApprovalsTab));
    await act(async () => button("Reject").click());
    expect(window.prompt).toHaveBeenCalled();
    expect(h.reject).not.toHaveBeenCalled();
  });

  it("rejects without a note when the box is left empty", async () => {
    vi.spyOn(window, "prompt").mockReturnValue("");
    await render(createElement(ApprovalsTab));
    await act(async () => button("Reject").click());
    expect(h.reject.mock.calls[0][0]).toEqual({ id: "l1", note: undefined });
  });
});

describe("an expense whose receipt fails to upload", () => {
  it("sends only the receipt the second time", async () => {
    const done = vi.fn();
    h.upload.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
    await render(createElement(ExpenseForm, { onSubmitted: done, onCancel: vi.fn() }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["x"], "r.jpg", { type: "image/jpeg" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    const submit = async () => act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const amount = document.querySelector<HTMLInputElement>('input[type="number"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "12.50");
      amount.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(done).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("The expense is filed");
    await submit();
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
