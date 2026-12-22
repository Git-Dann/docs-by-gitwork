import { describe, expect, it } from "vitest";
import {
  DELETION_GRACE_DAYS,
  assertDeletable,
  deletionDate,
  deletionDue,
  pickOwner,
  planBusinessEdit,
  type BusinessEditCurrent,
} from "@/lib/business-rules";
import { PlatformConflictError, PlatformInputError } from "@/lib/platform-rules";

/** A business's own page in Platform, and deletion with 30 days' grace (CLAUDE.md §420). */

const ACME: BusinessEditCurrent = {
  slug: "acme",
  name: "Acme",
  isDemo: false,
  billingSeats: null,
  customHostname: null,
  updatedAt: "2027-01-01T00:00:00.000Z",
};

describe("editing a business", () => {
  it("changes only what changed, and says what it was", () => {
    const plan = planBusinessEdit(ACME, { name: "Acme Ltd", slug: "acme", billingSeats: 12, customHostname: "  Docs.Acme.com " });
    expect(plan.data).toEqual({ name: "Acme Ltd", billingSeats: 12, customHostname: "docs.acme.com" });
    expect(plan.before).toEqual({ name: "Acme", billingSeats: null, customHostname: null });
  });

  it("never touches Gitwork's own workspace", () => {
    expect(() => planBusinessEdit({ ...ACME, slug: "gitwork" }, { name: "Other" })).toThrow(PlatformInputError);
    expect(() => planBusinessEdit({ ...ACME, slug: "gitwork" }, {})).toThrow(/Gitwork/);
  });

  it("refuses a stale draft", () => {
    expect(() => planBusinessEdit(ACME, { name: "X Ltd", expectedUpdatedAt: "2026-12-01T00:00:00.000Z" })).toThrow(PlatformConflictError);
    expect(() => planBusinessEdit(ACME, { name: "X Ltd", expectedUpdatedAt: ACME.updatedAt })).not.toThrow();
  });

  it("checks the address: its shape, reserved words, and Demo Co's", () => {
    expect(planBusinessEdit(ACME, { slug: "acme-2" }).data.slug).toBe("acme-2");
    for (const bad of ["a", "-acme", "acme-", "Acme!", "a".repeat(41)]) {
      expect(() => planBusinessEdit(ACME, { slug: bad }), bad).toThrow(PlatformInputError);
    }
    for (const reserved of ["gitwork", "platform", "api", "demo-co"]) {
      expect(() => planBusinessEdit(ACME, { slug: reserved }), reserved).toThrow(/reserved/);
    }
    expect(() => planBusinessEdit({ ...ACME, slug: "demo-co", isDemo: true }, { slug: "demo-co-2" })).toThrow(/Demo Co/);
  });

  it("a seat limit is a whole number from 1, or none", () => {
    expect(planBusinessEdit({ ...ACME, billingSeats: 5 }, { billingSeats: null }).data).toEqual({ billingSeats: null });
    for (const bad of [0, -1, 1.5, 10_001]) expect(() => planBusinessEdit(ACME, { billingSeats: bad })).toThrow(PlatformInputError);
  });
});

describe("who owns a business", () => {
  const members = [
    { userId: "a", role: "ADMIN", createdAt: new Date("2026-01-01") },
    { userId: "b", role: "SUPER_ADMIN", createdAt: new Date("2026-03-01") },
    { userId: "c", role: "SUPER_ADMIN", createdAt: new Date("2026-02-01") },
  ];
  it("the person named, while they are still a member", () => {
    expect(pickOwner(members, "a")?.userId).toBe("a");
  });
  it("otherwise the earliest Super Admin", () => {
    expect(pickOwner(members, null)?.userId).toBe("c");
    expect(pickOwner(members, "gone")?.userId).toBe("c");
    expect(pickOwner([members[0]], null)).toBeNull();
  });
});

describe("deleting with 30 days' grace", () => {
  const ws = { slug: "acme", isDemo: false, deletionRequestedAt: null };

  it("needs the address typed", () => {
    expect(() => assertDeletable(ws, "acme")).not.toThrow();
    expect(() => assertDeletable(ws, " acme ")).not.toThrow();
    expect(() => assertDeletable(ws, "acm")).toThrow(/Type acme/);
  });

  it("refuses Gitwork, Demo Co, and a business already waiting", () => {
    expect(() => assertDeletable({ ...ws, slug: "gitwork" }, "gitwork")).toThrow(/Gitwork/);
    expect(() => assertDeletable({ ...ws, slug: "demo-co", isDemo: true }, "demo-co")).toThrow(/Demo Co/);
    expect(() => assertDeletable({ ...ws, deletionRequestedAt: new Date() }, "acme")).toThrow(PlatformConflictError);
  });

  it("goes 30 days later, and is due only once that day has passed", () => {
    const now = new Date("2027-01-01T10:00:00Z");
    const when = deletionDate(now);
    expect(when.getTime() - now.getTime()).toBe(DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);
    expect(deletionDue(when, new Date(when.getTime() - 1))).toBe(false);
    expect(deletionDue(when, when)).toBe(true);
    expect(deletionDue(null, now)).toBe(false);
  });
});
