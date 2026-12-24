// @vitest-environment jsdom
/** Deleting a candidate's data is asked for by them and carried out by an Admin, after a second look. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DevSignalAssessmentDTO, DevSignalDataRequestDTO } from "@/types/devsignal";

const h = vi.hoisted(() => ({ admin: true, erase: vi.fn(), push: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push }) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ isAdminOrAbove: h.admin }) }));
vi.mock("@/hooks/use-devsignal", () => ({
  useEraseDevSignalData: () => ({ mutateAsync: h.erase, isPending: false }),
  useUpdateDevSignalDataRequest: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: h.error }) }));

import { CompliancePanel } from "../compliance-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.clearAllMocks();
  h.admin = true;
  h.erase.mockResolvedValue({ erased: { recordDeleted: true, assessments: 1 } });
});
afterEach(() => {
  document.body.innerHTML = "";
});

async function render(type: DevSignalDataRequestDTO["type"], status: DevSignalDataRequestDTO["status"] = "OPEN") {
  const a = { candidateName: "Vera", consent: null, dataRequests: [{ id: "r1", type, status, message: null, createdAt: "2026-12-01T00:00:00Z", resolvedAt: null }] };
  const host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => createRoot(host).render(<CompliancePanel id="a1" a={a as unknown as DevSignalAssessmentDTO} />));
}
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());

describe("a request to delete their data", () => {
  it("deletes nothing until it's confirmed, then leaves the page", async () => {
    await render("ERASURE");
    await click("Delete their data…");
    expect(h.erase).not.toHaveBeenCalled();
    await click("Delete their data");
    expect(h.erase).toHaveBeenCalledWith("r1");
    expect(h.push).toHaveBeenCalledWith("/app/staff/hiring/devsignal");
  });
  it("stays put and says so when it's refused", async () => {
    h.erase.mockRejectedValueOnce(new Error("That request is already closed."));
    await render("ERASURE");
    await click("Delete their data…");
    await click("Delete their data");
    expect(h.error).toHaveBeenCalledWith("Nothing was deleted", "That request is already closed.");
    expect(h.push).not.toHaveBeenCalled();
  });
  it("is an Admin's to carry out, and only for that kind of request, while it's open", async () => {
    h.admin = false;
    await render("ERASURE");
    expect(button("Close without deleting")).toBeDefined();
    expect(button("Delete their data…")).toBeUndefined();
    h.admin = true;
    document.body.innerHTML = "";
    await render("APPEAL");
    await render("ERASURE", "RESOLVED");
    expect(button("Delete their data…")).toBeUndefined();
  });
});
