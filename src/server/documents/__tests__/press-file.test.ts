/**
 * The guards on writing a Press file (§430): the version a writer last saw, what counts as a
 * .docx, and the signature locks.
 */
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();
const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    document: { findUnique: (...a: unknown[]) => findUnique(...a) },
    signatureRequest: { findMany: (...a: unknown[]) => findMany(...a) },
  },
}));

import { isDocx, pressEditLock, pressVersion, versionFromIfMatch } from "@/server/documents/press-file";

const docx = zipSync({
  "[Content_Types].xml": strToU8("<Types/>"),
  "word/document.xml": strToU8("<w:document/>"),
});

describe("pressVersion", () => {
  it("is stable for the same bytes and changes with them", () => {
    expect(pressVersion(docx)).toBe(pressVersion(new Uint8Array(docx)));
    expect(pressVersion(docx)).not.toBe(pressVersion(zipSync({ "word/document.xml": strToU8("x") })));
  });
  it("names an unsaved document", () => {
    expect(pressVersion(null)).toBe("empty");
  });
});

describe("versionFromIfMatch", () => {
  it("strips quotes and a weak prefix, and treats * or nothing as no check", () => {
    expect(versionFromIfMatch('W/"abc"')).toBe("abc");
    expect(versionFromIfMatch('"abc"')).toBe("abc");
    expect(versionFromIfMatch("abc")).toBe("abc");
    expect(versionFromIfMatch("*")).toBeNull();
    expect(versionFromIfMatch(null)).toBeNull();
  });
});

describe("isDocx", () => {
  it("accepts a zip with a Word body", () => {
    expect(isDocx(docx)).toBe(true);
  });
  it("refuses a zip that isn't Word, and bytes that aren't a zip", () => {
    expect(isDocx(zipSync({ "xl/workbook.xml": strToU8("<x/>"), "[Content_Types].xml": strToU8("<T/>") }))).toBe(false);
    expect(isDocx(new Uint8Array([0x50, 0x4b, 1, 2, 3, 4]))).toBe(false);
    expect(isDocx(strToU8("%PDF-1.7"))).toBe(false);
  });
});

describe("pressEditLock", () => {
  beforeEach(() => {
    findUnique.mockReset();
    findMany.mockReset();
  });
  it("is open for a draft with no live signature request", async () => {
    findUnique.mockResolvedValue({ status: "DRAFT" });
    findMany.mockResolvedValue([]);
    expect(await pressEditLock("d1")).toBeNull();
  });
  it("locks a document out for signature", async () => {
    findUnique.mockResolvedValue({ status: "DRAFT" });
    findMany.mockResolvedValue([{ status: "SENT" }]);
    expect(await pressEditLock("d1")).toMatch(/out for signature/);
  });
  it("locks a fully executed document", async () => {
    findUnique.mockResolvedValue({ status: "APPROVED" });
    findMany.mockResolvedValue([{ status: "SENT" }, { status: "COMPLETED" }]);
    expect(await pressEditLock("d1")).toMatch(/fully executed/);
  });
});
