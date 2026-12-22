// @vitest-environment node
/**
 * Converting a lead links its proposal, but never one already linked to another client that
 * happens to share the lead's name (§430).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Doc = { id: string; title: string; clientId: string | null; clientName: string; status: string };
const s = vi.hoisted(() => ({ docs: [] as Doc[], relinked: [] as unknown[] }));

function matches(d: Doc, cond: Record<string, unknown>): boolean {
  if ("clientId" in cond && d.clientId !== cond.clientId) return false;
  const name = cond.clientName as { equals: string } | undefined;
  if (name && d.clientName.toLowerCase() !== name.equals.toLowerCase()) return false;
  return true;
}

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspaceClient: {
      findUnique: vi.fn(async () => ({
        id: "lead",
        workspaceId: "ws",
        name: "Acme",
        slug: "acme",
        status: "LEAD",
        website: null,
        primaryContactName: null,
        primaryContactEmail: null,
        crmEmailDomains: [],
      })),
      update: vi.fn(() => "update-client"),
    },
    clientTouchpoint: { findMany: vi.fn(async () => []), create: vi.fn(() => "touch") },
    leadAction: { count: vi.fn(async () => 0) },
    document: {
      findMany: vi.fn(async ({ where }: { where: { OR: Record<string, unknown>[] } }) =>
        s.docs
          .filter((d) => where.OR.some((c) => matches(d, c)))
          .map((d) => ({ ...d, acceptedAt: null, updatedAt: new Date(), signatureRequests: [] })),
      ),
      update: vi.fn((args: unknown) => (s.relinked.push(args), "doc")),
      updateMany: vi.fn((args: unknown) => (s.relinked.push(args), "doc")),
    },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
}));
vi.mock("@/server/google-auth", () => ({ GOOGLE_CONNECTION_SELECT: {}, googleConnectionUsable: vi.fn() }));
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: vi.fn(async () => false) }));
vi.mock("@/server/crm/sync", () => ({ effectiveLeadDomains: () => [] }));

import { convertLeadToClient } from "../service";

beforeEach(() => {
  s.relinked = [];
});

describe("convertLeadToClient proposal link", () => {
  it("does not take a same-name proposal that belongs to another client", async () => {
    s.docs = [{ id: "d-other", title: "Acme site", clientId: "other-client", clientName: "Acme", status: "ACCEPTED" }];
    const res = await convertLeadToClient("ws", "acme", { fields: [] }, null);
    expect(res?.proposalId).toBeNull();
    expect(s.relinked).toHaveLength(0);
  });

  it("links an unlinked proposal that names the lead", async () => {
    s.docs = [{ id: "d-free", title: "Acme site", clientId: null, clientName: "acme", status: "ACCEPTED" }];
    const res = await convertLeadToClient("ws", "acme", { fields: [] }, null);
    expect(res?.proposalId).toBe("d-free");
    expect(s.relinked).toEqual([{ where: { id: "d-free", clientId: null }, data: { clientId: "lead" } }]);
  });
});
