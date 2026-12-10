import { describe, expect, it } from "vitest";
import { advisoriesByDirect, advisoryQuery, mapAdvisories, normaliseSeverity } from "@/server/system/advisories";
import type { SnapshotDirect, SnapshotInstalled } from "@/server/system/snapshot";

const direct: SnapshotDirect[] = [
  { name: "@casualoffice/sheets", range: "^0.20.0", installed: "0.20.0", dev: false, local: false },
  { name: "prisma", range: "^6.19.3", installed: "6.19.3", dev: true, local: false },
  { name: "next", range: "^15.5.29", installed: "15.5.29", dev: false, local: false },
];
const installed: SnapshotInstalled[] = [
  { name: "@casualoffice/sheets", version: "0.20.0", dev: false, via: ["@casualoffice/sheets"] },
  { name: "echarts", version: "6.0.0", dev: false, via: ["@casualoffice/sheets"] },
  { name: "effect", version: "3.21.0", dev: true, via: ["prisma"] },
  { name: "next", version: "15.5.29", dev: false, via: ["next"] },
  { name: "glob", version: "7.2.3", dev: false, via: ["@casualoffice/sheets"] },
  { name: "glob", version: "10.4.5", dev: true, via: ["vitest"] },
];

describe("advisoryQuery", () => {
  it("sends each name with every installed version, and nothing else", () => {
    expect(advisoryQuery(installed)).toEqual({
      "@casualoffice/sheets": ["0.20.0"],
      echarts: ["6.0.0"],
      effect: ["3.21.0"],
      next: ["15.5.29"],
      glob: ["7.2.3", "10.4.5"],
    });
  });
});

describe("mapAdvisories", () => {
  const response = {
    echarts: [{ id: 1122144, url: "https://github.com/advisories/GHSA-fgmj-fm8m-jvvx", title: "ECharts XSS", severity: "moderate", vulnerable_versions: "<6.1.0" }],
    effect: [{ id: 7, title: "effect ReDoS", severity: "high", vulnerable_versions: "<=3.22.0" }],
    // Only the old glob is in range.
    glob: [{ id: 8, title: "glob", severity: "moderate", vulnerable_versions: "<=9.0.0" }],
    // Out of range for what's installed: dropped.
    next: [{ id: 9, title: "old next bug", severity: "critical", vulnerable_versions: "<15.0.0" }],
  };
  const rows = mapAdvisories(response, installed, direct);

  it("keeps only advisories whose range covers an installed version", () => {
    expect(rows.map((r) => r.name)).not.toContain("next");
    expect(rows.find((r) => r.name === "glob")!.versions).toEqual(["7.2.3"]);
  });

  it("says whether it reaches production, and what pulls it in", () => {
    const echarts = rows.find((r) => r.name === "echarts")!;
    expect(echarts).toMatchObject({ severity: "moderate", dev: false, direct: false, via: ["@casualoffice/sheets"], fixedIn: "6.1.0" });
    expect(rows.find((r) => r.name === "effect")).toMatchObject({ severity: "high", dev: true, via: ["prisma"] });
    // The dev-only glob copy is out of range, so the production one decides.
    expect(rows.find((r) => r.name === "glob")).toMatchObject({ dev: false });
  });

  it("orders worst first, production ahead of dev", () => {
    expect(rows.map((r) => `${r.severity}:${r.name}`)).toEqual(["high:effect", "moderate:echarts", "moderate:glob"]);
  });

  it("keeps an advisory whose range it can't read (the cautious answer)", () => {
    const odd = mapAdvisories({ echarts: [{ id: 1, title: "odd", severity: "low", vulnerable_versions: "~>weird" }] }, installed, direct);
    expect(odd).toHaveLength(1);
  });

  it("tolerates an empty or malformed answer", () => {
    expect(mapAdvisories({}, installed, direct)).toEqual([]);
    expect(mapAdvisories({ echarts: null as never }, installed, direct)).toEqual([]);
  });

  it("counts advisories against the direct dependency responsible", () => {
    const by = advisoriesByDirect(rows);
    expect(by.get("@casualoffice/sheets")).toEqual({ count: 2, worst: "moderate" });
    expect(by.get("prisma")).toEqual({ count: 1, worst: "high" });
    expect(by.has("next")).toBe(false);
  });
});

describe("normaliseSeverity", () => {
  it("maps npm's words onto four", () => {
    expect(normaliseSeverity("critical")).toBe("critical");
    expect(normaliseSeverity("HIGH")).toBe("high");
    expect(normaliseSeverity("medium")).toBe("moderate");
    expect(normaliseSeverity("info")).toBe("low");
    expect(normaliseSeverity(undefined)).toBe("low");
  });
});
