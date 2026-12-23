import { describe, expect, it } from "vitest";
import { allowCspReport, parseCspReports } from "@/lib/csp-report";

describe("parseCspReports (§438)", () => {
  it("reads the legacy shape, keeping only the origin and a path", () => {
    expect(
      parseCspReports({
        "csp-report": {
          "document-uri": "https://foundry.gitwork.co.uk/app/portal?x=secret",
          "effective-directive": "script-src-elem",
          "blocked-uri": "https://cdn.example.com/lib.js?token=abc",
        },
      }),
    ).toEqual([{ directive: "script-src-elem", blocked: "https://cdn.example.com", page: "/app/portal" }]);
  });

  it("reads the Reporting API shape and ignores other report types", () => {
    expect(
      parseCspReports([
        { type: "deprecation", body: {} },
        { type: "csp-violation", body: { documentURL: "https://f.test/docs/abcdefghijklmnopqrstuvwxyz", effectiveDirective: "script-src", blockedURL: "eval" } },
      ]),
    ).toEqual([{ directive: "script-src", blocked: "eval", page: "/docs/:id" }]);
  });

  it("keeps only the scheme of a data: or blob: source, and nothing from junk", () => {
    expect(parseCspReports({ "csp-report": { "blocked-uri": "data:image/png;base64,AAAA", "document-uri": "https://f.test/" } })[0].blocked).toBe("data");
    expect(parseCspReports("nope")).toEqual([]);
    expect(parseCspReports({ other: 1 })).toEqual([]);
  });

  it("reads at most 20 violations from one post", () => {
    const many = Array.from({ length: 50 }, () => ({ type: "csp-violation", body: { blockedURL: "inline" } }));
    expect(parseCspReports(many)).toHaveLength(20);
  });
});

describe("allowCspReport", () => {
  it("lets 30 a minute through per address, then refuses until the minute passes", () => {
    const t = 1_000_000;
    for (let i = 0; i < 30; i++) expect(allowCspReport("ip-a", t)).toBe(true);
    expect(allowCspReport("ip-a", t)).toBe(false);
    expect(allowCspReport("ip-b", t)).toBe(true);
    expect(allowCspReport("ip-a", t + 60_000)).toBe(true);
  });
});
