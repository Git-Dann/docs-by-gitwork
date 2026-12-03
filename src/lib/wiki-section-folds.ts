/**
 * Wiki pages that live inside another page (Dec 2026, §205).
 *
 * - **Timeline → Plan.** The Timeline (phases on a Gantt) and the Board are the same cards, so
 *   when the Board is on, the Timeline is a view of it: the "Plan" page's Timeline view.
 * - **Course requests → Requests.** Wedge's course requests are a tab on Requests, not a third
 *   place to raise things.
 *
 * Only what the viewer sees changes. The section ids, what is enabled and what is shared stay
 * as they were, so a saved link to `timeline` or `course-requests` still opens the right thing:
 * the parent page, on that view.
 *
 * ⚠️ A fold needs BOTH pages available to this viewer. A client who was shared the Timeline but
 * not the Board keeps a Timeline page; folding it would show them a Board nobody shared.
 */

/** Section ids, kept as strings so this stays free of the sidebar's component module. */
type Section = string;

const FOLDS: ReadonlyArray<{ child: Section; parent: Section }> = [
  { child: "timeline", parent: "board" },
  { child: "course-requests", parent: "intake" },
];

/** The page a section is shown inside for this viewer: its parent when folded, else itself. */
export function foldedInto<S extends Section>(section: S, available: readonly S[]): S {
  const fold = FOLDS.find((f) => f.child === section);
  return fold && available.includes(fold.child as S) && available.includes(fold.parent as S) ? (fold.parent as S) : section;
}

/** The sections that get no row of their own in the nav, because they're shown inside another. */
export function foldedSections<S extends Section>(available: readonly S[]): S[] {
  return FOLDS.filter((f) => available.includes(f.child as S) && available.includes(f.parent as S)).map((f) => f.child as S);
}

/** The sections folded into `parent` for this viewer (for its nav row's highlight). */
export function foldedChildren<S extends Section>(parent: S, available: readonly S[]): S[] {
  return FOLDS.filter((f) => f.parent === parent && available.includes(f.child as S) && available.includes(parent)).map((f) => f.child as S);
}
