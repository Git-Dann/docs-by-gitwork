// @vitest-environment jsdom
/**
 * Requests carry a release (§239): a request given "v2.0.5" shows on the Timeline under v2.0.5,
 * bugs carry a bug icon there and on Requests, and a request can be given its release from its row.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WikiBoardTimeline } from "@/components/clients/wiki/wiki-board-timeline";
import { WikiIntakeSection } from "@/components/clients/wiki/wiki-intake-section";
import type { WikiIntakeItemRecord } from "@/lib/api";
import { requestsByRelease } from "@/lib/wiki-board-timeline";
import type { WikiBoardCard, WikiBoardRelease, WikiBoardRequest } from "@/types/wiki-board";

const NOW = Date.now();
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const RELEASE: WikiBoardRelease = { id: "r1", label: "v2.0.5 · Scorecard", version: "v2.0.5", startDate: day(-7), endDate: day(14), cards: 0, done: 0 };
const OTHER: WikiBoardRelease = { id: "r2", label: "v2.0.6", version: "v2.0.6", startDate: day(15), endDate: day(30), cards: 0, done: 0 };

const req = (over: Partial<WikiBoardRequest>): WikiBoardRequest => ({
  id: "q1",
  title: "Scores don't save on the 18th",
  type: "BUG",
  stage: "NEW",
  releaseId: "r1",
  taskId: null,
  ...over,
});
const card = (over: Record<string, unknown>) =>
  ({
    id: "c1",
    title: "Scorecard redesign",
    itemType: "feature",
    status: "TODO",
    laneKey: "TODO",
    orderKey: 1,
    release: { id: "r1", label: RELEASE.label },
    dueDate: null,
    signOff: null,
    isCard: true,
    ...over,
  }) as unknown as WikiBoardCard;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("which requests show under a release", () => {
  it("groups by release, and leaves out one whose card is already shown, closed ones and (unless asked) done ones", () => {
    const map = requestsByRelease(
      [
        req({ id: "a" }),
        req({ id: "b", taskId: "c1" }),
        req({ id: "c", stage: "CLOSED" }),
        req({ id: "d", stage: "DONE" }),
        req({ id: "e", releaseId: "r2" }),
      ],
      new Set(["c1"]),
      { showCompleted: false, onlyBehind: false },
    );
    expect(map.get("r1")?.map((r) => r.id)).toEqual(["a"]);
    expect(map.get("r2")?.map((r) => r.id)).toEqual(["e"]);
    expect(requestsByRelease([req({ stage: "DONE" })], new Set(), { showCompleted: true, onlyBehind: false }).get("r1")).toHaveLength(1);
    expect(requestsByRelease([req({})], new Set(), { showCompleted: false, onlyBehind: true }).size).toBe(0);
  });
});

describe("a request on the Timeline", () => {
  const render = (props: { cards?: WikiBoardCard[]; requests?: WikiBoardRequest[]; onOpenRequest?: (id: string) => void }) =>
    act(() =>
      root.render(
        <WikiBoardTimeline
          cards={props.cards ?? []}
          releases={[RELEASE, OTHER]}
          readOnly={() => false}
          onOpen={() => undefined}
          requests={props.requests}
          onOpenRequest={props.onOpenRequest}
        />,
      ),
    );

  it("shows under its release, with a bug icon, and opens the request", () => {
    const open = vi.fn();
    render({ requests: [req({})], onOpenRequest: open });
    const row = host.querySelector('[data-timeline-request="q1"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain("Scores don't save on the 18th");
    expect(row!.textContent).toContain("Request");
    expect(row!.querySelector("[data-timeline-bug]")).not.toBeNull();
    act(() => (row!.querySelector("button") as HTMLButtonElement).click());
    expect(open).toHaveBeenCalledWith("q1");
  });

  it("isn't shown twice once its card is on the Timeline", () => {
    render({ cards: [card({ id: "t1", title: "Scores don't save on the 18th", itemType: "bug" })], requests: [req({ taskId: "t1" })] });
    expect(host.querySelector("[data-timeline-request]")).toBeNull();
  });

  it("gives a bug card a bug icon, and a feature none", () => {
    render({ cards: [card({ id: "b1", title: "Crash on save", itemType: "bug" }), card({ id: "f1", title: "New filters" })] });
    expect(host.querySelectorAll("[data-timeline-bug]")).toHaveLength(1);
  });
});

function item(over: Partial<WikiIntakeItemRecord>): WikiIntakeItemRecord {
  return {
    id: "i1",
    type: "BUG",
    title: "Scores don't save",
    description: null,
    priority: "MEDIUM",
    status: "NEW",
    requestedBy: null,
    externalRef: null,
    label: null,
    categoryId: null,
    categoryLabel: null,
    externalUrl: null,
    attachmentUrls: [],
    source: "wiki",
    taskId: null,
    taskStatus: null,
    stage: "NEW",
    hasImage: false,
    imageFilename: null,
    device: null,
    osVersion: null,
    releaseId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    comments: [],
    ...over,
  };
}

describe("a request's release on Requests", () => {
  const render = (items: WikiIntakeItemRecord[], mode: "internal" | "public") =>
    act(() =>
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WikiIntakeSection slug="acme" token="tok" items={items} mode={mode} releases={[RELEASE, OTHER]} focusItemId={items[0].id} />
        </QueryClientProvider>,
      ),
    );

  it("shows its version and a bug icon on the row", () => {
    render([item({ releaseId: "r1" })], "internal");
    expect(host.querySelector('[data-request-release="r1"]')?.textContent).toBe("v2.0.5");
    expect(host.querySelector("[data-request-bug]")).not.toBeNull();
  });

  it("is set from the row, through the PATCH the team already uses", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify({ ...item({}), releaseId: JSON.parse(String(init?.body)).releaseId }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    render([item({})], "internal");
    const picker = host.querySelector("[data-request-release-picker]") as HTMLSelectElement;
    expect(picker).not.toBeNull();
    // On its own line under the label, full width: beside the label it was clipped.
    expect(picker.closest("[data-request-release-row]")).not.toBeNull();
    expect(picker.className).toContain("w-full");
    await act(async () => {
      picker.value = "r2";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/clients/acme/wiki/intake-items/i1");
    expect(JSON.parse(String(init?.body))).toEqual({ releaseId: "r2" });
  });

  it("the client can pick it only while they can still edit the request", () => {
    render([item({ status: "NEW" })], "public");
    expect(host.querySelector("[data-request-release-picker]")).not.toBeNull();
    // The list is the component's own state, so a different request needs a fresh mount.
    act(() => root.unmount());
    root = createRoot(host);
    render([item({ status: "PROMOTED", releaseId: "r1", taskId: "t1", stage: "SCHEDULED" })], "public");
    expect(host.querySelector("[data-request-release-picker]")).toBeNull();
  });
});
