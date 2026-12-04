import { describe, expect, it } from "vitest";
import { changelogVersionsWithoutRelease, releaseIsVersion, versionKey, type ReleaseLike } from "../releases";

// Wedge's shape (§162, §214): releases numbered by the changelog, so the shown version is the
// changelog version; the planning site's own number ("v2.0.0") is reused across months.
const wedge = { releasesUseChangelog: true };
const r = (version: string, changelogVersion: string | null, client = wedge): ReleaseLike => ({ version, name: null, changelogVersion, client });

describe("versionKey", () => {
  it("ignores case, spaces and a leading v before a digit", () => {
    expect(versionKey("v2.0.4")).toBe("2.0.4");
    expect(versionKey(" V2.0.4 ")).toBe("2.0.4");
    expect(versionKey("2.0.4")).toBe("2.0.4");
    expect(versionKey("vNext")).toBe("vnext");
  });
});

describe("releaseIsVersion", () => {
  it("matches the version a release is shown as, with or without the v", () => {
    expect(releaseIsVersion(r("v2.0.0", "2.0.4"), "2.0.4")).toBe(true);
    expect(releaseIsVersion(r("v2.0.0", "2.0.4"), "v2.0.4")).toBe(true);
  });

  it("⚠️ a release's own planning number isn't a match when it's shown as a changelog version", () => {
    // Wedge's "v2.0.1" sprint ships as 2.0.3; a 2.0.1 changelog entry is a different release.
    expect(releaseIsVersion(r("v2.0.1", "2.0.3"), "2.0.1")).toBe(false);
  });

  it("matches the changelog version someone gave it, even when the client numbers by its own", () => {
    expect(releaseIsVersion(r("Sprint 9", "2.1.0", { releasesUseChangelog: false }), "2.1.0")).toBe(true);
    expect(releaseIsVersion(r("v3.0", null, { releasesUseChangelog: false }), "3.0")).toBe(true);
  });

  it("an empty version matches nothing", () => {
    expect(releaseIsVersion(r("v2.0.0", "2.0.4"), "  ")).toBe(false);
  });
});

describe("changelogVersionsWithoutRelease", () => {
  const releases = [r("v2.0.0", "2.0.0"), r("v2.0.1", "2.0.3"), r("v2.0.2", "2.0.4"), r("v2.0.2", "2.0.4")];

  it("finds the version Dan added to the Changelog that the Plan never showed", () => {
    expect(changelogVersionsWithoutRelease(["2.0.4", "2.0.5", "2.0.5"], releases, { onlyNewer: true })).toEqual(["2.0.5"]);
  });

  it("onlyNewer: an old changelog doesn't become a wall of old releases", () => {
    expect(changelogVersionsWithoutRelease(["1.0.1", "1.0.9", "2.0.2", "2.1.0"], releases, { onlyNewer: true })).toEqual(["2.1.0"]);
  });

  it("without onlyNewer (a new or renumbered entry): any missing version, once, oldest first", () => {
    expect(changelogVersionsWithoutRelease(["2.1.0", "v1.0.9", "1.0.9"], releases, { onlyNewer: false })).toEqual(["1.0.9", "2.1.0"]);
  });

  it("skips a version with no number in it", () => {
    expect(changelogVersionsWithoutRelease(["Beta", "hotfix"], releases, { onlyNewer: false })).toEqual([]);
  });
});
