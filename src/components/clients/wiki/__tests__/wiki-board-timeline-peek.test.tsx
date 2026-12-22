// @vitest-environment jsdom
/**
 * A task's card on the Plan's Timeline (§433): pointing at a bar shows the task's title, who's on
 * it and its acceptance criteria; clicking keeps it open, with "Open card" only for a card the
 * viewer may open. Esc closes it.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WikiBoardTimeline } from "@/components/clients/wiki/wiki-board-timeline";
import { peekFacts } from "@/components/clients/wiki/wiki-board-timeline-peek";
import type { WikiBoardCard, WikiBoardRelease } from "@/types/wiki-board";

const NOW = Date.now();
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const RELEASE: WikiBoardRelease = { id: "r1", label: "v2.0.5 · Scorecard", version: "v2.0.5", name: "Scorecard", startDate: day(-7), endDate: day(14), cards: 1, done: 0 };

const card = (over: Partial<WikiBoardCard> = {}): WikiBoardCard =>
  ({
    id: "c1",
    title: "Scorecard redesign",
    itemType: "feature",
    tier: null,
    area: null,
    list: null,
    priority: "MEDIUM",
    estimateHours: null,
    status: "DOING",
    laneKey: "DOING",
    orderKey: 1,
    release: { id: "r1", label: RELEASE.label },
    progress: null,
    dueDate: null,
    people: ["Hassaan B."],
    signOff: null,
    feedbackCount: 0,
    description: null,
    acceptanceCriteria: "- Scores save on every hole\n- Totals update live",
    subtasks: [],
    images: [],
    removedImages: [],
    stageHistory: [],
    doneAt: null,
    dependsOn: [],
    isCard: true,
    addedByClient: false,
    updatedAt: day(0),
    ...over,
  }) as WikiBoardCard;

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

const render = (cards: WikiBoardCard[], opts: { readOnly?: boolean; onOpen?: (id: string) => void } = {}) =>
  act(() =>
    root.render(<WikiBoardTimeline cards={cards} releases={[RELEASE]} readOnly={() => opts.readOnly ?? false} onOpen={opts.onOpen ?? (() => undefined)} />),
  );
const peek = () => document.querySelector<HTMLElement>("[data-timeline-peek]");
const bar = () => host.querySelector<HTMLButtonElement>("[data-timeline-card-bar]")!;

describe("the facts on a task's card", () => {
  it("says who's on it, where it is, when it's due and what else a client needs", () => {
    const facts = peekFacts(card({ dueDate: "2026-12-01T00:00:00.000Z", estimateHours: 6, priority: "HIGH", signOff: "go_ahead", dependsOn: [{ id: "x", title: "Login" }] }), RELEASE, true);
    const by = Object.fromEntries(facts.map((f) => [f.label, f.value]));
    expect(by.Assignee).toBe("Hassaan B.");
    expect(by.Status).toBe("Doing");
    expect(by["Sign-off"]).toBeTruthy();
    expect(by.Release).toContain("v2.0.5 · Scorecard");
    expect(by.Due).toBe("1 Dec 2026, overdue");
    expect(by.Estimate).toBe("6h");
    expect(by.Priority).toBeTruthy();
    expect(by["Waits on"]).toBe("Login");
  });

  it("says plainly when nobody is on it yet", () => {
    expect(peekFacts(card({ people: [] }), null, false)[0]).toEqual({ label: "Assignee", value: "Not assigned yet" });
    expect(peekFacts(card({ people: ["Hassaan B.", "Waqar A."] }), null, false)[0]).toEqual({ label: "Assignees", value: "Hassaan B., Waqar A." });
  });
});

describe("a task's card on the Timeline", () => {
  it("shows on pointing at a bar: title, assignee and acceptance criteria, and no browser tooltip", () => {
    render([card()]);
    expect(bar().getAttribute("title")).toBeNull();
    act(() => bar().dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX: 200 })));
    expect(peek()).not.toBeNull();
    expect(peek()!.getAttribute("role")).toBe("tooltip");
    expect(peek()!.textContent).toContain("Scorecard redesign");
    expect(peek()!.textContent).toContain("Hassaan B.");
    expect(peek()!.querySelector("[data-timeline-peek-criteria]")!.textContent).toContain("Scores save on every hole");
    act(() => bar().dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(peek()).toBeNull();
  });

  it("stays open when clicked, opens the full card from there, and closes on Esc", () => {
    const onOpen = vi.fn();
    render([card()], { onOpen });
    act(() => bar().click());
    expect(peek()!.getAttribute("role")).toBe("dialog");
    act(() => bar().dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(peek()).not.toBeNull();
    const open = [...peek()!.querySelectorAll("button")].find((b) => b.textContent === "Open card")!;
    act(() => open.click());
    expect(onOpen).toHaveBeenCalledWith("c1");
    expect(peek()).toBeNull();

    act(() => bar().click());
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(peek()).toBeNull();
  });

  it("opens from the task's name in the rail too, and a task the viewer can't open has no Open card", () => {
    render([card({ isCard: false, itemType: null, acceptanceCriteria: null })], { readOnly: true });
    act(() => host.querySelector<HTMLButtonElement>("[data-timeline-card-open]")!.click());
    expect(peek()!.textContent).toContain("Task");
    expect(peek()!.textContent).toContain("None written yet.");
    expect([...peek()!.querySelectorAll("button")].some((b) => b.textContent === "Open card")).toBe(false);
  });
});
