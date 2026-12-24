// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PressSignControls } from "@/components/docs-suite/press-sign-controls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let live = true;
const order: string[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === "DELETE") {
    order.push(`DELETE ${url}`);
    live = false;
    return Response.json({ request: {} });
  }
  order.push("GET");
  const signers = [{ role: "Client", name: "Sam", email: "s@x.co", status: "SIGNED", signUrl: "/sign/a" }, { role: "Company", name: "Harry", email: "h@x.co", status: "PENDING", signUrl: "/sign/b" }];
  return Response.json({ roles: [{ role: "Client", name: "Sam", email: "s@x.co" }], request: live ? { id: "r1", status: "SENT", sentAt: null, signers } : null });
});
const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);

beforeEach(async () => {
  live = true;
  order.length = 0;
  vi.stubGlobal("fetch", fetchMock);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(<PressSignControls documentId="d1" saveNow={async () => true} insertBoth={() => {}} onWithdrawn={() => order.push("unlocked")} />),
  );
  await act(async () => button("Sign")!.click());
  order.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Withdraw", () => {
  it("asks first, says signatures are lost, and does nothing on No", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => button("Withdraw")!.click());
    expect(ask.mock.calls[0][0]).toContain("signatures already on it are lost");
    expect(order).toEqual([]);
  });

  it("closes the request, unlocks the document before saving it, then offers to send again", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(async () => button("Withdraw")!.click());
    expect(order).toEqual(["DELETE /api/documents/d1/signature-requests/r1/send", "unlocked", "GET"]);
    expect(button("Withdraw")).toBeUndefined();
    expect(button("Create signing links")).toBeDefined();
  });
});
