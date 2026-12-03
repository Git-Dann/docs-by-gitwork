"use client";

import { Segmented } from "@/components/ui/segmented";
import { foldedChildren, foldedInto } from "@/lib/wiki-section-folds";
import type { WikiSection } from "./wiki-sidebar";

/**
 * Requests and Course requests as tabs on one page (§205): one place a client raises things.
 * Renders nothing unless this viewer has both. Each tab keeps its own section id, so a link to
 * `course-requests` still opens it.
 */
export function WikiRequestsTabs({
  active,
  available,
  onSelect,
}: {
  active: WikiSection;
  available: readonly WikiSection[];
  onSelect: (section: WikiSection) => void;
}) {
  if (foldedInto(active, available) !== "intake") return null;
  if (!foldedChildren("intake", available).includes("course-requests")) return null;
  return (
    <Segmented
      label="Requests"
      className="mb-4"
      value={active}
      onChange={onSelect}
      options={[
        { value: "intake", label: "Requests" },
        { value: "course-requests", label: "Course requests" },
      ]}
    />
  );
}
