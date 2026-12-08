// @vitest-environment jsdom
/**
 * The Board columns and Releases dialogs are a fixed height, so an empty list left one line of
 * text at the top of a large blank area. The empty state is centred in the list now, with a greyed
 * example row showing what a column or a release will look like. The example is decoration: hidden
 * from screen readers and not clickable.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-tasks", () => {
  const m = { mutateAsync: vi.fn(), isPending: false };
  return {
    useSaveBoardColumns: () => m,
    useCreateRelease: () => m,
    useUpdateRelease: () => m,
    useDeleteRelease: () => m,
    useReleaseNumbering: () => ({ loading: false, on: false, set: m }),
    useReleases: () => ({ isLoading: false, data: [] }),
  };
});
vi.mock("@/hooks/use-projects", () => ({ useClientProjects: () => ({ data: { projects: [] } }) }));

import { BoardColumnsModal } from "@/components/tasks/board-columns-modal";
import { ReleasesModal } from "@/components/tasks/releases-modal";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function expectCentredSample(text: string) {
  const empty = document.querySelector("[data-empty-sample]") as HTMLElement;
  expect(empty).not.toBeNull();
  expect(empty.className).toMatch(/\bh-full\b/);
  expect(empty.className).toMatch(/\bjustify-center\b/);
  const sample = empty.querySelector("[aria-hidden]") as HTMLElement;
  expect(sample.textContent).toContain(text);
  expect(sample.className).toContain("pointer-events-none");
}

describe("an empty dialog list", () => {
  it("Board columns centres its empty state with an example column", () => {
    act(() => root.render(<BoardColumnsModal clientId="c1" columns={[]} onClose={() => undefined} />));
    expectCentredSample("QA");
  });

  it("Releases centres its empty state with an example release", () => {
    act(() => root.render(<ReleasesModal clientId="c1" onClose={() => undefined} />));
    expectCentredSample("v2.0.0");
  });
});
