/**
 * The wiki sends Code Handover without file contents (CLAUDE.md §155): PollenIQ's code was 1 MB on
 * every wiki load. The light copy must keep everything else, so the dashboard card and the
 * client-visibility check read the same as before.
 */
import { describe, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ clientWiki: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { liteCodeHandover, loadWikiCodeHandover, type WikiCodeHandoverSection } from "../wiki-code";

const section = {
  enabled: true,
  modules: [
    {
      id: "m1",
      name: "Sender",
      versions: [
        { id: "v1", label: "v1.0", isCurrent: true, files: [{ id: "f1", filename: "sender.ino", language: "cpp", content: "x".repeat(535_000) }] },
      ],
    },
  ],
} as unknown as WikiCodeHandoverSection;

describe("liteCodeHandover", () => {
  it("drops every file's contents and nothing else", () => {
    const lite = liteCodeHandover(section);
    expect(lite.lite).toBe(true);
    const file = lite.modules[0].versions[0].files[0];
    expect(file).toEqual({ id: "f1", filename: "sender.ino", language: "cpp", content: "" });
    expect(lite.modules[0].versions[0]).toMatchObject({ id: "v1", label: "v1.0", isCurrent: true });
    expect(JSON.stringify(lite).length).toBeLessThan(500);
  });

  it("leaves the original alone", () => {
    liteCodeHandover(section);
    expect(section.modules[0].versions[0].files[0].content.length).toBe(535_000);
  });
});

describe("loadWikiCodeHandover without contents (§430)", () => {
  const at = new Date("2026-12-01T10:00:00Z");
  const version = (id: string, isCurrent: boolean, createdAt: Date, withContent: boolean) => ({
    id, label: id, notes: null, isCurrent, isMaster: !isCurrent, variantId: null, createdAt, updatedAt: at,
    createdByName: "Dan", createdByClient: false, updatedByName: null,
    files: [
      withContent
        ? { id: `${id}-f`, filename: "a.ino", language: "cpp", content: "body", orderKey: 0, versionId: id }
        : { id: `${id}-f`, filename: "a.ino", language: "cpp" },
    ],
  });
  const row = (withContent: boolean) => ({
    codeHandoverEnabled: true,
    codeModules: [
      {
        id: "m1", name: "Sender", description: null, lockedAt: null, lockedByName: null,
        variants: [{ id: "va", name: "Venue", notes: null, baseVersionId: "v1", baseLabel: "v1", createdByName: null, createdAt: at }],
        versions: [version("v1", false, at, withContent), version("v2", true, new Date(at.getTime() - 1000), withContent)],
      },
    ],
  });

  it("is exactly the light copy of the full load, and never selects the contents", async () => {
    db.clientWiki.findUnique.mockResolvedValueOnce(row(true));
    const full = await loadWikiCodeHandover("c1");
    db.clientWiki.findUnique.mockResolvedValueOnce(row(false));
    const lite = await loadWikiCodeHandover("c1", { content: false });
    expect(liteCodeHandover(lite)).toEqual(liteCodeHandover(full));
    const args = db.clientWiki.findUnique.mock.calls[1][0];
    expect(args.select.codeModules.include.versions.include.files.select).toEqual({ id: true, filename: true, language: true });
  });
});
