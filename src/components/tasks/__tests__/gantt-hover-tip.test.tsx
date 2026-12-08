// @vitest-environment jsdom
/**
 * A bar's hover card (§236). It used to be a CSS card centred over the whole bar inside the
 * chart's scroller, so a long phase scrolled to today showed it as a clipped scrap in the chart's
 * top-left corner, with the browser's own `title` tooltip drawn on top. It now follows the
 * pointer, through a portal, inside the window, and opens below a bar with no room above.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GanttChart, type GanttBlock } from "../gantt-chart";

const BLOCK: GanttBlock = {
  id: "b1",
  name: "Build",
  startDate: "2026-11-20",
  endDate: "2026-12-10",
  progress: 92,
  tasks: [{ title: "Unsub for emails", done: false }],
  statusCounts: { BACKLOG: 0, TODO: 1, DOING: 1, IN_REVIEW: 1, UI_DONE: 0, DONE: 35 },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no ResizeObserver; the chart measures its width with one.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<GanttChart blocks={[BLOCK]} milestones={[]} />));
});
afterEach(() => act(() => root.unmount()));

const bar = () => host.querySelector('[data-full-text="Build"]') as HTMLElement;
const tip = () => document.querySelector("[data-gantt-tip]") as HTMLElement | null;
function hover(el: HTMLElement, rect: Partial<DOMRect>, clientX: number) {
  el.getBoundingClientRect = () => ({ left: 0, right: 0, width: 0, height: 28, x: 0, y: 0, toJSON() {}, top: 0, bottom: 28, ...rect }) as DOMRect;
  act(() => {
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX, clientY: (rect.top ?? 0) + 10 }));
    el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY: (rect.top ?? 0) + 10 }));
  });
}

describe("a Gantt bar's hover card (§236)", () => {
  it("has no browser title tooltip to draw over it, but keeps the full name for the clipping audit", () => {
    expect(bar()).not.toBeNull();
    expect(bar().getAttribute("title")).toBeNull();
    expect(tip()).toBeNull();
  });

  it("⚠️ renders outside the chart (fixed, in the body), at the pointer, with the bar's details", () => {
    hover(bar(), { top: 400, bottom: 428 }, 600);
    const t = tip()!;
    expect(t).not.toBeNull();
    expect(host.contains(t)).toBe(false);
    expect(t.style.position).toBe("fixed");
    expect(t.textContent).toContain("Build");
    expect(t.textContent).toContain("92%");
  });

  it("opens below a bar at the top of the window, never above it off-screen", () => {
    hover(bar(), { top: 2, bottom: 30 }, 600);
    expect(parseFloat(tip()!.style.top)).toBeGreaterThanOrEqual(30);
  });

  it("stays inside the window when the pointer is at its left edge", () => {
    hover(bar(), { top: 400, bottom: 428 }, 0);
    expect(parseFloat(tip()!.style.left)).toBeGreaterThanOrEqual(8);
  });

  it("goes when the pointer leaves", () => {
    hover(bar(), { top: 400, bottom: 428 }, 600);
    act(() => bar().dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })));
    expect(tip()).toBeNull();
  });
});
