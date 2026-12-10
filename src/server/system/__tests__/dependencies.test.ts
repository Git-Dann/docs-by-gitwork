import { describe, expect, it, vi } from "vitest";

// The report module imports the Prisma client for its default database probe; the tests pass
// their own probe, so the client must never be reached.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { collectDependencyReport, isDegraded, loadSnapshot } from "@/server/system/dependencies";
import type { DependencySnapshot } from "@/server/system/snapshot";

const NOW = new Date("2026-12-09T10:00:00Z");

const snapshot: DependencySnapshot = {
  version: 1,
  generatedAt: "2026-12-09T09:00:00.000Z",
  source: "image",
  lockfileVersion: 3,
  baseImage: "node:22-alpine",
  databaseImage: "pgvector/pgvector:pg17",
  direct: [
    { name: "next", range: "^15.5.29", installed: "15.5.29", dev: false, local: false },
    { name: "next-auth", range: "^5.0.0-beta.32", installed: "5.0.0-beta.32", dev: false, local: false },
    { name: "zod", range: "^4.6.7", installed: "4.6.7", dev: false, local: false },
    { name: "tailwindcss", range: "^4.2.1", installed: "4.2.1", dev: true, local: false },
    { name: "@casualoffice/sheets", range: "^0.20.0", installed: "0.20.0", dev: false, local: false },
    { name: "three", range: "0.134.0", installed: "0.134.0", dev: false, local: false },
    { name: "flaky", range: "^1.0.0", installed: "1.0.0", dev: false, local: false },
  ],
  installed: [
    { name: "next", version: "15.5.29", dev: false, via: ["next"] },
    { name: "echarts", version: "6.0.0", dev: false, via: ["@casualoffice/sheets"] },
    { name: "zod", version: "4.6.7", dev: false, via: ["zod"] },
  ],
};

const TAGS: Record<string, Record<string, string>> = {
  next: { latest: "16.5.1", canary: "16.6.0-canary.1" },
  "next-auth": { latest: "4.24.15", beta: "5.0.0-beta.32" },
  zod: { latest: "4.6.7" },
  tailwindcss: { latest: "4.3.5" },
  "@casualoffice/sheets": { latest: "0.20.0" },
  three: { latest: "0.187.0" },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fake network: the registry, the advisory endpoint and endoflife.date. Records every call. */
function fakeFetch(opts: { advisoriesDown?: boolean; eolDown?: boolean } = {}) {
  const calls: { url: string; body?: string }[] = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
    const tags = /\/-\/package\/(.+)\/dist-tags$/.exec(url);
    if (tags) {
      const name = decodeURIComponent(tags[1]);
      if (name === "flaky") throw new Error("ECONNRESET");
      return TAGS[name] ? json(TAGS[name]) : json({}, 404);
    }
    if (url.endsWith("/latest")) return json({ repository: { type: "git", url: "git+https://github.com/vercel/next.js.git" } });
    if (url.endsWith("/advisories/bulk")) {
      if (opts.advisoriesDown) return json({ error: "nope" }, 503);
      return json({ echarts: [{ id: 1, title: "ECharts XSS", severity: "moderate", vulnerable_versions: "<6.1.0", url: "https://example.test/a" }] });
    }
    if (url.includes("endoflife.date")) {
      if (opts.eolDown) throw new Error("ENOTFOUND");
      if (url.endsWith("nodejs.json")) return json([{ cycle: "22", eol: "2027-04-30", latest: "22.24.0", support: "2025-10-21" }, { cycle: "26", eol: "2029-04-30" }]);
      if (url.endsWith("nextjs.json")) return json([{ cycle: "15", eol: "2027-01-31", latest: "15.5.29" }, { cycle: "16", eol: "2027-10-22" }]);
      if (url.endsWith("postgresql.json")) return json([{ cycle: "17", eol: "2029-11-08", latest: "17.12" }]);
    }
    return json({}, 404);
  });
  return { impl, calls };
}

const database = async () => ({ version: "17.6 (Debian 17.6-1.pgdg120+1)", full: "PostgreSQL 17.6 on x86_64", pgvector: "0.8.0", error: null });

