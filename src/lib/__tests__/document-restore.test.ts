import { describe, expect, it } from "vitest";
import { restoredStatus } from "../document-restore";

const d = (day: number) => new Date(Date.UTC(2026, 11, day));

describe("restoredStatus", () => {
  it("brings back the client's answer, the later one if they changed their mind", () => {
    expect(restoredStatus({ acceptedAt: d(1), declinedAt: null })).toBe("ACCEPTED");
    expect(restoredStatus({ acceptedAt: null, declinedAt: d(1) })).toBe("DECLINED");
    expect(restoredStatus({ acceptedAt: d(2), declinedAt: d(1) })).toBe("ACCEPTED");
    expect(restoredStatus({ acceptedAt: d(1), declinedAt: d(2) })).toBe("DECLINED");
  });
  it("is a draft when nobody answered", () => {
    expect(restoredStatus({ acceptedAt: null, declinedAt: null })).toBe("DRAFT");
  });
});
