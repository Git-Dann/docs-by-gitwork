// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  pulseScanImage: { deleteMany: vi.fn(), createMany: vi.fn(), findFirst: vi.fn() },
  pulseScan: { findMany: vi.fn(), findUnique: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const access = vi.hoisted(() => ({ requireScanAccess: vi.fn() }));
vi.mock("@/server/pulse", () => access);

import { GET as scanImage } from "@/app/api/pulse/scans/[scanId]/images/[key]/route";
import { GET as reportImage } from "@/app/api/report/[token]/images/[key]/route";
import { KEEP_SCANS, saveScanImages, scansToPrune, type ImageHolder } from "../store";

const NOW = new Date("2026-12-23T12:00:00Z");
const holder = (id: string, daysAgo: number, over: Partial<ImageHolder> = {}): ImageHolder => ({ id, inputUrl: "https://example.com", inputGithubRepo: null, projectName: "x", inputType: "URL", isShared: false, createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000), ...over });

beforeEach(() => { vi.clearAllMocks(); db.pulseScan.findMany.mockResolvedValue([]); access.requireScanAccess.mockResolvedValue(undefined); });

describe("which scans keep their pictures", () => {
  it("keeps the newest few of each target", () => {
    const many = Array.from({ length: KEEP_SCANS + 2 }, (_, i) => holder(`a${i}`, i));
    expect(scansToPrune([...many, holder("other", 30, { inputUrl: "https://other.com" })], NOW)).toEqual([`a${KEEP_SCANS}`, `a${KEEP_SCANS + 1}`]);
  });
  it("counts www, a trailing slash and capitals as one target", () => {
    const many = Array.from({ length: KEEP_SCANS + 1 }, (_, i) => holder(`a${i}`, i, { inputUrl: i % 2 ? "https://WWW.example.com/" : "https://example.com" }));
    expect(scansToPrune(many, NOW)).toEqual([`a${KEEP_SCANS}`]);
  });
  it("keeps a shared report's pictures past the newest few, but not for ever", () => {
    const many = Array.from({ length: KEEP_SCANS + 1 }, (_, i) => holder(`a${i}`, i, { isShared: true }));
    expect(scansToPrune(many, NOW)).toEqual([]);
    expect(scansToPrune([holder("old", 200, { isShared: true })], NOW)).toEqual(["old"]);
  });
});

describe("saving", () => {
  const image = { key: "0-390", page: 0, pageUrl: "https://example.com/", width: 390, height: 800, pageHeight: 800, contentType: "image/webp", bytes: Buffer.from("x") };
  it("replaces what an earlier run of the same scan stored, and prunes only its own workspace", async () => {
    db.pulseScan.findMany.mockResolvedValue(Array.from({ length: KEEP_SCANS + 1 }, (_, i) => holder(`a${i}`, i)).map((h) => ({ ...h, createdAt: new Date(Date.now() - 1000 * Number(h.id.slice(1))) })));
    await saveScanImages("s1", "w1", [image]);
    expect(db.pulseScanImage.deleteMany).toHaveBeenNthCalledWith(1, { where: { scanId: "s1" } });
    expect(db.pulseScanImage.createMany.mock.calls[0][0].data[0]).toMatchObject({ scanId: "s1", workspaceId: "w1", shotKey: "0-390" });
    expect(db.pulseScan.findMany.mock.calls[0][0].where.workspaceId).toBe("w1");
    expect(db.pulseScanImage.deleteMany).toHaveBeenNthCalledWith(2, { where: { workspaceId: "w1", scanId: { in: [`a${KEEP_SCANS}`] } } });
  });
  it("a run with no pictures still clears the old ones", async () => {
    await saveScanImages("s1", "w1", []);
    expect(db.pulseScanImage.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.pulseScanImage.createMany).not.toHaveBeenCalled();
  });
});

describe("who may see a picture", () => {
  const req = new Request("http://x") as never;
  const at = <T,>(params: T) => ({ params: Promise.resolve(params) });
  const row = { bytes: Buffer.from("pic"), contentType: "image/webp" };

  it("asks the scan's own access rule first, and reads nothing when it says no", async () => {
    access.requireScanAccess.mockRejectedValue(Object.assign(new Error("Scan not found."), { name: "NotFoundError", status: 404 }));
    expect((await scanImage(req, at({ scanId: "s1", key: "0-390" }))).status).toBe(404);
    expect(db.pulseScanImage.findFirst).not.toHaveBeenCalled();
  });
  it("serves it privately, from that scan only", async () => {
    db.pulseScanImage.findFirst.mockResolvedValue(row);
    const res = await scanImage(req, at({ scanId: "s1", key: "0-390" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/^private/);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(db.pulseScanImage.findFirst.mock.calls[0][0].where).toEqual({ scanId: "s1", shotKey: "0-390" });
  });
  it("a report's token must be real, long enough and still shared", async () => {
    expect((await reportImage(req, at({ token: "short", key: "0-390" }))).status).toBe(400);
    db.pulseScan.findUnique.mockResolvedValue(null);
    expect((await reportImage(req, at({ token: "t".repeat(24), key: "0-390" }))).status).toBe(404);
    expect(db.pulseScan.findUnique.mock.calls[0][0].where).toEqual({ shareToken: "t".repeat(24), isShared: true });
    db.pulseScan.findUnique.mockResolvedValue({ id: "s9" });
    db.pulseScanImage.findFirst.mockResolvedValue(row);
    expect((await reportImage(req, at({ token: "t".repeat(24), key: "0-390" }))).status).toBe(200);
    expect(db.pulseScanImage.findFirst.mock.calls[0][0].where.scanId).toBe("s9");
  });
  it("refuses a key that is not one of ours", async () => {
    expect((await scanImage(req, at({ scanId: "s1", key: "../../etc" }))).status).toBe(404);
    expect(db.pulseScanImage.findFirst).not.toHaveBeenCalled();
  });
});
