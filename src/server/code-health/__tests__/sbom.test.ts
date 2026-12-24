import { describe, expect, it } from "vitest";
import { buildSbom, purl } from "../sbom";

describe("purl", () => {
  it.each([
    ["npm", "@scope/pkg", "1.0.0", "pkg:npm/%40scope/pkg@1.0.0"],
    ["PyPI", "Typing_Extensions", "4.1", "pkg:pypi/typing-extensions@4.1"],
    ["Go", "github.com/a/b", "1.2.3", "pkg:golang/github.com/a/b@v1.2.3"],
    ["Maven", "org.x:lib", "2.0", "pkg:maven/org.x/lib@2.0"],
    ["SwiftURL", "github.com/apple/swift-nio", "2.1.0", "pkg:swift/github.com/apple/swift-nio@2.1.0"],
  ] as const)("%s %s", (ecosystem, name, version, want) => expect(purl({ ecosystem, name, version })).toBe(want));
});

describe("buildSbom", () => {
  const packages = [{ ecosystem: "npm" as const, name: "a", version: "1.0.0", direct: true }, { ecosystem: "npm" as const, name: "a", version: "1.0.0", direct: true }, { ecosystem: "npm" as const, name: "b", version: "2.0.0", direct: false }];
  const advisory = { id: "GHSA-1", aliases: [], summary: "bad", severity: "moderate" as const, fixedIn: "1.0.1", url: "https://osv.dev/GHSA-1" };
  const build = (status: "checked" | "unavailable") => buildSbom({
    repo: "o/r", commit: "abc", packages, licences: new Map([["pkg:npm/a@1.0.0", ["MIT"]]]), at: new Date(0), serial: "s",
    audit: { status, reason: null, lockfiles: [{ path: "package-lock.json", ecosystem: "npm", packages: 2 }], vulnerable: [{ ecosystem: "npm", name: "a", version: "1.0.0", lockfile: "package-lock.json", direct: true, severity: "moderate", advisories: [advisory] }] },
  }) as { specVersion: string; components: { purl: string; licenses?: unknown }[]; vulnerabilities: { affects: { ref: string }[]; ratings: { severity: string }[] }[]; metadata: { properties: { name: string; value: string }[] } };

  it("lists each library once, with its licence, and ties each vulnerability to it", () => {
    const b = build("checked");
    expect(b.components.map((c) => c.purl)).toEqual(["pkg:npm/a@1.0.0", "pkg:npm/b@2.0.0"]);
    expect(b.components[0]!.licenses).toEqual([{ expression: "MIT" }]);
    expect(b.vulnerabilities[0]).toMatchObject({ affects: [{ ref: "pkg:npm/a@1.0.0" }], ratings: [{ severity: "medium" }] });
  });
  it("says when vulnerabilities were never checked, so an empty list is not read as none", () => {
    expect(build("unavailable").metadata.properties.find((p) => p.name === "pulse:vulnerabilities")!.value).toMatch(/^not checked/);
  });
});