describe("collectDependencyReport", () => {
  it("classifies every package, security first, and keeps a failed lookup to its own row", async () => {
    const { impl } = fakeFetch();
    const r = await collectDependencyReport({ snapshot, snapshotError: null, fetchImpl: impl, now: NOW, database, nodeVersion: "v22.23.5" });

    const row = (n: string) => r.packages.find((p) => p.name === n)!;
    expect(r.packages[0].name).toBe("@casualoffice/sheets");
    expect(row("@casualoffice/sheets")).toMatchObject({ group: "security", bump: "current", advisoryCount: 1, worstSeverity: "moderate" });
    expect(row("next")).toMatchObject({ group: "major", bump: "major", latest: "16.5.1", releasesUrl: "https://github.com/vercel/next.js/releases" });
    expect(row("next-auth")).toMatchObject({ group: "current", latest: "5.0.0-beta.32", latestTag: "beta", npmLatest: "4.24.15" });
    expect(row("tailwindcss")).toMatchObject({ group: "minor-patch", bump: "minor", dev: true });
    expect(row("three")).toMatchObject({ group: "major", heldBack: expect.stringContaining("vanta") });
    expect(row("flaky")).toMatchObject({ group: "unknown", bump: "unknown", error: expect.stringContaining("Couldn't check") });

    expect(r.summary).toMatchObject({ total: 7, security: 1, major: 2, minorPatch: 1, current: 2, unknown: 1 });
    expect(r.summary.advisories).toMatchObject({ moderate: 1, total: 1, production: 1 });
    expect(r.advisoryCheck).toBe("ok");
    expect(isDegraded(r)).toBe(true); // "flaky" couldn't be checked
  });

  it("only sends package names and versions to the advisory endpoint", async () => {
    const { impl, calls } = fakeFetch();
    await collectDependencyReport({ snapshot, snapshotError: null, fetchImpl: impl, now: NOW, database });
    const bulk = calls.find((c) => c.url.endsWith("/advisories/bulk"))!;
    expect(JSON.parse(bulk.body!)).toEqual({ next: ["15.5.29"], echarts: ["6.0.0"], zod: ["4.6.7"] });
    for (const c of calls) expect(c.url).toMatch(/^https:\/\/(registry\.npmjs\.org|endoflife\.date)\//);
  });

  it("reports runtime and support windows, warning as an end date nears", async () => {
    const { impl } = fakeFetch();
    const r = await collectDependencyReport({ snapshot, snapshotError: null, fetchImpl: impl, now: NOW, database, nodeVersion: "v22.23.5" });
    const item = (id: string) => r.runtime.find((i) => i.id === id)!;
    expect(item("node")).toMatchObject({ version: "22.23.5", eol: { cycle: "22", status: "approaching", latestInCycle: "22.24.0", newestCycle: "26" } });
    expect(item("next").eol).toMatchObject({ cycle: "15", status: "soon", daysLeft: 53 });
    expect(item("postgres")).toMatchObject({ version: "17.6 (Debian 17.6-1.pgdg120+1)", eol: { cycle: "17", status: "ok" } });
    expect(item("pgvector").version).toBe("0.8.0");
    expect(item("base-image").version).toBe("node:22-alpine");
    expect(item("db-image").version).toBe("pgvector/pgvector:pg17");
  });

  it("degrades instead of failing when the advisory service, endoflife.date and the database are down", async () => {
    const { impl } = fakeFetch({ advisoriesDown: true, eolDown: true });
    const r = await collectDependencyReport({
      snapshot,
      snapshotError: null,
      fetchImpl: impl,
      now: NOW,
      database: async () => {
        throw new Error("connection refused");
      },
    });
    expect(r.advisoryCheck).toBe("failed");
    expect(r.advisories).toEqual([]);
    expect(r.packages.find((p) => p.name === "@casualoffice/sheets")!.group).toBe("current");
    const node = r.runtime.find((i) => i.id === "node")!;
    expect(node.eol).toMatchObject({ status: "unknown", error: expect.stringContaining("endoflife.date") });
    expect(r.runtime.find((i) => i.id === "postgres")!.error).toMatch(/connection refused/);
  });

  it("with no snapshot, still answers with the runtime and an explanation", async () => {
    const { impl } = fakeFetch();
    const r = await collectDependencyReport({ snapshot: null, snapshotError: "No snapshot.", fetchImpl: impl, now: NOW, database });
    expect(r.packages).toEqual([]);
    expect(r.advisoryCheck).toBe("skipped");
    expect(r.snapshot.error).toBe("No snapshot.");
    expect(r.runtime.find((i) => i.id === "node")!.version).toBeTruthy();
  });
});

describe("loadSnapshot", () => {
  it("falls back to the checkout's own lockfile when the image carries no snapshot (dev)", async () => {
    const prev = process.env.DEPENDENCY_SNAPSHOT_PATH;
    process.env.DEPENDENCY_SNAPSHOT_PATH = "/nonexistent/dependency-snapshot.json";
    try {
      const { snapshot, error } = await loadSnapshot();
      expect(error).toBeNull();
      expect(snapshot?.source).toBe("repo");
      expect(snapshot?.direct.find((d) => d.name === "next")?.installed).toMatch(/^\d+\.\d+\.\d+/);
    } finally {
      if (prev === undefined) delete process.env.DEPENDENCY_SNAPSHOT_PATH;
      else process.env.DEPENDENCY_SNAPSHOT_PATH = prev;
    }
  });
});
