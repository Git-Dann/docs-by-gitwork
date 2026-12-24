import { describe, expect, it } from "vitest";
import { lockGraph, readGraph, statedDev } from "../lock-graph";

const none = { beside: null, all: [] };

describe("npm lockfiles", () => {
  const v3 = JSON.stringify({
    packages: {
      "": { dependencies: { a: "1" }, devDependencies: { t: "1" } },
      "node_modules/a": { version: "1.0.0", dependencies: { shared: "2" } },
      "node_modules/a/node_modules/shared": { version: "2.0.0" },
      "node_modules/t": { version: "1.0.0", dependencies: { shared: "1", deep: "1" } },
      "node_modules/shared": { version: "1.0.0" },
      "node_modules/deep": { version: "1.0.0" },
      "node_modules/orphan": { version: "9.0.0" },
    },
  });

  it("separates what reaches production from what only developers install, per version", () => {
    const r = readGraph(lockGraph("package-lock.json", v3, none)!);
    expect(r.dev.get("a@1.0.0")).toBe(false);
    expect(r.dev.get("shared@2.0.0")).toBe(false);
    expect(r.dev.get("shared@1.0.0")).toBe(true);
    expect(r.dev.get("deep@1.0.0")).toBe(true);
    expect(r.dev.has("orphan@9.0.0")).toBe(false); // nobody reached it: not known, so not "development only"
    expect(r.via("shared", "2.0.0")).toEqual(["a"]);
    expect(r.via("deep", "1.0.0")).toEqual(["t"]);
    expect(r.via("a", "1.0.0")).toEqual([]);
  });

  it("reads a workspace's own dependencies through its link", () => {
    const r = readGraph(lockGraph("package-lock.json", JSON.stringify({ packages: {
      "": { workspaces: ["packages/*"], devDependencies: { x: "1" } },
      "node_modules/web": { resolved: "packages/web", link: true },
      "packages/web": { version: "0.0.0", dependencies: { x: "1" } },
      "node_modules/x": { version: "1.0.0" },
    } }), none)!);
    expect(r.dev.get("x@1.0.0")).toBe(false); // production in one place is production
  });

  it("reads lockfileVersion 1 with the manifest beside it", () => {
    const lock = JSON.stringify({ dependencies: {
      a: { version: "1.0.0", requires: { b: "1" } }, b: { version: "1.0.0" }, t: { version: "1.0.0", requires: { b: "2" }, dependencies: { b: { version: "2.0.0" } } },
    } });
    const r = readGraph(lockGraph("package-lock.json", lock, { beside: JSON.stringify({ dependencies: { a: "1" }, devDependencies: { t: "1" } }), all: [] })!);
    expect(r.dev.get("b@1.0.0")).toBe(false);
    expect(r.dev.get("b@2.0.0")).toBe(true);
    expect(lockGraph("package-lock.json", lock, none)).toBeNull(); // no manifest, no answer
  });
});

describe("yarn and pnpm lockfiles", () => {
  const manifest = JSON.stringify({ dependencies: { a: "^1.0.0" }, devDependencies: { "@t/x": "^1.0.0" } });

  it("reads yarn 1", () => {
    const lock = `# yarn lockfile v1\n\na@^1.0.0:\n  version "1.2.0"\n  resolved "https://registry.yarnpkg.com/a"\n  dependencies:\n    b "^1.0.0"\n\n"@t/x@^1.0.0":\n  version "1.0.0"\n  dependencies:\n    b "^2.0.0"\n\nb@^1.0.0:\n  version "1.5.0"\n\nb@^2.0.0:\n  version "2.5.0"\n`;
    const r = readGraph(lockGraph("yarn.lock", lock, { beside: null, all: [manifest] })!);
    expect(r.dev.get("b@1.5.0")).toBe(false);
    expect(r.dev.get("b@2.5.0")).toBe(true);
    expect(r.via("b", "2.5.0")).toEqual(["@t/x"]);
  });

  it("reads yarn berry", () => {
    const lock = `__metadata:\n  version: 8\n\n"a@npm:^1.0.0":\n  version: 1.2.0\n  resolution: "a@npm:1.2.0"\n  dependencies:\n    b: "npm:^1.0.0"\n  languageName: node\n\n"b@npm:^1.0.0":\n  version: 1.5.0\n  resolution: "b@npm:1.5.0"\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n  dependencies:\n    a: "npm:^1.0.0"\n`;
    const r = readGraph(lockGraph("yarn.lock", lock, { beside: null, all: [manifest] })!);
    expect(r.dev.get("b@1.5.0")).toBe(false);
    expect(r.via("b", "1.5.0")).toEqual(["a"]);
  });

  it("reads pnpm 9, peers in brackets and all", () => {
    const lock = `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      a:\n        specifier: ^1.0.0\n        version: 1.2.0(b@1.5.0)\n    devDependencies:\n      '@t/x':\n        specifier: ^1.0.0\n        version: 1.0.0\n\npackages:\n\n  a@1.2.0:\n    resolution: {integrity: sha512-x}\n\nsnapshots:\n\n  a@1.2.0(b@1.5.0):\n    dependencies:\n      b: 1.5.0\n\n  b@1.5.0: {}\n\n  '@t/x@1.0.0':\n    dependencies:\n      c: 3.0.0\n\n  c@3.0.0: {}\n`;
    const r = readGraph(lockGraph("pnpm-lock.yaml", lock, none)!);
    expect(r.dev.get("b@1.5.0")).toBe(false);
    expect(r.dev.get("c@3.0.0")).toBe(true);
    expect(r.via("c", "3.0.0")).toEqual(["@t/x"]);
  });
});

it("reads what lists say about themselves", () => {
  expect(statedDev("Pipfile.lock", JSON.stringify({ default: { django: { version: "==4.2" } }, develop: { pytest: { version: "==7.0" }, django: { version: "==4.2" } } }))).toEqual(new Map([["django@4.2", false], ["pytest@7.0", true]]));
  expect(statedDev("requirements-dev.txt", "pytest==7.0\n").get("pytest@7.0")).toBe(true);
  expect(statedDev("requirements.txt", "django==4.2\n").size).toBe(0);
});
