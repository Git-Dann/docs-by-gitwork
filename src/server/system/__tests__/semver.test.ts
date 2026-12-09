import { describe, expect, it } from "vitest";
import { classifyBump, compareSemver, fixedIn, parseSemver, pickTarget, satisfies } from "@/server/system/semver";

describe("parseSemver / compareSemver", () => {
  it("reads releases, prereleases and build metadata", () => {
    expect(parseSemver("15.5.29")).toMatchObject({ major: 15, minor: 5, patch: 29, prerelease: [] });
    expect(parseSemver("5.0.0-beta.32")).toMatchObject({ major: 5, prerelease: ["beta", 32] });
    expect(parseSemver("v1.2.3+build.7")).toMatchObject({ major: 1, minor: 2, patch: 3 });
    expect(parseSemver("latest")).toBeNull();
    expect(parseSemver("1.2")).toBeNull();
  });

  it("orders prereleases below their release, numerically", () => {
    expect(compareSemver("5.0.0-beta.32", "5.0.0")).toBe(-1);
    expect(compareSemver("5.0.0-beta.9", "5.0.0-beta.32")).toBe(-1);
    expect(compareSemver("5.0.0-beta.32", "5.0.0-beta.32")).toBe(0);
    expect(compareSemver("1.0.0-1", "1.0.0-alpha")).toBe(-1);
    expect(compareSemver("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
    expect(compareSemver("16.0.0", "15.99.99")).toBe(1);
  });
});

describe("classifyBump", () => {
  it.each([
    ["15.5.29", "16.5.1", "major"],
    ["4.2.1", "4.3.5", "minor"],
    ["0.35.5", "0.35.6", "patch"],
    ["0.17.0", "0.19.1", "major"], // 0.x: the minor is the breaking part
    ["0.25.2", "1.6.3", "major"],
    ["0.0.3", "0.0.4", "major"], // 0.0.x: so is the patch
    ["5.0.0-beta.31", "5.0.0-beta.32", "prerelease"],
    ["5.0.0-beta.32", "5.0.0", "prerelease"],
    ["5.0.0-beta.32", "5.0.0-beta.32", "current"],
    ["4.6.7", "4.6.7", "current"],
    ["5.0.0-beta.32", "4.24.15", "ahead"],
    ["1.0.0", "not-a-version", "unknown"],
  ] as const)("%s → %s is %s", (installed, target, expected) => {
    expect(classifyBump(installed, target)).toBe(expected);
  });

  it("is unknown when either side is missing", () => {
    expect(classifyBump(null, "1.0.0")).toBe("unknown");
    expect(classifyBump("1.0.0", undefined)).toBe("unknown");
  });
});

describe("pickTarget", () => {
  const nextAuthTags = { latest: "4.24.15", beta: "5.0.0-beta.32", next: "4.0.0-next.26", "next-auth-3": "3.29.10" };

  it("compares a beta with its own tag, not npm's older latest", () => {
    expect(pickTarget("5.0.0-beta.32", nextAuthTags)).toEqual({ version: "5.0.0-beta.32", tag: "beta" });
    expect(classifyBump("5.0.0-beta.32", pickTarget("5.0.0-beta.32", nextAuthTags)!.version)).toBe("current");
  });

  it("an older beta is a prerelease bump behind the newest beta", () => {
    expect(pickTarget("5.0.0-beta.30", nextAuthTags)).toEqual({ version: "5.0.0-beta.32", tag: "beta" });
  });

  it("once the stable release is out, a beta is behind it", () => {
    expect(pickTarget("5.0.0-beta.32", { latest: "5.0.0", beta: "5.0.0-beta.32" })).toEqual({ version: "5.0.0", tag: "latest" });
  });

  it("a stable install compares with latest", () => {
    expect(pickTarget("15.5.29", { latest: "16.5.1", canary: "16.6.0-canary.3" })).toEqual({ version: "16.5.1", tag: "latest" });
  });

  it("no tags means nothing to compare with", () => {
    expect(pickTarget("1.0.0", {})).toBeNull();
    expect(pickTarget("1.0.0", null)).toBeNull();
  });
});

describe("satisfies / fixedIn (advisory ranges)", () => {
  it("reads the ranges advisories use", () => {
    expect(satisfies("6.0.0", "<6.1.0")).toBe(true);
    expect(satisfies("6.1.0", "<6.1.0")).toBe(false);
    expect(satisfies("0.17.0", ">=0.11.0 <0.18.2")).toBe(true);
    expect(satisfies("0.10.9", ">=0.11.0 <0.18.2")).toBe(false);
    expect(satisfies("3.21.0", ">= 3.0.0 < 3.22.1")).toBe(true);
    expect(satisfies("7.2.3", "<=14.0.5")).toBe(true);
    expect(satisfies("2.5.0", "<1.0.0 || >=2.0.0 <2.6.0")).toBe(true);
    expect(satisfies("1.5.0", "<1.0.0 || >=2.0.0 <2.6.0")).toBe(false);
    expect(satisfies("1.4.0", "1.0.0 - 1.4.0")).toBe(true);
    expect(satisfies("2.3.4", "2.x")).toBe(true);
    expect(satisfies("3.0.0", "2.x")).toBe(false);
    expect(satisfies("9.9.9", "*")).toBe(true);
  });

  it("treats a prerelease plainly against a range", () => {
    expect(satisfies("5.0.0-beta.3", "<5.0.0")).toBe(true);
  });

  it("says when it can't read a range", () => {
    expect(satisfies("1.0.0", "~>banana")).toBeNull();
    expect(satisfies("nope", "<1.0.0")).toBeNull();
  });

  it("names the fix version when the matching range has an upper bound", () => {
    expect(fixedIn("6.0.0", "<6.1.0")).toBe("6.1.0");
    expect(fixedIn("0.17.0", ">=0.11.0 <0.18.2")).toBe("0.18.2");
    expect(fixedIn("7.2.3", "<=14.0.5")).toBeNull();
    expect(fixedIn("2.5.0", "<1.0.0 || >=2.0.0 <2.6.0")).toBe("2.6.0");
  });
});
