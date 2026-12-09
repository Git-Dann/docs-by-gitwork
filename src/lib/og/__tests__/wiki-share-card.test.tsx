import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WikiShareCard } from "@/lib/og/wiki-share-card";
import type { WikiSharePreview } from "@/lib/wiki-share-preview";

const preview: WikiSharePreview = {
  clientName: "Big Wedge Golf",
  section: "board",
  sectionLabel: "Plan",
  kicker: "Next release",
  title: "v2.0.5",
  subtitle: "Q4: Refinement",
  facts: ["Due Mon 14 Dec", "8 of 12 done"],
  progress: 8 / 12,
};

describe("WikiShareCard", () => {
  it("shows the client, the page, the release and its facts, with a progress bar", () => {
    const html = renderToStaticMarkup(<WikiShareCard preview={preview} logoDataUri="data:image/png;base64,AAAA" />);
    for (const text of ["Big Wedge Golf", "Plan", "Next release", "v2.0.5", "Q4: Refinement", "Due Mon 14 Dec", "8 of 12 done"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('data-progress="67"');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
  });

  it("draws no bar when there's nothing to measure, and no broken logo", () => {
    const html = renderToStaticMarkup(
      <WikiShareCard preview={{ ...preview, kicker: null, facts: [], progress: null }} logoDataUri={null} />,
    );
    expect(html).not.toContain("data-progress");
    expect(html).not.toContain("<img");
  });
});
