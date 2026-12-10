import { describe, expect, it } from "vitest";
import {
  baseImageFromDockerfile,
  buildDependencySnapshot,
  databaseImageFromCompose,
  isDependencySnapshot,
} from "@/server/system/snapshot";

// A small lockfile in npm's v3 shape: a nested copy, a dev-only chain, a workspace link and a
// workspace that brings its own dependency in.
const pkg = {
  dependencies: { next: "^15.5.29", "@casualoffice/sheets": "^0.20.0", "@casualoffice/docs": "*", "@prisma/client": "^6.19.3" },
  devDependencies: { prisma: "^6.19.3", vitest: "^4.1.12" },
};
const lock = {
  lockfileVersion: 3,
  packages: {
    "": { name: "foundry", dependencies: pkg.dependencies, devDependencies: pkg.devDependencies },
    "node_modules/next": { version: "15.5.29", dependencies: { "@swc/helpers": "0.5.15" } },
    "node_modules/@swc/helpers": { version: "0.5.17" },
    "node_modules/next/node_modules/@swc/helpers": { version: "0.5.15" },
    "node_modules/@casualoffice/sheets": { version: "0.20.0", dependencies: { echarts: "6.0.0", exceljs: "^4.4.0" } },
    "node_modules/echarts": { version: "6.0.0" },
    "node_modules/exceljs": { version: "4.4.0", dependencies: { archiver: "^5.0.0" } },
    "node_modules/archiver": { version: "5.3.2", dependencies: { glob: "^7.2.3" } },
    "node_modules/glob": { version: "7.2.3" },
    // An OPTIONAL peer is the consumer's choice, not something this package pulls in.
    "node_modules/@prisma/client": { version: "6.19.3", peerDependencies: { prisma: "*" }, peerDependenciesMeta: { prisma: { optional: true } } },
    "node_modules/prisma": { version: "6.19.3", dev: true, dependencies: { "@prisma/config": "6.19.3" } },
    "node_modules/@prisma/config": { version: "6.19.3", dev: true, dependencies: { effect: "3.21.0" } },
    "node_modules/effect": { version: "3.21.0", dev: true },
    "node_modules/vitest": { version: "4.1.12", dev: true },
    "node_modules/@casualoffice/docs": { resolved: "vendor/editor/packages/react", link: true },
    "vendor/editor/packages/react": { name: "@casualoffice/docs", version: "1.4.2", dependencies: { katex: "^0.17.0" } },
    "vendor/editor/packages/react/node_modules/katex": { version: "0.17.0" },
    "node_modules/katex": { version: "0.16.9" },
  },
};

describe("buildDependencySnapshot", () => {
  const snap = buildDependencySnapshot(pkg, lock, { source: "image", generatedAt: "2026-12-09T00:00:00.000Z" });

  it("lists every direct dependency at the lockfile's resolved version, with its dev flag", () => {
    expect(snap.direct.map((d) => d.name)).toEqual(["@casualoffice/docs", "@casualoffice/sheets", "@prisma/client", "next", "prisma", "vitest"]);
    expect(snap.direct.find((d) => d.name === "next")).toEqual({ name: "next", range: "^15.5.29", installed: "15.5.29", dev: false, local: false });
    expect(snap.direct.find((d) => d.name === "prisma")).toMatchObject({ installed: "6.19.3", dev: true });
  });

  it("marks a workspace link as local, at its own version", () => {
    expect(snap.direct.find((d) => d.name === "@casualoffice/docs")).toMatchObject({ local: true, installed: "1.4.2" });
  });

  it("lists every installed copy, nested ones too, and leaves out workspace sources and links", () => {
    const helpers = snap.installed.filter((p) => p.name === "@swc/helpers").map((p) => p.version);
    expect(helpers).toEqual(["0.5.15", "0.5.17"]);
    expect(snap.installed.some((p) => p.version === "1.4.2")).toBe(false);
    expect(snap.installed.filter((p) => p.name === "katex").map((p) => p.version).sort()).toEqual(["0.16.9", "0.17.0"]);
  });

  it("knows which direct dependency pulls each package in, following Node's resolution", () => {
    const by = (name: string, version: string) => snap.installed.find((p) => p.name === name && p.version === version)!;
    expect(by("echarts", "6.0.0").via).toEqual(["@casualoffice/sheets"]);
    expect(by("glob", "7.2.3").via).toEqual(["@casualoffice/sheets"]);
    // next resolves its own nested copy, not the root one.
    expect(by("@swc/helpers", "0.5.15").via).toEqual(["next"]);
    expect(by("@swc/helpers", "0.5.17").via).toEqual([]);
    // Through the workspace link, the editor's nested katex.
    expect(by("katex", "0.17.0").via).toEqual(["@casualoffice/docs"]);
  });

  it("doesn't follow an optional peer", () => {
    expect(snap.installed.find((p) => p.name === "prisma")!.via).toEqual(["prisma"]);
  });

  it("carries the dev flag through the chain", () => {
    expect(snap.installed.find((p) => p.name === "effect")).toMatchObject({ dev: true, via: ["prisma"] });
    expect(snap.installed.find((p) => p.name === "echarts")).toMatchObject({ dev: false });
  });

  it("copes with no lockfile at all", () => {
    const empty = buildDependencySnapshot(pkg, null, { source: "repo" });
    expect(empty.direct.every((d) => d.installed === null)).toBe(true);
    expect(empty.installed).toEqual([]);
    expect(empty.lockfileVersion).toBeNull();
  });

  it("round-trips through JSON as a snapshot, and a placeholder isn't one", () => {
    expect(isDependencySnapshot(JSON.parse(JSON.stringify(snap)))).toBe(true);
    expect(isDependencySnapshot({ version: 0, error: "lockfile missing" })).toBe(false);
    expect(isDependencySnapshot(null)).toBe(false);
  });
});

describe("image names", () => {
  it("reads the Dockerfile's first FROM", () => {
    expect(baseImageFromDockerfile("FROM node:22-alpine AS base\nRUN apk add x\nFROM base AS deps\n")).toBe("node:22-alpine");
    expect(baseImageFromDockerfile("# comment\nFROM --platform=linux/amd64 node:22-alpine\n")).toBe("node:22-alpine");
    expect(baseImageFromDockerfile("RUN true\n")).toBeNull();
  });

  it("reads the db service's image from docker-compose.yml", () => {
    const compose = [
      "services:",
      "  db:",
      "    # Must ship pgvector",
      "    image: pgvector/pgvector:pg17",
      "    restart: unless-stopped",
      "  app:",
      "    image: ghcr.io/example/app:latest",
    ].join("\n");
    expect(databaseImageFromCompose(compose)).toBe("pgvector/pgvector:pg17");
    expect(databaseImageFromCompose("services:\n  app:\n    image: x\n")).toBeNull();
  });
});
