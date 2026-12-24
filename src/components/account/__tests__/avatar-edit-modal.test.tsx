// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ prepare: vi.fn(), crop: vi.fn(async () => "data:image/jpeg;base64,small") }));
vi.mock("@/lib/photo-prepare", () => ({ preparePhoto: h.prepare, cropToDataUrl: h.crop }));
import { AvatarEditModal } from "@/components/account/avatar-edit-modal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const onSave = vi.fn();
let root: Root;
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!;

async function open(initialAvatarUrl = "", googleAvatarUrl = "") {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<AvatarEditModal open onClose={() => {}} name="Sam Lee" googleAvatarUrl={googleAvatarUrl} initialAvatarUrl={initialAvatarUrl} initialPosition="" onSave={onSave} />));
}
async function choose() {
  const input = document.querySelector<HTMLInputElement>("[data-photo-input]")!;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "me.jpg", { type: "image/jpeg" })] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
}

beforeEach(() => {
  h.prepare.mockReset();
  onSave.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("the photo dialog (§472)", () => {
  it("says it's working while the photo is prepared, shows it, then saves the small one", async () => {
    let done!: (p: unknown) => void;
    h.prepare.mockReturnValue(new Promise((r) => (done = r)));
    await open();
    await choose();
    expect(text()).toContain("Getting your photo ready…");
    await act(async () => done({ canvas: null, url: "blob:small", width: 1600, height: 1200 }));
    expect(text()).not.toContain("Getting your photo ready…");
    expect(document.querySelector("[data-photo-frame] img")?.getAttribute("src")).toBe("blob:small");
    await act(async () => button("Save photo").click());
    expect(onSave).toHaveBeenCalledWith({ avatarUrl: "data:image/jpeg;base64,small", avatarPosition: "" });
  });

  it("says why a photo can't be used, and stays open", async () => {
    h.prepare.mockRejectedValue(new Error("We couldn't open that photo."));
    await open();
    await choose();
    expect(document.querySelector("[role=alert]")?.textContent).toBe("We couldn't open that photo.");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("the Google photo is saved as its address, so everyone else sees it too", async () => {
    await open("", "https://lh3.googleusercontent.com/a/x=s96-c");
    await act(async () => button("Save photo").click());
    expect(onSave).toHaveBeenCalledWith({ avatarUrl: "https://lh3.googleusercontent.com/a/x=s512-c", avatarPosition: "" });
  });
});
