/**
 * `Document.documentNumber` is unique across every business, but numbers are counted per
 * business, so a second business's first PROP-2026-001 clashes with Gitwork's. Until the schema
 * makes the number unique per workspace, creation steps past numbers another business holds.
 */
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { taken, counters, prismaMock } = vi.hoisted(() => {
const taken = new Set<string>();
const counters = new Map<string, number>();

const prismaMock = {
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prismaMock)),
  documentCounter: {
    upsert: vi.fn(async ({ where }: { where: { workspaceId_documentType_year: { workspaceId: string; documentType: string; year: number } } }) => {
      const k = JSON.stringify(where.workspaceId_documentType_year);
      const next = (counters.get(k) ?? 1) + 1;
      counters.set(k, next);
      return { nextValue: next };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { workspaceId: string; documentType: string; year: number; nextValue: { lte: number } }; data: { nextValue: number } }) => {
      const k = JSON.stringify({ workspaceId: where.workspaceId, documentType: where.documentType, year: where.year });
      if ((counters.get(k) ?? 1) <= where.nextValue.lte) counters.set(k, data.nextValue);
      return { count: 1 };
    }),
  },
  document: {
    findMany: vi.fn(async ({ where }: { where: { workspaceId?: string; documentNumber: { startsWith: string } } }) =>
      [...taken].filter((n) => n.startsWith(where.documentNumber.startsWith)).map((documentNumber) => ({ documentNumber })),
    ),
  },
};
return { taken, counters, prismaMock };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
// documents.ts pulls in the session layer; none of it is used by numbering.
vi.mock("@/server/auth/effective-user", () => ({}));
vi.mock("@/server/documents-scope", () => ({}));
vi.mock("@/server/proposals", () => ({}));

import { createWithDocumentNumber, isDocumentNumberClash } from "@/server/documents";
import { nextPrefixNumber } from "@/server/documents/press-suite/numbering";

const clash = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
    meta: { target: ["documentNumber"] },
  });

/** Stands in for `prisma.document.create`: refuses a number any business already holds. */
async function create(documentNumber: string) {
  if (taken.has(documentNumber)) throw clash();
  taken.add(documentNumber);
  return documentNumber;
}

const year = new Date().getFullYear();

beforeEach(() => {
  taken.clear();
  counters.clear();
  vi.clearAllMocks();
});

describe("createWithDocumentNumber", () => {
  it("gives a second business a number past the ones Gitwork already holds", async () => {
    for (let i = 1; i <= 3; i++) taken.add(`PROP-${year}-00${i}`);
    const n = await createWithDocumentNumber("ws-second", "PROPOSAL", create);
    expect(n).toBe(`PROP-${year}-004`);
    // …and the counter moved on, so its next document doesn't clash again.
    expect(await createWithDocumentNumber("ws-second", "PROPOSAL", create)).toBe(`PROP-${year}-005`);
  });

  it("passes any other error straight through", async () => {
    await expect(
      createWithDocumentNumber("ws", "PROPOSAL", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });

  it("gives up after a bounded number of clashes", async () => {
    const make = vi.fn(async () => {
      throw clash();
    });
    await expect(createWithDocumentNumber("ws", "PROPOSAL", make)).rejects.toThrow();
    expect(make).toHaveBeenCalledTimes(5);
  });
});

describe("isDocumentNumberClash", () => {
  it("is only the documentNumber unique constraint", () => {
    expect(isDocumentNumberClash(clash())).toBe(true);
    const other = new Prisma.PrismaClientKnownRequestError("x", { code: "P2002", clientVersion: "t", meta: { target: ["shareToken"] } });
    expect(isDocumentNumberClash(other)).toBe(false);
    // Prisma 7's shape, copied from a real one (§495).
    const driver = (index: string) =>
      new Prisma.PrismaClientKnownRequestError("x", {
        code: "P2002",
        clientVersion: "t",
        meta: { modelName: "Document", driverAdapterError: { name: "DriverAdapterError", cause: { kind: "UniqueConstraintViolation", constraint: { index } } } },
      });
    expect(isDocumentNumberClash(driver("Document_documentNumber_key"))).toBe(true);
    expect(isDocumentNumberClash(driver("Document_shareToken_key"))).toBe(false);
    expect(isDocumentNumberClash(new Error("x"))).toBe(false);
  });
});

describe("nextPrefixNumber (business-suite series)", () => {
  it("follows the workspace's own sequence first, then steps past every business's numbers on a retry", async () => {
    // Another business holds INV-…-001 to 003; this one has none yet.
    prismaMock.document.findMany.mockImplementation(async ({ where }) =>
      where.workspaceId === "ws-second"
        ? []
        : [1, 2, 3].map((i) => ({ documentNumber: `INV-${year}-00${i}` })),
    );
    expect(await nextPrefixNumber("ws-second", "INV", 0)).toBe(`INV-${year}-001`);
    expect(await nextPrefixNumber("ws-second", "INV", 1)).toBe(`INV-${year}-004`);
    expect(await nextPrefixNumber("ws-second", "INV", 2)).toBe(`INV-${year}-005`);
  });
});
