import { describe, expect, it } from "vitest";
import { libraryAction, libraryActions, libraryPlace } from "@/lib/library-fixes";
import type { VulnerablePackage } from "@/types/code-health";
import { dependencyChecks } from "../checks";
import { addEpss } from "../epss";
import { endOfLifeCheck, runtimePins } from "../end-of-life";
import { deprecatedCheck, outsideSources, registrySourceCheck } from "../library-upkeep";
import { importUses, missingFromRegistry, packageOf, packageUsage, undeclaredCheck, undeclaredImports, type UndeclaredInput } from "../package-imports";
import type { LicenceAudit } from "../licences";

const vuln = (over: Partial<VulnerablePackage> = {}): VulnerablePackage => ({
  ecosystem: "npm", name: "tar", version: "4.0.0", lockfile: "package-lock.json", direct: false, severity: "high",
  advisories: [{ id: "GHSA-1", aliases: ["CVE-2026-1000"], summary: "", severity: "high", fixedIn: "4.1.0", url: "" }], ...over,
});
const audit = (vulnerable: VulnerablePackage[]) => {
  const counts = { critical: 0, high: 0, moderate: 0, low: 0, unknown: 0 };
  for (const v of vulnerable) if (v.dev !== true) counts[v.severity]++;
  return { dependencies: { status: "checked", reason: null, lockfiles: [{ path: "package-lock.json", ecosystem: "npm", packages: 10 }], packages: 10, vulnerable, counts, devOnly: vulnerable.filter((v) => v.dev).length, checkedAt: "" } } as never;
};
const osv = (v: VulnerablePackage[]) => dependencyChecks(audit(v)).find((c) => c.checkKey === "dependency_osv_vulnerabilities")!;

describe("vulnerable libraries by whether they matter", () => {
  it("only warns when they are for development only", () => {
    const c = osv([vuln({ dev: true, severity: "critical" })]);
    expect(c.status).toBe("WARN");
    expect(c.detail).toContain("only used by developers");
  });
  it("fails for production ones, and for ones nobody could place", () => {
    expect(osv([vuln({ dev: false })]).status).toBe("FAIL");
    expect(osv([vuln({ dev: null })]).status).toBe("FAIL");
    expect(osv([vuln({ dev: null })]).detail).not.toContain("go into the live product");
  });
  it("says what to do, naming the library the project controls", () => {
    expect(libraryAction(vuln({ direct: true }))).toBe("Upgrade tar to 4.1.0, clears 1 warning");
    expect(libraryAction(vuln({ via: ["forever"] }))).toContain("Update forever");
    expect(libraryAction(vuln({ advisories: [{ ...vuln().advisories[0], fixedIn: null }], direct: true }))).toContain("No fixed version yet");
    expect(libraryActions([vuln({ via: ["forever"] }), vuln({ name: "ini", via: ["forever"] })])).toHaveLength(1);
  });
  it("says not imported, and never unreachable", () => {
    expect(libraryPlace(vuln({ dev: false, via: ["forever"], imported: false }))).toBe("in production · brought in by forever · forever is not imported by your code");
    expect(libraryPlace(vuln({ direct: true, imported: null }))).toBe("chosen by the project");
  });
  it("adds the chance of attack, and admits when it could not", async () => {
    const v = vuln();
    expect(await addEpss([v], (async () => new Response(JSON.stringify({ data: [{ cve: "CVE-2026-1000", epss: "0.42" }] }))) as typeof fetch)).toBe(true);
    expect(v.advisories[0].epss).toBe(0.42);
    expect(await addEpss([vuln()], (async () => new Response("", { status: 503 })) as typeof fetch)).toBe(false);
  });
});

