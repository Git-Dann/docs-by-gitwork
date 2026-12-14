// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ push: vi.fn(), create: vi.fn(), del: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push }) }));
vi.mock("@/hooks/use-proposals", () => ({ useClientList: () => ({ data: { clients: [{ id: "c1", name: "Big Wedge" }] } }) }));
vi.mock("@/lib/api", () => ({ createProposal: h.create, deleteProposal: h.del }));

const { NewDocumentGallery } = await import("@/components/docs-suite/business-suite-gallery");

let root: Root | null = null;
let host: HTMLDivElement;

async function render(canUseSuite: boolean) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<NewDocumentGallery open onClose={() => {}} canUseSuite={canUseSuite} />));
}
const buttons = () => [...document.querySelectorAll("button")];
const byText = (re: RegExp) => buttons().find((b) => re.test(b.textContent ?? ""));
const click = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
};

beforeEach(() => {
  h.push.mockReset();
  h.del.mockReset().mockResolvedValue(undefined);
  h.create.mockReset().mockResolvedValue({ proposal: { id: "new1", documentType: "PRESS" } });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ terms: { paymentDays: 30, vatRate: 20 }, hasBankDetails: false }) })));
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("New document gallery", () => {
  it("everyone gets a blank Press document and a deck; only Admins get the suite", async () => {
    await render(false);
    expect(byText(/^Blank document/)).toBeTruthy();
    expect(byText(/^Slide deck/)).toBeTruthy();
    expect(byText(/^Invoice/)).toBeUndefined();
    expect(document.querySelector("select")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a blank document is a Press document, opened in Press", async () => {
    await render(false);
    await click(byText(/^Blank document/));
    expect(h.create).toHaveBeenCalledWith({ title: "Untitled document", documentType: "PRESS" });
    expect(h.push).toHaveBeenCalledWith("/app/docs/press/new1");
  });

  it("never offers a Blocks document", async () => {
    await render(true);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Blocks/);
  });

  it("an invoice asks for its lines, adds them up, and sends them", async () => {
    await render(true);
    const select = document.querySelector("select")!;
    await act(async () => {
      select.value = "c1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(buttons().find((b) => /^Invoice\s*Letterhead/.test(b.textContent ?? "")));
    expect(document.body.textContent).toContain("No bank details are saved yet");

    const set = async (label: string, v: string) => {
      const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(input, v);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await set("Line 1 description", "Build");
    await set("Line 1 quantity", "2");
    await set("Line 1 unit price", "500");
    expect(document.body.textContent).toContain("£1,200.00");

    await click(byText(/^Create invoice/));
    expect(h.create).toHaveBeenCalledWith({
      documentType: "PRESS",
      pressSuite: "invoice",
      clientId: "c1",
      pressSuiteMoney: { items: [{ description: "Build", quantity: 2, unitPrice: 500 }], vatRate: 20 },
    });
  });

  it("an invoice can still be made without lines", async () => {
    await render(true);
    await click(buttons().find((b) => /^Invoice\s*Letterhead/.test(b.textContent ?? "")));
    await click(byText(/^Skip, fill in later/));
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ pressSuite: "invoice", pressSuiteMoney: undefined }));
  });

  const choose = async (file: File) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    Object.defineProperty(input!, "files", { value: [file], configurable: true });
    await act(async () => input!.dispatchEvent(new Event("change", { bubbles: true })));
    await act(async () => {});
  };

  it("opening a .docx makes a Press document named after it, uploads the file, and opens it (§342)", async () => {
    await render(false);
    expect(byText(/^Open a \.docx/)).toBeTruthy();
    await choose(new File(["PK..."], "Statement of work.docx"));
    expect(h.create).toHaveBeenCalledWith({ title: "Statement of work", documentType: "PRESS" });
    expect(fetch).toHaveBeenCalledWith("/api/documents/new1/file", expect.objectContaining({ method: "PUT" }));
    expect(h.push).toHaveBeenCalledWith("/app/docs/press/new1");
  });

  it("a file that isn't a .docx is refused before anything is made", async () => {
    await render(false);
    await choose(new File(["x"], "notes.pdf"));
    expect(h.create).not.toHaveBeenCalled();
    expect(document.body.textContent).toMatch(/Choose a Word document/);
  });

  it("an upload the server refuses leaves no empty document behind", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ error: "That isn't a Word (.docx) document." }) })));
    await render(false);
    await choose(new File(["x"], "broken.docx"));
    expect(h.del).toHaveBeenCalledWith("new1");
    expect(h.push).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("That isn't a Word (.docx) document.");
  });
});

