// @vitest-environment jsdom
/**
 * A task in the Gantt's rail opens its card (§439), as a task on the Plan's Timeline does
 * (§433): pointing at it shows who's on it and its acceptance criteria, clicking keeps it open
 * until Esc. A task with no card stays plain text.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GanttChart, type GanttBlock } from "../gantt-chart";
import type { WikiBoardCard } from "@/types/wiki-board";

const BLOCK: GanttBlock = {
  id: "r1",
  name: "S02: Simplification week 2",
  startDate: "2026-12-08",
  endDate: "2026-12-18",
  progress: 50,
  tasks: [
    { id: "t1", title: "Ship Phase 3 writes", done: true },
    { id: "t2", title: "No card for this one", done: false },
  ],
};

const CARD = {
  id: "t1",
  title: "Ship Phase 3 writes",
  itemType: null,
  tier: null,
  area: null,
  list: null,
  priority: "MEDIUM",
  estimateHours: null,
  status: "DONE",
  laneKey: "DONE",
  orderKey: 1,
  release: { id: "r1", label: "S02" },
  progress: null,
  dueDate: null,
  people: ["Hassaan B."],
  signOff: null,
  feedbackCount: 0,
  description: null,
  acceptanceCriteria: "- Writes go to the new table",
  subtasks: [],
  images: [],
  removedImages: [],
  stageHistory: [],
  doneAt: null,
  dependsOn: [],
  isCard: false,
  addedByClient: false,
  updatedAt: "2026-12-18T00:00:00.000Z",
} as WikiBoardCard;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <GanttChart
        blocks={[BLOCK]}
        slippage={false}
        taskCard={(id) => (id === "t1" ? { card: CARD, release: { id: "r1", label: "S02", startDate: "2026-12-08", endDate: "2026-12-18" } } : null)}
      />,
    ),
  );
  // The task list starts folded; open it as the chevron does.
  act(() => (host.querySelector('[aria-label="Expand section"]') as HTMLButtonElement).click());
});
afterEach(() => act(() => root.unmount()));

const peek = () => document.querySelector("[data-timeline-peek]") as HTMLElement | null;
const task = () => host.querySelector('[data-gantt-task="t1"]') as HTMLButtonElement;

describe("a task in the Gantt's rail (§439)", () => {
  it("is a button when it has a card, and plain text when it doesn't", () => {
    expect(task()).not.toBeNull();
    expect(task().textContent).toContain("Ship Phase 3 writes");
    expect(host.querySelector('[data-gantt-task="t2"]')).toBeNull();
    expect(host.textContent).toContain("No card for this one");
  });

  it("shows the card when pointed at, and hides it on leaving", () => {
    act(() => task().dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX: 100 })));
    expect(peek()?.textContent).toContain("Hassaan B.");
    expect(peek()?.textContent).toContain("Writes go to the new table");
    expect(peek()?.getAttribute("role")).toBe("tooltip");
    act(() => task().dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(peek()).toBeNull();
  });

  it("keeps the card open when clicked, with no Open card button, until Esc", () => {
    act(() => task().click());
    expect(peek()?.getAttribute("role")).toBe("dialog");
    expect(peek()?.textContent).toContain("S02");
    expect(peek()?.textContent).not.toContain("Open card");
    // Pointing elsewhere doesn't replace a kept card.
    act(() => task().dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    expect(peek()).not.toBeNull();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(peek()).toBeNull();
  });
});
