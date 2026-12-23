// @vitest-environment jsdom
/** RoundUp's work timeline opens a task's card, like the wiki Timeline (§439). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WikiRoundupSection } from "@/components/clients/wiki/wiki-roundup-section";
import type { WikiBoardCard } from "@/types/wiki-board";

const NOW = new Date("2026-12-23T12:00:00Z");
const BLOCK = {
  id: "b1",
  name: "Simplification",
  startDate: "2026-12-08",
  endDate: "2026-12-30",
  color: null,
  progress: 50,
  estimated: false,
  statusCounts: { BACKLOG: 0, TODO: 0, DOING: 1, IN_REVIEW: 0, UI_DONE: 0, DONE: 1 },
  tasks: [
    { id: "t1", title: "Ship Phase 3 writes", done: true, completedAt: "2026-12-18T00:00:00Z", startedAt: "2026-12-10T00:00:00Z" },
    { id: "t2", title: "Seed history", done: false, completedAt: null, startedAt: "2026-12-20T00:00:00Z" },
  ],
};
const CARD = {
  id: "t1",
  title: "Ship Phase 3 writes",
  status: "DONE",
  people: ["Hassaan B."],
  acceptanceCriteria: "- Writes go to the new table",
  release: null,
  subtasks: [],
  dependsOn: [],
  isCard: false,
  itemType: null,
  priority: "MEDIUM",
} as unknown as WikiBoardCard;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

describe("RoundUp's work timeline (§439)", () => {
  it("opens a task's card from the rail", () => {
    act(() => root.render(<WikiRoundupSection blocks={[BLOCK]} milestones={[]} blockers={[]} now={NOW} cards={{ t1: CARD }} cardReleases={[]} />));
    act(() => (host.querySelector('[aria-label="Expand section"]') as HTMLButtonElement).click());
    const task = host.querySelector('[data-gantt-task="t1"]') as HTMLButtonElement;
    expect(task).not.toBeNull();
    expect(host.querySelector('[data-gantt-task="t2"]')).toBeNull();
    act(() => task.click());
    const peek = document.querySelector("[data-timeline-peek]");
    expect(peek?.textContent).toContain("Hassaan B.");
    expect(peek?.textContent).toContain("Writes go to the new table");
  });

  it("keeps plain rows without cards", () => {
    act(() => root.render(<WikiRoundupSection blocks={[BLOCK]} milestones={[]} blockers={[]} now={NOW} />));
    act(() => (host.querySelector('[aria-label="Expand section"]') as HTMLButtonElement).click());
    expect(host.querySelector("[data-gantt-task]")).toBeNull();
    expect(host.textContent).toContain("Ship Phase 3 writes");
  });
});
