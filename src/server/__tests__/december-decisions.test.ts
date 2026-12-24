import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Six rules Dan settled on 24 Dec 2026 (§478). */
const h = vi.hoisted(() => ({
  request: { id: "r1", status: "SENT", docusealSubmissionId: "41" as string | null },
  signedMeanwhile: false,
  events: [] as string[],
}));
vi.mock("@/server/send-completion-email", () => ({ sendCompletionEmailsToAllSigners: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const tx = {
    signatureRequest: {
      findUnique: vi.fn(async () => ({ ...h.request })),
      findUniqueOrThrow: vi.fn(async () => ({ ...h.request })),
      updateMany: vi.fn(async () => {
        if (h.signedMeanwhile) return { count: 0 };
        h.request.status = "REVOKED";
        return { count: 1 };
      }),
    },
    signatureEvent: { create: vi.fn(async ({ data }: { data: { kind: string } }) => void h.events.push(data.kind)) },
  };
  return { prisma: { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } };
});

import { revokeSignatureRequest } from "@/server/signatures";
import { archiveDocuSealSubmission } from "@/server/docuseal";
import { cancelQuestion } from "@/components/backstage/leave-tab";

const read = (p: string) => readFileSync(p, "utf8");
const fetchMock = vi.fn();

beforeEach(() => {
  h.request = { id: "r1", status: "SENT", docusealSubmissionId: "41" };
  h.signedMeanwhile = false;
  h.events = [];
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DOCUSEAL_API_KEY", "test-key");
  vi.stubEnv("DOCUSEAL_URL", "https://sign.example.test");
});

describe("withdrawing a signature request", () => {
  it("closes it here and in DocuSeal", async () => {
    expect((await revokeSignatureRequest("r1")).status).toBe("REVOKED");
    expect(h.events).toEqual(["REQUEST_REVOKED"]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://sign.example.test/submissions/41");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "DELETE" });
  });

  it("still closes it here when DocuSeal can't be reached", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error("offline"));
    expect((await revokeSignatureRequest("r1")).status).toBe("REVOKED");
  });

  it("⚠️ refuses once everyone has signed, even if the last signature lands at that moment", async () => {
    h.signedMeanwhile = true;
    await expect(revokeSignatureRequest("r1")).rejects.toMatchObject({ status: 409 });
    h.request.status = "COMPLETED";
    await expect(revokeSignatureRequest("r1")).rejects.toMatchObject({ status: 409 });
    expect(h.events).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never calls DocuSeal about a local mock submission", async () => {
    expect(await archiveDocuSealSubmission("mock_ds_1")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("cancelling leave", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  it("is allowed once it has started, and says the days taken come back", () => {
    expect(cancelQuestion({ startDate: "2027-01-04", countsToAllowance: true }, now)).toBe("Cancel this approved leave?");
    expect(cancelQuestion({ startDate: "2026-12-22", countsToAllowance: true }, now)).toMatch(/already started.*gives back every day/);
    expect(cancelQuestion({ startDate: "2026-12-22", countsToAllowance: false }, now)).not.toMatch(/gives back/);
  });
});

describe("a document on a client's wiki", () => {
  it("⚠️ needs 'Share documents publicly' on every way in", () => {
    const route = read("src/app/api/clients/[slug]/wiki/documents/from-doc/route.ts");
    const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function DELETE"));
    expect(post.indexOf("canShareDocs")).toBeGreaterThan(-1);
    expect(post.indexOf("canShareDocs")).toBeLessThan(post.indexOf("addDocumentToWiki("));
    expect(post).toContain("requireDocumentInWorkspace(documentId, viewer)");
    for (const file of ["src/server/mcp/docs-tools.ts", "src/server/mcp/resource-update-tools.ts"]) {
      const source = read(file);
      const before = source.slice(0, source.lastIndexOf("addDocumentToWiki("));
      expect(before.slice(before.lastIndexOf("handler: async"))).toContain("assertCan(user, canShareDocs");
    }
  });
});

describe("Press on the client page", () => {
  it("is listed, and never creates a client or counts as a sign-off", () => {
    const source = read("src/server/clients.ts");
    const detail = source.slice(source.indexOf("export async function getDerivedClientDetail"));
    expect(detail).toContain('{ documentType: "PRESS", archivedAt: null }');
    expect(detail).toContain('proposals.filter((p) => p.documentType !== "PRESS"),\n    hiddenSlugs');
    expect(detail).toContain('matchingProposals.filter((p) => p.documentType !== "PRESS").map(');
    // What isn't shared with you is still left out (§279).
    expect(detail).toMatch(/proposals: matchingProposals\s+\.filter\(\(proposal\) => viewer === undefined \|\| rowVisibleTo\(viewer, proposal\)\)/);
  });
});

describe("a one-client push to Slack", () => {
  it("⚠️ never adds a day to that client: only the daily update does", () => {
    expect(read("src/server/slack-updates.ts")).not.toContain("involvedClientIds");
    expect(read("src/server/tasks-standup.ts")).toContain("involvedClientIds");
  });
});
