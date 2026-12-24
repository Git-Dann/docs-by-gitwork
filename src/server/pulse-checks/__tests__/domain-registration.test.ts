import { describe, expect, it, vi } from "vitest";
import { domainRegistrationCheck, domainRegistrationVerdict } from "../domain-registration";

const now = new Date("2026-12-01T12:00:00Z");
const on = (date: string) => domainRegistrationVerdict("acme.co.uk", { expiresAt: new Date(date), error: null }, now);

describe("domain registration", () => {
  it("passes a domain with time left", () => expect(on("2027-10-01T00:00:00Z").status).toBe("PASS"));
  it("warns under 30 days and fails under 7, asking about auto-renew", () => {
    expect(on("2026-12-20T00:00:00Z")).toMatchObject({ status: "WARN", detail: expect.stringContaining("Check auto-renew is on") });
    expect(on("2026-12-05T00:00:00Z")).toMatchObject({ status: "FAIL", detail: expect.stringContaining("Check auto-renew is on") });
    expect(on("2027-01-01T00:00:00Z").status).toBe("PASS");
  });
  it("says a lapsed one has lapsed", () => expect(on("2026-11-20T00:00:00Z").detail).toContain("ran out on 2026-11-20"));
  it("stays quiet when the date is not published or the registry is silent", () => {
    for (const error of ["The registry does not publish an expiry date", "timeout"]) {
      expect(domainRegistrationVerdict("acme.de", { expiresAt: null, error }, now).status).toBe("INCONCLUSIVE");
    }
  });
  it("asks for the registered name, and nothing for a name on a shared host", async () => {
    const look = vi.fn(async () => ({ expiresAt: new Date("2040-01-01"), error: null }));
    await domainRegistrationCheck("shop.acme.co.uk", look);
    expect(look).toHaveBeenCalledWith("acme.co.uk", expect.any(Number));
    expect((await domainRegistrationCheck("acme.vercel.app", look)).status).toBe("NOT_APPLICABLE");
    expect(look).toHaveBeenCalledTimes(1);
  });
});
