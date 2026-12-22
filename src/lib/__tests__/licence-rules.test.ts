import { describe, expect, it } from "vitest";
import {
  LICENCE_ALPHABET,
  LICENCE_UNKNOWN,
  LicenceInputError,
  addMonths,
  generateLicenceCode,
  licenceCodePrefix,
  licenceCodesCsv,
  licenceRefusal,
  licensedUntilFor,
  normaliseLicenceCode,
  planLicenceBatch,
} from "@/lib/licence-rules";

/** Licence codes, pure (§422): the format, what refuses a code, and how long a licence runs. */

const NOW = new Date("2026-12-22T12:00:00Z");
const bytes = (values: number[]) => {
  let i = 0;
  return (n: number) => Uint8Array.from({ length: n }, () => values[i++ % values.length]);
};

describe("the code itself", () => {
  it("is FNDY and three groups of four from the unambiguous alphabet", () => {
    const code = generateLicenceCode((n) => crypto.getRandomValues(new Uint8Array(n)));
    expect(code).toMatch(/^FNDY-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    for (const ch of code.replace(/^FNDY-/, "").replace(/-/g, "")) expect(LICENCE_ALPHABET).toContain(ch);
    for (const confusing of ["0", "O", "1", "I", "L", "U"]) expect(LICENCE_ALPHABET).not.toContain(confusing);
  });

  it("skips bytes that would bias the alphabet", () => {
    // 240 and above are past the last whole multiple of 30, so they're skipped, never mapped.
    expect(generateLicenceCode(bytes([255, 250, 240, 0]))).toBe("FNDY-AAAA-AAAA-AAAA");
    expect(generateLicenceCode(bytes([239]))).toBe(`FNDY-${"9".repeat(4)}-${"9".repeat(4)}-${"9".repeat(4)}`);
  });

  it("reads what was typed in any case, with or without dashes, spaces or the prefix", () => {
    expect(normaliseLicenceCode(" fndy-abcd-efgh-jk23 ")).toBe("FNDY-ABCD-EFGH-JK23");
    expect(normaliseLicenceCode("abcd efgh jk23")).toBe("FNDY-ABCD-EFGH-JK23");
    expect(normaliseLicenceCode("ABCDEFGHJK23")).toBe("FNDY-ABCD-EFGH-JK23");
    expect(normaliseLicenceCode("FNDY-ABCD-EFGH-JK2")).toBeNull();
    expect(normaliseLicenceCode("FNDY-ABCD-EFGH-JK20")).toBeNull(); // 0 is not in the alphabet
    expect(normaliseLicenceCode("")).toBeNull();
    expect(licenceCodePrefix("FNDY-ABCD-EFGH-JK23")).toBe("ABCD");
  });
});

describe("licenceRefusal", () => {
  const ok = { archivedAt: null, expiresAt: null, redemptions: 0, maxRedemptions: 1 };
  const plan = { archivedAt: null };
  it("lets a live, unused code on a live plan through", () => {
    expect(licenceRefusal(ok, plan, NOW)).toBeNull();
    expect(licenceRefusal({ ...ok, redemptions: 4, maxRedemptions: 5, expiresAt: "2026-12-23T00:00:00Z" }, plan, NOW)).toBeNull();
  });
  it("refuses an unknown, archived, expired or used-up code, and one whose plan is archived", () => {
    expect(licenceRefusal(null, plan, NOW)).toBe(LICENCE_UNKNOWN);
    expect(licenceRefusal({ ...ok, archivedAt: NOW }, plan, NOW)).toMatch(/no longer valid/);
    expect(licenceRefusal({ ...ok, expiresAt: NOW }, plan, NOW)).toMatch(/expired/);
    expect(licenceRefusal({ ...ok, redemptions: 1 }, plan, NOW)).toMatch(/already been used/);
    expect(licenceRefusal(ok, { archivedAt: NOW }, NOW)).toMatch(/no longer offered/);
    expect(licenceRefusal(ok, null, NOW)).toMatch(/no longer offered/);
  });
});

describe("how long a licence runs", () => {
  it("adds calendar months in UTC, and 31 January plus one month is the end of February", () => {
    expect(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2028-01-31T10:00:00Z"), 1).toISOString()).toBe("2028-02-29T10:00:00.000Z");
    expect(addMonths(NOW, 12).toISOString()).toBe("2027-12-22T12:00:00.000Z");
  });
  it("is for good with no months, and stacks on a licence that is still running", () => {
    expect(licensedUntilFor(null, NOW, { status: "TRIALING", licensedUntil: null })).toBeNull();
    expect(licensedUntilFor(12, NOW, { status: "TRIALING", licensedUntil: null })?.toISOString()).toBe("2027-12-22T12:00:00.000Z");
    // Running until March: twelve more months start from March, not today.
    expect(licensedUntilFor(12, NOW, { status: "LICENSED", licensedUntil: "2027-03-01T00:00:00Z" })?.toISOString()).toBe("2028-03-01T00:00:00.000Z");
    // Already lapsed: from today.
    expect(licensedUntilFor(1, NOW, { status: "LICENSED", licensedUntil: "2026-12-01T00:00:00Z" })?.toISOString()).toBe("2027-01-22T12:00:00.000Z");
    // A date left over from an earlier licence doesn't count once the business is on a card.
    expect(licensedUntilFor(1, NOW, { status: "ACTIVE", licensedUntil: "2027-06-01T00:00:00Z" })?.toISOString()).toBe("2027-01-22T12:00:00.000Z");
  });
});

describe("planLicenceBatch", () => {
  it("fills the defaults: one single-use code, for good", () => {
    expect(planLicenceBatch({ planId: "p1" }, NOW)).toEqual({ planId: "p1", seats: null, months: null, maxRedemptions: 1, expiresAt: null, note: null, count: 1 });
  });
  it("reads a date-only expiry as the end of that day, and tidies the note", () => {
    const b = planLicenceBatch({ planId: "p1", expiresAt: "2027-01-31", note: "  AppSumo   March ", months: 12, count: 100 }, NOW);
    expect(b.expiresAt?.toISOString()).toBe("2027-01-31T23:59:59.000Z");
    expect(b.note).toBe("AppSumo March");
  });
  it("refuses what can't be made", () => {
    const bad = [
      { planId: "" },
      { planId: "p", seats: 0 },
      { planId: "p", months: 0 },
      { planId: "p", months: 121 },
      { planId: "p", maxRedemptions: 0 },
      { planId: "p", count: 101 },
      { planId: "p", count: 0 },
      { planId: "p", expiresAt: "2026-12-21" },
      { planId: "p", expiresAt: "not a date" },
      { planId: "p", note: "x".repeat(301) },
    ];
    for (const input of bad) expect(() => planLicenceBatch(input, NOW)).toThrow(LicenceInputError);
  });
  it("makes a CSV a spreadsheet can't run as a formula", () => {
    const csv = licenceCodesCsv(["FNDY-ABCD-EFGH-JK23"], { planName: "=Team", seats: null, months: 12, expiresAt: null, note: null });
    expect(csv.split("\n")[0]).toContain("code");
    expect(csv).toContain("FNDY-ABCD-EFGH-JK23");
    expect(csv).toContain("12 months");
    expect(csv).not.toMatch(/(^|,)=Team/m);
  });
});