describe("end of support", () => {
  const cycles = new Map([["nodejs", [{ cycle: "24", eol: "2028-04-30" }, { cycle: "22", eol: "2027-04-30" }, { cycle: "18", eol: "2025-04-30" }]]]) as never;
  const now = new Date("2026-12-23T00:00:00Z");
  const pins = (files: Record<string, string>) => runtimePins(new Map(Object.entries(files)), []);

  it("reads exact pins and ignores ranges, tags and test matrices", () => {
    expect(pins({ ".nvmrc": "v18.17.0\n" })[0]).toMatchObject({ product: "nodejs", version: "18.17.0" });
    expect(pins({ Dockerfile: "FROM --platform=linux/amd64 node:18-alpine AS b\nFROM python:3.9-slim\nFROM nginx:1.2\n" }).map((p) => `${p.product} ${p.version}`)).toEqual(["nodejs 18", "python 3.9"]);
    expect(pins({ "package.json": '{"engines":{"node":">=18"}}', ".nvmrc": "lts/*", Dockerfile: "FROM node:lts" })).toEqual([]);
    expect(pins({ ".github/workflows/a.yml": "      node-version: ${{ matrix.node }}\n      node-version: [18, 20]\n" })).toEqual([]);
    expect(runtimePins(new Map(), [{ ecosystem: "npm", name: "next", version: "14.2.3", direct: true }])[0]).toMatchObject({ product: "nextjs", version: "14.2.3" });
  });
  it("fails an ended version with its date, passes a supported one", () => {
    const c = endOfLifeCheck(pins({ ".nvmrc": "18" }), cycles, now);
    expect(c.status).toBe("FAIL");
    expect(c.detail).toContain("30 April 2025");
    expect(endOfLifeCheck(pins({ ".nvmrc": "24" }), cycles, now).status).toBe("PASS");
    expect(endOfLifeCheck(pins({ ".github/workflows/a.yml": "  node-version: 18\n" }), cycles, now).status).toBe("WARN");
  });
  it("is inconclusive with nothing pinned or no dates", () => {
    expect(endOfLifeCheck([], cycles, now).status).toBe("INCONCLUSIVE");
    expect(endOfLifeCheck(pins({ ".nvmrc": "18" }), new Map([["nodejs", null]]), now).status).toBe("INCONCLUSIVE");
  });
});

describe("undeclared imports", () => {
  const run = (code: Record<string, string>, over: Partial<UndeclaredInput> = {}) => undeclaredImports({
    imports: Object.entries(code).map(([path, t]) => ({ path, ...importUses(path, t) })),
    config: new Map(), manifests: [{ path: "package.json", json: { name: "app", dependencies: { react: "19" } } }],
    files: Object.keys(code), locked: [{ ecosystem: "npm", name: "jose" }], resolve: () => null, ...over,
  });

  it("finds a package nobody declared, and knows one that arrives by luck", () => {
    expect(run({ "src/a.ts": 'import x from "super-fast-json-helper";\nimport { j } from "jose";' })).toEqual([
      { name: "super-fast-json-helper", path: "src/a.ts", inLockfile: false }, { name: "jose", path: "src/a.ts", inLockfile: true },
    ]);
  });
  it("leaves alone everything that isn't one", () => {
    expect(run({
      "src/a.tsx": 'import React from "react";\nimport fs from "node:fs";\nimport path from "path";\nimport x from "@/lib/x";\nimport "./b.css";\nimport type { Y } from "some-types";\nimport "server-only";\nimport z from "virtual:pwa";\nimport c from "components/Button";',
      "src/components/Button.tsx": "export {}",
      "src/o.ts": 'try { require("fast-optional") } catch {}\nimport("maybe-there").catch(() => null)',
      "src/t.test.ts": 'import x from "only-in-tests"',
      "scripts/x.ts": 'import x from "only-in-scripts"',
      "src/mod.d.ts": 'declare module "my-virtual" { export const a: 1 }',
      "src/v.ts": 'import { a } from "my-virtual"',
      "src/alias.ts": 'import q from "aliased-thing"',
    }, { config: new Map([["vite.config.ts", 'alias: { "aliased-thing": "/src/q" }']]) })).toEqual([]);
  });
  it("counts a sibling workspace's declaration, and a path alias", () => {
    const manifests = [{ path: "package.json", json: {} }, { path: "packages/ui/package.json", json: { name: "@me/ui", dependencies: { cmdk: "1" } } }];
    expect(run({ "apps/web/a.ts": 'import "cmdk";\nimport "@me/ui/button"' }, { manifests })).toEqual([]);
    expect(run({ "src/a.ts": 'import "shared-thing"' }, { resolve: () => "src/shared.ts" })).toEqual([]);
  });
  it("fails only for a name the registry has never heard of", async () => {
    const asked: string[] = [];
    const http = (async (u: string) => { asked.push(u); return new Response(null, { status: u.endsWith("made-up") ? 404 : 200 }); }) as unknown as typeof fetch;
    const reg = await missingFromRegistry(["made-up", "real", "@acme/private"], "@acme:registry=https://npm.acme.test\n", http);
    expect(asked).toHaveLength(2); // the private scope is never sent
    const u = (name: string) => ({ name, path: "a.ts", inLockfile: false });
    expect(undeclaredCheck([u("made-up")], reg, { complete: true, files: 1 })).toMatchObject({ status: "FAIL", severity: "HIGH" });
    expect(undeclaredCheck([u("real"), u("@acme/private")], reg, { complete: true, files: 1 }).status).toBe("WARN");
    expect(undeclaredCheck([], reg, { complete: true, files: 3 }).status).toBe("PASS");
    expect(undeclaredCheck([], reg, { complete: false, files: 3 }).status).toBe("INCONCLUSIVE");
  });
  it("names packages, and says 'not imported' only after reading everything", () => {
    expect([packageOf("@a/b/c"), packageOf("lodash/fp"), packageOf("fs/promises"), packageOf("https://x.test/a")]).toEqual(["@a/b", "lodash", null, null]);
    const f = [{ path: "a.vue", ...importUses("a.vue", '<template>don\'t</template><script setup>import x from "used"</script>') }];
    expect(packageUsage(f, new Map(), [], true)("used")).toBe(true);
    expect(packageUsage(f, new Map(), [], true)("unused")).toBe(false);
    expect(packageUsage(f, new Map(), [], false)("unused")).toBeNull();
  });
});

