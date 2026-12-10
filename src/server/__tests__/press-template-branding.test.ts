/**
 * The Press template carries the business that made it (CLAUDE.md §271).
 *
 * `fixtures/press-template.gitwork.sha256.json` holds the SHA-256 of every part of the template
 * as it was built BEFORE §271, for all three covers, with the inputs below. A Gitwork document
 * must still hash the same, part for part.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { GITWORK } from "@/lib/gitwork";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { GITWORK_IDENTITY, workspaceIdentity, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { buildGitworkPressTemplate } from "@/server/documents/press-template";

const golden = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "press-template.gitwork.sha256.json"), "utf8"),
) as Record<string, string>;

const COVERS = ["dark", "light", "simple"] as const;

async function build(cover: (typeof COVERS)[number], identity?: WorkspaceIdentity) {
  const bytes = await buildGitworkPressTemplate({
    title: "Proposal for Acme",
    clientName: "Acme",
    documentNumber: "PROP-1",
    cover,
    accentClause: "converting more",
    standfirst: "A plan.",
    preparedBy: "Harry",
    date: new Date("2026-12-01T00:00:00Z"),
    ...(identity ? { identity } : {}),
  });
  return unzipSync(new Uint8Array(bytes));
}

async function hashes(identity?: WorkspaceIdentity) {
  const out: Record<string, string> = {};
  for (const cover of COVERS) {
    const files = await build(cover, identity);
    for (const [name, data] of Object.entries(files)) {
      const text = name.endsWith(".xml") || name.endsWith(".rels");
      out[`${cover}:${name}`] = createHash("sha256").update(text ? strFromU8(data) : data).digest("hex");
    }
  }
  return out;
}

describe("Gitwork-unchanged: the Press template", () => {
  it("is part-for-part what it was, with no identity", async () => {
    expect(await hashes()).toEqual(golden);
  });

  it("is part-for-part what it was, with Gitwork's identity", async () => {
    expect(await hashes(GITWORK_IDENTITY)).toEqual(golden);
  });
});

describe("another business's Press template", () => {
  const acme = workspaceIdentity({
    slug: "acme",
    name: "Acme",
    branding: parseWorkspaceBranding({
      companyName: "Acme Studio",
      legal: { companyNumber: "01234567", website: "acme.test" },
    }),
  });

  it.each(COVERS)("%s cover names it and none of Gitwork", async (cover) => {
    const files = await build(cover, acme);
    const xml = Object.entries(files)
      .filter(([name]) => name.endsWith(".xml"))
      .map(([, data]) => strFromU8(data))
      .join("\n");
    expect(xml).toMatch(/ACME STUDIO|Acme Studio/);
    expect(xml).toContain("COMPANY NO. 01234567");
    for (const marker of [GITWORK.companyNumber, "gitwork.co.uk", "GITWORK.CO.UK", "From prompt to production"]) {
      expect(xml).not.toContain(marker);
    }
  });
});
