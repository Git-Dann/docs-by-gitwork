import { describe, expect, it } from "vitest";
import {
  PRIVACY_REQUEST_DUE_DAYS,
  composeDetails,
  isOverdue,
  manualPrivacyRequestSchema,
  privacyRequestDueAt,
  privacyRequestUpdateSchema,
  publicPrivacyRequestSchema,
  sortPrivacyRequests,
} from "@/lib/privacy-requests";

/** Privacy requests (§425): due dates that meet both GDPR and the CCPA, and the queue's order. */

const DAY = 86_400_000;
const now = new Date("2026-12-22T12:00:00Z");

describe("due dates", () => {
  it("are 30 days out, inside GDPR's month and California's 45 days", () => {
    expect(PRIVACY_REQUEST_DUE_DAYS).toBeLessThanOrEqual(30);
    expect(privacyRequestDueAt(now).getTime() - now.getTime()).toBe(30 * DAY);
  });

  it("an open request past its date is overdue; a closed one never is", () => {
    const past = new Date(now.getTime() - DAY);
    const future = new Date(now.getTime() + DAY);
    expect(isOverdue({ status: "OPEN", dueAt: past }, now)).toBe(true);
    expect(isOverdue({ status: "IN_PROGRESS", dueAt: past.toISOString() }, now)).toBe(true);
    expect(isOverdue({ status: "OPEN", dueAt: future }, now)).toBe(false);
    expect(isOverdue({ status: "DONE", dueAt: past }, now)).toBe(false);
    expect(isOverdue({ status: "REFUSED", dueAt: past }, now)).toBe(false);
  });
});

describe("sortPrivacyRequests", () => {
  it("puts open ones first by due date, then closed ones newest first", () => {
    const rows = [
      { id: "closed-old", status: "DONE", dueAt: "2026-01-10", createdAt: "2026-01-01" },
      { id: "open-later", status: "OPEN", dueAt: "2026-12-30", createdAt: "2026-12-01" },
      { id: "closed-new", status: "REFUSED", dueAt: "2026-06-10", createdAt: "2026-06-01" },
      { id: "open-soon", status: "IN_PROGRESS", dueAt: "2026-12-23", createdAt: "2026-11-23" },
    ];
    expect(sortPrivacyRequests(rows).map((r) => r.id)).toEqual(["open-soon", "open-later", "closed-new", "closed-old"]);
  });
});

describe("the public form", () => {
  it("accepts a request and normalises the email", () => {
    const r = publicPrivacyRequestSchema.parse({ email: " Ada@Example.COM ", kind: "DELETE" });
    expect(r.email).toBe("ada@example.com");
  });

  it("refuses an unknown kind, a bad email, and fields it doesn't know", () => {
    expect(() => publicPrivacyRequestSchema.parse({ email: "a@b.co", kind: "SELL" })).toThrow();
    expect(() => publicPrivacyRequestSchema.parse({ email: "nope", kind: "ACCESS" })).toThrow();
    expect(() => publicPrivacyRequestSchema.parse({ email: "a@b.co", kind: "ACCESS", userId: "u1" })).toThrow();
  });

  it("joins the free-text fields, noting a GPC signal", () => {
    expect(composeDetails({})).toBeNull();
    expect(composeDetails({ name: "Ada", gpc: true, details: "Please delete" })).toBe(
      "Name given: Ada\nThe browser sent a Global Privacy Control signal.\nPlease delete",
    );
  });
});

describe("console schemas", () => {
  it("an update must change something", () => {
    expect(() => privacyRequestUpdateSchema.parse({})).toThrow();
    expect(privacyRequestUpdateSchema.parse({ status: "DONE" })).toEqual({ status: "DONE" });
    expect(privacyRequestUpdateSchema.parse({ resolution: null })).toEqual({ resolution: null });
    expect(() => privacyRequestUpdateSchema.parse({ status: "LOST" })).toThrow();
  });

  it("logging an emailed request takes the date it arrived", () => {
    expect(manualPrivacyRequestSchema.parse({ email: "a@b.co", kind: "ACCESS", receivedAt: "2026-12-01T12:00:00.000Z" }).receivedAt).toBe(
      "2026-12-01T12:00:00.000Z",
    );
    expect(() => manualPrivacyRequestSchema.parse({ email: "a@b.co", kind: "ACCESS", receivedAt: "yesterday" })).toThrow();
  });
});
