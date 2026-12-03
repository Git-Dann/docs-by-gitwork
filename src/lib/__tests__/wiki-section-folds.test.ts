import { describe, expect, it } from "vitest";
import { foldedChildren, foldedInto, foldedSections } from "../wiki-section-folds";

/** §205: Timeline lives inside Plan, Course requests inside Requests, only when both are there. */
describe("wiki section folds", () => {
  const all = ["intake", "board", "timeline", "course-requests", "meetings"];

  it("shows a folded page inside its parent", () => {
    expect(foldedInto("timeline", all)).toBe("board");
    expect(foldedInto("course-requests", all)).toBe("intake");
    expect(foldedInto("meetings", all)).toBe("meetings");
    expect(foldedSections(all)).toEqual(["timeline", "course-requests"]);
    expect(foldedChildren("board", all)).toEqual(["timeline"]);
    expect(foldedChildren("intake", all)).toEqual(["course-requests"]);
  });

  it("keeps a page of its own when the parent isn't available to this viewer", () => {
    // A client shared the Timeline but not the Board must not be shown a Board nobody shared.
    const noBoard = ["intake", "timeline"];
    expect(foldedInto("timeline", noBoard)).toBe("timeline");
    expect(foldedSections(noBoard)).toEqual([]);
    expect(foldedChildren("board", noBoard)).toEqual([]);
  });

  it("folds nothing into a parent whose child isn't available", () => {
    const noCourses = ["intake", "board"];
    expect(foldedChildren("intake", noCourses)).toEqual([]);
    expect(foldedInto("course-requests", noCourses)).toBe("course-requests");
  });
});
