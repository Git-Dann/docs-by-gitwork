// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KnowledgeLibrary } from "@/components/settings/knowledge-library";

/**
 * Settings → Library, redesigned 10 Dec 2026 (§288), after Dan said he was "scared to upload
 * anything because i think the ui will look bad":
 *   - an empty library opens on the drop zone, what's worth adding, and who files are read for as
 *     two explained choices; no "same name" select, since nothing can clash yet;
 *   - with files: four figures, the table, and each row's rare actions in one ⋯ menu, not a
 *     per-row toggle and three icon buttons;
 *   - "Needs a look" filters to the files that need a person, and says why on the row.
 */

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const row = (id: string, title: string, status: string, statusDetail: string | null = null, over: Record<string, unknown> = {}) => ({
  id,
  title,
  fileName: `${id}.pdf`,
  kind: "pdf",
  sizeBytes: 200_000,
  charCount: status === "ready" ? 9000 : 0,
  status,
  statusDetail,
  audience: "admins",
  version: 1,
  citedCount: status === "ready" ? 4 : 0,
  lastCitedAt: status === "ready" ? ago(2) : null,
  uploadedBy: "Alex Rivera",
  sourceUrl: null as string | null,
  fetchedAt: null as string | null,
  client: null as { id: string; name: string } | null,
  priority: "normal",
  createdAt: ago(30),
  updatedAt: ago(5),
  ...over,
});

function list(files: ReturnType<typeof row>[]) {
  const n = (s: string) => files.filter((f) => f.status === s).length;
  return { files, totals: { files: files.length, ready: n("ready"), processing: n("processing"), review: n("review"), failed: n("failed"), passages: 12 } };
}

let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => vi.unstubAllGlobals());

async function render(files: ReturnType<typeof row>[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(list(files)) })),
  );
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <KnowledgeLibrary />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const bodyRows = () => host.querySelectorAll("table tbody tr");

describe("Settings → Library", () => {
  it("empty: the drop zone, what's worth adding, and the two audiences explained", async () => {
    await render([]);
    expect(host.querySelector("table")).toBeNull();
    expect(host.textContent).toContain("Worth adding");
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"][name="library-audience"]')];
    expect(radios.map((r) => r.value)).toEqual(["admins", "everyone"]);
    expect(radios.find((r) => r.checked)?.value).toBe("admins");
    expect(host.textContent).toContain("never in a Slack channel");
    expect(host.textContent).not.toContain("If a file with the same name is already here");
  });

  it("with files: figures, then one ⋯ menu per row instead of a toggle and icon buttons", async () => {
    await render([row("a", "Staff handbook", "ready"), row("b", "Rate card", "ready"), row("c", "Signed NDA scan", "review", "It's a scan.")]);
    expect(bodyRows()).toHaveLength(3);
    expect(host.querySelectorAll('button[aria-label^="Actions for "]')).toHaveLength(3);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    expect(host.textContent).toContain("Needs a look");
  });

  it("“Needs a look” filters to the files that need a person, and says why on the row", async () => {
    await render([row("a", "Staff handbook", "ready"), row("c", "Signed NDA scan", "review", "It's a scan."), row("d", "Whiteboard", "failed", "HEIC can't be read.")]);
    const filter = [...host.querySelectorAll("button[aria-pressed]")].find((b) => b.textContent?.includes("Needs a look")) as HTMLButtonElement;
    await act(async () => filter.click());
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    expect(bodyRows()).toHaveLength(2);
    expect(host.querySelector("table")?.textContent).toContain("HEIC can't be read.");
    expect(host.querySelector("table")?.textContent).not.toContain("Staff handbook");
  });

  it("links (§303): the page's address, its client and weight on the row, and Add a link beside Upload", async () => {
    await render([
      row("l", "Orders API", "ready", null, {
        kind: "web",
        fileName: "docs.acme.com/api/orders",
        sourceUrl: "https://docs.acme.com/api/orders",
        fetchedAt: ago(3),
        client: { id: "c1", name: "Acme" },
        priority: "pin",
      }),
      row("a", "Staff handbook", "ready"),
    ]);
    const table = host.querySelector("table")!.textContent!;
    expect(table).toContain("docs.acme.com/api/orders");
    expect(table).toContain("for Acme");
    expect(table).toContain("Pin");
    // A Normal weight says nothing, and rows still keep one ⋯ menu, no inline controls.
    expect(bodyRows()[1].textContent).not.toMatch(/Pin|Lower|Exclude/);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    const buttons = [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toContain("Add a link");
    expect(buttons).toContain("Upload files");
  });
});
