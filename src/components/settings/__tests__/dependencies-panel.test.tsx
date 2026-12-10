// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DependenciesPanel } from "@/components/settings/dependencies-panel";
import type { DependencyReport, PackageRow } from "@/server/system/types";

/** Settings → Dependencies (§248): renders a report, and Refresh asks for a fresh one. */

const pkg = (p: Partial<PackageRow> & { name: string }): PackageRow => ({
  range: "^1.0.0",
  installed: "1.0.0",
  latest: "1.0.0",
  latestTag: null,
  npmLatest: null,
  bump: "current",
  group: "current",
  dev: false,
  npmUrl: `https://www.npmjs.com/package/${p.name}?activeTab=versions`,
  releasesUrl: null,
  heldBack: null,
  advisoryCount: 0,
  worstSeverity: null,
  error: null,
  ...p,
});

const report: DependencyReport = {
  checkedAt: new Date().toISOString(),
  snapshot: { source: "image", generatedAt: "2026-12-09T09:00:00.000Z", error: null },
  build: { commit: "68c0855fabcdef", builtAt: null },
  summary: {
    total: 4,
    security: 1,
    major: 1,
    minorPatch: 0,
    current: 2,
    unknown: 0,
    advisories: { critical: 0, high: 0, moderate: 1, low: 0, total: 1, production: 1 },
  },
  packages: [
    pkg({ name: "@casualoffice/sheets", group: "security", advisoryCount: 1, worstSeverity: "moderate", releasesUrl: "https://github.com/CasualOffice/sheets/releases" }),
    pkg({ name: "three", installed: "0.134.0", latest: "0.187.0", bump: "major", group: "major", heldBack: "Pinned: vanta's animated backgrounds need this older three." }),
    pkg({ name: "next-auth", installed: "5.0.0-beta.32", latest: "5.0.0-beta.32", latestTag: "beta", npmLatest: "4.24.15" }),
    pkg({ name: "vitest", dev: true }),
  ],
  advisories: [
    {
      id: 1,
      title: "Apache ECharts has a cross-site scripting (XSS) vulnerability",
      url: "https://github.com/advisories/GHSA-fgmj-fm8m-jvvx",
      severity: "moderate",
      name: "echarts",
      versions: ["6.0.0"],
      range: "<6.1.0",
      fixedIn: "6.1.0",
      dev: false,
      direct: false,
      via: ["@casualoffice/sheets"],
    },
  ],
  advisoryCheck: "ok",
  runtime: [
    {
      id: "next",
      label: "Next.js",
      version: "15.5.29",
      source: "The image's lockfile",
      detail: null,
      error: null,
      eol: {
        product: "nextjs",
        cycle: "15",
        endsOn: "2027-01-31",
        activeSupportEndsOn: null,
        status: "soon",
        daysLeft: 53,
        latestInCycle: "15.5.29",
        newestCycle: "16",
        url: "https://endoflife.date/nextjs",
        error: null,
      },
    },
  ],
};

let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(report) }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

async function render() {
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <DependenciesPanel />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Settings → Dependencies", () => {
  it("shows the four numbered sections, security first", async () => {
    await render();
    const headers = [...host.querySelectorAll(".widget-header__label")].map((h) => h.textContent);
    expect(headers).toEqual(["01 // Summary", "02 // Runtime & infrastructure", "03 // Security", "04 // Packages"]);
    const firstRow = host.querySelector("table:last-of-type tbody tr");
    expect(host.textContent).toContain("Advisories in production");
    expect(firstRow?.textContent).toContain("@casualoffice/sheets");
  });

  it("says why a package is held back, and which tag a beta is compared with", async () => {
    await render();
    expect(host.textContent).toContain("Held back on purpose:");
    expect(host.textContent).toContain("vanta");
    expect(host.textContent).toContain("beta tag");
  });

  it("warns as a support window closes, and names what pulls an advisory in", async () => {
    await render();
    expect(host.textContent).toContain("53 days");
    expect(host.textContent).toContain("Security support ends 31 Jan 2027.");
    expect(host.textContent).toContain("@casualoffice/sheets");
    expect(host.textContent).toContain("fixed in 6.1.0");
  });

  it("Refresh asks the server for a fresh report", async () => {
    await render();
    const refresh = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Refresh"))!;
    await act(async () => {
      refresh.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/settings/dependencies", expect.objectContaining({ method: "POST" }));
  });
});
