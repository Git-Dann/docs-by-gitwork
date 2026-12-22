/** A frozen version must not show costs to someone the live document hides them from. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getEffectiveUserOrNull = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/effective-user", () => ({
  getEffectiveUserOrNull,
  canViewCosts: (u: { permissions: string[] }) => u.permissions.includes("docs.viewCosts"),
}));
vi.mock("@/server/documents-scope", () => ({
  requireRowOfDocument: vi.fn(async () => undefined),
}));
// Workspace, visibility and doc type (§430) are proved in documents/[id]/__tests__/read-gates.
vi.mock("@/server/documents-load", () => ({
  requireViewableDocument: vi.fn(async () => ({ id: "d", documentType: "PROPOSAL" })),
}));
vi.mock("@/server/proposals", () => ({
  blankCostingData: (d: Record<string, unknown>) => ({ ...d, paymentSchedule: [], teamAllocations: [] }),
}));
vi.mock("@/server/document-versions", () => ({
  getDocumentVersion: vi.fn(async () => ({
    id: "v1",
    costSnapshot: [{ itemName: "Build", unitCost: 9000 }],
    sectionsSnapshot: [
      { key: "costing", data: { paymentSchedule: [{ amount: 9000 }], teamAllocations: [{ rate: 600 }], intro: "kept" } },
      { key: "cover", data: { title: "Acme" } },
    ],
  })),
}));

import { GET } from "@/app/api/documents/[id]/versions/[versionId]/route";

async function get() {
  const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: "d", versionId: "v1" }) });
  return ((await res.json()) as { data?: { version: Record<string, unknown> }; version?: Record<string, unknown> });
}

beforeEach(() => vi.clearAllMocks());

describe("GET a document version", () => {
  it("blanks the costs for someone without docs.viewCosts", async () => {
    getEffectiveUserOrNull.mockResolvedValue({ permissions: [] });
    const body = await get();
    const version = (body.data?.version ?? body.version)!;
    expect(version.costSnapshot).toEqual([]);
    const [costing, cover] = version.sectionsSnapshot as Array<{ data: Record<string, unknown> }>;
    expect(costing!.data).toMatchObject({ paymentSchedule: [], teamAllocations: [], intro: "kept" });
    expect(cover!.data).toEqual({ title: "Acme" });
  });

  it("keeps them for someone who may see costs", async () => {
    getEffectiveUserOrNull.mockResolvedValue({ permissions: ["docs.viewCosts"] });
    const body = await get();
    const version = (body.data?.version ?? body.version)!;
    expect(version.costSnapshot).toEqual([{ itemName: "Build", unitCost: 9000 }]);
  });
});
