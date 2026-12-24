import { describe, expect, it } from "vitest";
import { keysToSettle, partFor } from "@/server/pulse-recheck";

const both = { inputUrl: "https://a.test", inputGithubRepo: "o/r" };

describe("which half to look at again", () => {
  it("reads only the half the finding is about", () => {
    expect(partFor(["hsts_header"], both)).toBe("site");
    expect(partFor(["has_e2e_tests"], both)).toBe("code");
    expect(partFor(["hsts_header", "has_e2e_tests"], both)).toBe("both");
  });
  it("uses what the scan has", () => {
    expect(partFor(["has_e2e_tests"], { inputUrl: null, inputGithubRepo: "o/r" })).toBe("code");
    expect(partFor(["hsts_header"], { inputUrl: "https://a.test", inputGithubRepo: null })).toBe("site");
  });
  it("settles every other open problem the same look can answer, and none it cannot", () => {
    const checks = [{ checkKey: "x_content_type_options", status: "WARN" }, { checkKey: "has_e2e_tests", status: "FAIL" }, { checkKey: "https_enabled", status: "PASS" }];
    expect(keysToSettle(["hsts_header"], "site", checks)).toEqual(["hsts_header", "x_content_type_options"]);
  });
});