describe("retired libraries and where they come from", () => {
  const lic = (over: Partial<LicenceAudit>): LicenceAudit => ({ status: "checked", reason: null, direct: 10, known: 10, findings: [], project: null, answered: 10, deprecated: [], ...over });
  it("reports what the publisher retired", () => {
    expect(deprecatedCheck(lic({ deprecated: [{ ecosystem: "npm", name: "request", version: "2.88.2", reason: "gone" }] }))).toMatchObject({ status: "WARN" });
    expect(deprecatedCheck(lic({})).status).toBe("PASS");
    expect(deprecatedCheck(lic({ answered: 2 })).status).toBe("INCONCLUSIVE");
    expect(deprecatedCheck(null).status).toBe("INCONCLUSIVE");
  });
  it("tells a repository and a bare download from any registry", () => {
    const sha = "a".repeat(40);
    const npm = JSON.stringify({ packages: {
      "": {}, "node_modules/ok": { resolved: "https://registry.npmjs.org/ok/-/ok-1.0.0.tgz" }, "node_modules/priv": { resolved: "https://npm.acme.test/priv/-/priv-1.0.0.tgz" },
      "node_modules/g": { resolved: `git+ssh://git@github.com/o/g.git#${sha}` }, "node_modules/h": { resolved: "http://files.test/h.tgz" }, "node_modules/w": { resolved: "packages/w", link: true },
    } });
    expect(outsideSources("package-lock.json", npm).map((s) => [s.name, s.kind, s.fixed])).toEqual([["g", "git", true], ["h", "insecure", false]]);
    expect(outsideSources("yarn.lock", `g@o/g:\n  version "1.0.0"\n  resolved "https://codeload.github.com/o/g/tar.gz/${sha}"\n\nok@^1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/ok/-/ok-1.0.0.tgz#abc"\n`).map((s) => s.name)).toEqual(["g"]);
    expect(outsideSources("pnpm-lock.yaml", `packages:\n\n  g@https://codeload.github.com/o/g/tar.gz/${sha}:\n    resolution: {tarball: https://codeload.github.com/o/g/tar.gz/${sha}}\n\n  ok@1.0.0:\n    resolution: {integrity: sha512-x}\n`).map((s) => s.name)).toEqual(["g"]);
  });
  it("passes a registry-only lockfile, and admits one it could not read", () => {
    expect(registrySourceCheck([], { read: ["yarn.lock"], unread: [] })?.status).toBe("PASS");
    expect(registrySourceCheck([], { read: [], unread: ["yarn.lock"] })?.status).toBe("INCONCLUSIVE");
    expect(registrySourceCheck([], { read: [], unread: [] })).toBeNull();
  });
});
