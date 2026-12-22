import { describe, expect, it } from "vitest";
import { ERASED_EMAIL_DOMAIN, erasedEmailFor, isErasedEmail, planErasure, type ErasureCandidate } from "../erasure-rules";

/** "Erase this person" (§425) is deliberately conservative. Every refusal, and the one yes. */

const member = (over: Partial<ErasureCandidate["memberships"][number]> = {}) => ({
  workspaceName: "Acme",
  workspaceSlug: "acme",
  role: "STAFF",
  archived: false,
  activeSuperAdmins: 2,
  ...over,
});
const person = (over: Partial<ErasureCandidate> = {}): ErasureCandidate => ({
  email: "ada@acme.test",
  isPlatformAdmin: false,
  memberships: [member()],
  ...over,
});

describe("planErasure", () => {
  it("erases an ordinary member of another business", () => {
    expect(planErasure(person())).toEqual({ ok: true });
    expect(planErasure(person({ memberships: [] }))).toEqual({ ok: true });
  });

  it("refuses when there is no account", () => {
    expect(planErasure(null)).toMatchObject({ ok: false, reason: /no account/ });
  });

  it("refuses an account that is already erased", () => {
    expect(planErasure(person({ email: erasedEmailFor("u1") }))).toMatchObject({ ok: false, reason: /already been erased/ });
  });

  it("refuses a platform admin", () => {
    expect(planErasure(person({ isPlatformAdmin: true }))).toMatchObject({ ok: false, reason: /platform admin/ });
  });

  it("refuses anyone in Gitwork's own workspace, even archived (HR handles staff)", () => {
    expect(planErasure(person({ memberships: [member({ workspaceSlug: "gitwork" })] }))).toMatchObject({ ok: false, reason: /HR/ });
    expect(planErasure(person({ memberships: [member(), member({ workspaceSlug: "gitwork", archived: true })] }))).toMatchObject({ ok: false });
  });

  it("refuses the only active Super Admin of a business, but not one of two", () => {
    expect(planErasure(person({ memberships: [member({ role: "SUPER_ADMIN", activeSuperAdmins: 1 })] }))).toMatchObject({
      ok: false,
      reason: /only Super Admin of Acme/,
    });
    expect(planErasure(person({ memberships: [member({ role: "SUPER_ADMIN", activeSuperAdmins: 2 })] }))).toEqual({ ok: true });
    // An archived Super Admin isn't holding the business up.
    expect(planErasure(person({ memberships: [member({ role: "SUPER_ADMIN", activeSuperAdmins: 1, archived: true })] }))).toEqual({ ok: true });
  });
});

describe("erased emails", () => {
  it("are unique per account and can never receive mail", () => {
    expect(erasedEmailFor("u1")).toBe(`erased-u1@${ERASED_EMAIL_DOMAIN}`);
    expect(erasedEmailFor("u1")).not.toBe(erasedEmailFor("u2"));
    expect(ERASED_EMAIL_DOMAIN.endsWith(".invalid")).toBe(true);
    expect(isErasedEmail("ERASED-U1@ERASED.INVALID")).toBe(true);
    expect(isErasedEmail("ada@acme.test")).toBe(false);
    expect(isErasedEmail(null)).toBe(false);
  });
});
