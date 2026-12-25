// Where a score would be, a scan Pulse could not open says so. Never 0, and never a red ring.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PulseScanRecord } from "@/types/pulse";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
import { ScoreText } from "@/components/pulse/pulse-shared";
import { CompetitorsTab } from "@/components/pulse/scan/competitors-tab";
import { PulseReportView } from "@/components/pulse/pulse-report-view";

const words = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const scan = (o: Partial<PulseScanRecord>) => ({
  id: "s", projectName: "Harbour", inputType: "URL", inputUrl: "https://harbour.test", inputGithubRepo: null, platform: null, status: "COMPLETED", completedAt: "2026-12-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z",
  healthScore: null, unread: null, checks: [], techStack: [], llmAnalysis: null, scoreBreakdown: null, competitorData: null, complianceScorecard: null, ...o,
}) as unknown as PulseScanRecord;

describe("a scan that couldn't be opened", () => {
  it("in a list", () => {
    expect(words(<ScoreText score={null} unread="site" />)).toBe("Couldn't open it");
    expect(words(<ScoreText score={null} unread="repo" />)).toBe("Couldn't read the code");
    expect(words(<ScoreText score={0} />)).toBe("0");
    expect(words(<ScoreText score={null} />)).toBe("—");
  });

  it("on the report, which keeps the number for a product that really scored 0", () => {
    const out = words(<PulseReportView scan={scan({ unread: "site" })} />);
    expect(out).toContain("couldn't open this site, so there is no score");
    expect(out).not.toMatch(/\b0 ?\/ ?100|At risk/i);
    expect(words(<PulseReportView scan={scan({ healthScore: 0 })} />)).not.toContain("couldn't open");
  });

  it("among the competitors, never placed or scored", () => {
    const rival = (url: string, healthScore: number | null, checksFail: number) => ({ url, healthScore, checksPass: 0, checksWarn: 0, checksFail, techStack: [] });
    const out = words(<CompetitorsTab mainScore={60} data={{ scans: [rival("https://shut.test", 0, 1), rival("https://poor.test", 0, 90)], comparison: null }} />);
    expect(out.match(/Couldn't open it/g)).toHaveLength(1);
    expect(out.indexOf("shut.test")).toBeGreaterThan(out.indexOf("poor.test"));
  });
});
