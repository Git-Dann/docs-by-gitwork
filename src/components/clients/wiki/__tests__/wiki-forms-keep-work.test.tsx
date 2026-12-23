// @vitest-environment jsdom
/** A failed or interrupted save on the wiki never loses what was typed, or deletes what was there (§457). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { LaunchpadSection } from "@/components/clients/launchpad/launchpad-section";
import type { LaunchpadDTO } from "@/types/launchpad";
import { ChangelogEntryForm, parseBodyToFields, type ChangelogEntryPayload } from "../changelog-entry-form";
import { WikiComparisonsSectionView } from "../wiki-comparisons-section";
import { WikiTextPagesSection } from "../wiki-text-pages-section";

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const render = (node: ReactNode) =>
  act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{node}</ToastProvider></QueryClientProvider>));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const button = (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`No button "${label}"`);
  return b;
};
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  return act(async () => void el.dispatchEvent(new Event("input", { bubbles: true })));
}

describe("editing a changelog version", () => {
  const initial = {
    version: "2.0.0",
    title: "Big one",
    releasedAt: null,
    status: "PENDING",
    entries: [
      { id: "a", platform: "ALL", body: "Written by hand.\n\n## Known issues\n- Slow start" },
      { id: "b", platform: "IOS", body: null },
    ],
  };

  it("sends back every entry, notes as they were, when only the title changes", async () => {
    const onSave = vi.fn(async (_: ChangelogEntryPayload[]) => {});
    await render(<ChangelogEntryForm platforms={["WEB"]} initial={initial} onSave={onSave} onClose={() => {}} isSaving={false} />);
    await type(document.querySelector<HTMLInputElement>('input[placeholder="e.g. Performance improvements"]')!, "Renamed");
    await act(async () => void document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const sent = onSave.mock.calls[0]![0];
    expect(sent.map((e) => [e.id, e.platform, e.title, e.body])).toEqual([
      ["a", "ALL", "Renamed", initial.entries[0]!.body],
      ["b", "IOS", "Renamed", undefined],
    ]);
  });

  it("keeps a heading it has no box for", () => {
    expect(parseBodyToFields(initial.entries[0]!.body).changelog).toBe("Written by hand.\n\n## Known issues\n- Slow start");
    expect(parseBodyToFields("## Changelog v1.0.0\nHello\n\n## Fixes\n- One")).toMatchObject({ changelog: "Hello", fixes: "One" });
  });

  it("says why when the save fails, and stays open", async () => {
    const onSave = vi.fn(async () => Promise.reject(new Error("Server said no")));
    await render(<ChangelogEntryForm platforms={["WEB"]} initial={initial} onSave={onSave} onClose={() => {}} isSaving={false} />);
    await act(async () => void document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(document.body.textContent).toContain("Server said no");
  });
});

describe("Launchpad details", () => {
  const launchpad = (answers: LaunchpadDTO["answers"]) =>
    ({
      enabled: true, assigned: true, templateId: "t", templateName: "T",
      structure: { modules: [{ id: "m", title: "Company", alwaysOn: true, fields: [
        { id: "email", type: "email", label: "Email" }, { id: "name", type: "short_text", label: "Name" },
      ] }] },
      enabledModules: ["m"], answers, items: [], docs: [],
      completeness: { needed: 0, provided: 0, na: 0, total: 0, outstanding: [], percent: 100, modules: [] },
      updatedAt: null,
    }) as unknown as LaunchpadDTO;

  it("saves a typed answer once, on leaving the field, and never locks the others", async () => {
    fetchMock.mockImplementation(async () => json({ launchpad: launchpad({ email: "jo@example.com" }) }));
    await render(<LaunchpadSection launchpad={launchpad({})} slug="acme" token="tok" mode="public" />);
    const [email, name] = [...document.querySelectorAll<HTMLInputElement>("input")];
    await type(email!, "j");
    await type(email!, "jo@example.com");
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => void email!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(name!.disabled || name!.readOnly).toBe(false);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ answers: { email: "jo@example.com" } });
    expect(email!.value).toBe("jo@example.com");
  });

  it("keeps the words and says so when the answer is refused", async () => {
    fetchMock.mockImplementation(async () => json({ launchpad: launchpad({}) }));
    await render(<LaunchpadSection launchpad={launchpad({})} slug="acme" token="tok" mode="public" />);
    const email = document.querySelector<HTMLInputElement>("input")!;
    await type(email, "not an address");
    await act(async () => void email.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    await settle();
    expect(email.value).toBe("not an address");
    expect(document.body.textContent).toContain("That answer wasn't saved");
  });
});

describe("a comparison table", () => {
  it("stays open with the changes when the save fails", async () => {
    fetchMock.mockImplementation(async () => json({ error: "Nope" }, 500));
    const table = { id: "t1", title: "Plans", description: null, orderKey: 0, updatedAt: "2026-12-01T00:00:00.000Z", columns: [{ id: "c", title: "A" }], rows: [] };
    await render(<WikiComparisonsSectionView slug="acme" section={{ enabled: true, comparisons: [table] as never }} mode="internal" />);
    await click(button("Edit"));
    await type([...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.value === "Plans")!, "Plans 2027");
    await click(button("Done"));
    await settle();
    expect(document.body.textContent).toContain("Nope");
    expect([...document.querySelectorAll<HTMLInputElement>("input")].some((i) => i.value === "Plans 2027")).toBe(true);
  });
});

describe("a page being written", () => {
  it("is still there after a look at another section", async () => {
    const page = { id: "p1", title: "How we work", content: "Hello", teamOnly: false, createdByName: null, updatedByName: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
    const pages = <WikiTextPagesSection section={{ enabled: true, pages: [page] }} target={{ mode: "public", token: "tok" }} audience="client" linkSlug="acme" />;
    await render(pages);
    await click(button("Edit"));
    await type(document.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!, "How we work now");
    await render(<p>Another section</p>);
    await render(pages);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!.value).toBe("How we work now");

    vi.stubGlobal("confirm", () => true);
    await click(button("Cancel"));
    await click(button("Edit"));
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!.value).toBe("How we work");
  });
});
