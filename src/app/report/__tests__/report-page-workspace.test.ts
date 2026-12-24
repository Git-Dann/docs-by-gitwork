/**
 * A shared Pulse report wears the logo of the business whose scan it is (CLAUDE.md §271).
 *
 * The page used to read `prisma.workspace.findFirst()` with no `where`, so every business's
 * report showed whichever workspace the database returned first.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  pulseScan: { findUnique: vi.fn() },
  workspace: { findUnique: vi.fn(), findFirst: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/pulse", () => ({
  pulseInclude: {},
  serializePulseScan: (row: unknown) => row,
}));
vi.mock("@/server/pulse-findings", () => ({ getReportDecisions: async () => ({}) }));
vi.mock("@/components/pulse/pulse-report-view", () => ({ PulseReportView: () => null }));

import PublicReportPage, { generateMetadata } from "@/app/report/[token]/page";

const TOKEN = "t".repeat(24);
const SCAN = { id: "scan1", projectName: "Shop", healthScore: 80, workspaceId: "ws-acme" };

type Element = { props: { children?: unknown; brandLogoUrl?: string; brand?: unknown; css?: string | null } };

function reportViewProps(tree: unknown): Element["props"] {
  const children = (tree as Element).props.children as Element[];
  return children[1].props;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.pulseScan.findUnique.mockImplementation(({ select }: { select?: unknown }) =>
    Promise.resolve(select ? { workspaceId: SCAN.workspaceId } : SCAN),
  );
});

describe("the shared report page", () => {
  it("brands the report with the scan's own workspace, not the first one", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue({
      slug: "acme",
      name: "Acme",
      branding: { brandLogoUrl: "https://cdn.acme.test/logo.png", companyName: "Acme Studio", accentHex: "#FF5500" },
    });
    const tree = await PublicReportPage({ params: Promise.resolve({ token: TOKEN }) });
    expect(prismaMock.workspace.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.workspace.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ws-acme" } }));
    const props = reportViewProps(tree);
    expect(props.brandLogoUrl).toBe("https://cdn.acme.test/logo.png");
    expect(props.brand).toMatchObject({ companyName: "Acme Studio" });
    const meta = await generateMetadata({ params: Promise.resolve({ token: TOKEN }) });
    expect(meta.title).toBe("Shop — Acme Studio Pulse Report");
  });

  it("Gitwork-unchanged: Gitwork's report reads exactly as before", async () => {
    prismaMock.workspace.findUnique.mockResolvedValue({
      slug: "gitwork",
      name: "Gitwork",
      branding: { brandLogoUrl: "/gitwork-mark.png" },
    });
    const tree = await PublicReportPage({ params: Promise.resolve({ token: TOKEN }) });
    const props = reportViewProps(tree);
    expect(props.brandLogoUrl).toBe("/gitwork-mark.png");
    expect(props.brand).toBeUndefined();
    expect((tree as Element).props.children && ((tree as Element).props.children as Element[])[0].props.css).toBeNull();
    const meta = await generateMetadata({ params: Promise.resolve({ token: TOKEN }) });
    expect(meta).toEqual({
      title: "Shop — Gitwork Pulse Report",
      description: "Technical audit for Shop. Health score: 80/100. Powered by Gitwork Pulse.",
      robots: { index: false, follow: false },
    });
  });
});
