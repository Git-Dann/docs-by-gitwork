/**
 * Dispatch's client guide (§219): which files in a client's Drive folder are `_INDEX.md` and
 * `AGENTS.md`, which copy wins, and whether an uploaded Markdown file can be read at all.
 */
import { describe, expect, it } from "vitest";
import { clipGuide, downloadableAsText, guideNameOf, guideQuery, pickGuides } from "../drive-guide";

describe("guideNameOf", () => {
  it("_INDEX and AGENTS, as Markdown, text or a Google Doc, in any case", () => {
    expect(guideNameOf("_INDEX.md")).toBe("_INDEX");
    expect(guideNameOf("agents.md")).toBe("AGENTS");
    expect(guideNameOf("AGENTS")).toBe("AGENTS");
    expect(guideNameOf(" _index.txt ")).toBe("_INDEX");
  });

  it("not a file that only mentions them", () => {
    expect(guideNameOf("INDEX.md")).toBeNull();
    expect(guideNameOf("AGENTS (old).md")).toBeNull();
    expect(guideNameOf("_INDEX.pdf")).toBeNull();
    expect(guideNameOf(null)).toBeNull();
  });
});

describe("pickGuides", () => {
  it("one per guide, _INDEX first, the most recently edited copy", () => {
    const picked = pickGuides([
      { id: "a1", name: "AGENTS.md", modifiedTime: "2026-11-01T00:00:00Z" },
      { id: "i1", name: "_INDEX.md", modifiedTime: "2026-10-01T00:00:00Z" },
      { id: "a2", name: "AGENTS", modifiedTime: "2026-12-01T00:00:00Z" },
      { id: "x", name: "Agents notes.md", modifiedTime: "2026-12-02T00:00:00Z" },
    ]);
    expect(picked.map((p) => [p.guide, p.file.id])).toEqual([
      ["_INDEX", "i1"],
      ["AGENTS", "a2"],
    ]);
  });

  it("nothing when the folder keeps no guide", () => {
    expect(pickGuides([{ id: "x", name: "Brief.docx" }])).toEqual([]);
  });
});

describe("guideQuery", () => {
  it("only the top of the client's folder, never a folder, and the id can't break out of its quotes", () => {
    const q = guideQuery("abc'123");
    expect(q.startsWith("'abc\\'123' in parents and trashed = false")).toBe(true);
    expect(q).toContain("mimeType != 'application/vnd.google-apps.folder'");
    expect(q).toContain("name contains '_INDEX'");
    expect(q).toContain("name contains 'agents'");
  });
});

describe("downloadableAsText", () => {
  it("⚠️ an uploaded .md that Drive typed as octet-stream is still text", () => {
    expect(downloadableAsText("application/octet-stream", "AGENTS.md")).toBe(true);
    expect(downloadableAsText("text/markdown", "x")).toBe(true);
  });

  it("not a binary that happens to be near them", () => {
    expect(downloadableAsText("application/pdf", "_INDEX.pdf")).toBe(false);
    expect(downloadableAsText("application/octet-stream", "build.zip")).toBe(false);
  });
});

describe("clipGuide", () => {
  it("whole when short, cut with a note when long", () => {
    expect(clipGuide("  # Index\r\nline  ")).toBe("# Index\nline");
    const cut = clipGuide("x".repeat(50), 10);
    expect(cut.startsWith("xxxxxxxxxx\n\n[… cut: the guide is 50 characters")).toBe(true);
  });
});
