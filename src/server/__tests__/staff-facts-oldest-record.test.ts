import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * §401: someone with two Staff records linked to their login. Backstage → Me, the Staff
 * profile and HR documents open the OLDEST; the holiday year (staffFactsByUser) used the
 * newest, so the year ran from a start date their own profile didn't show.
 */
const findMany = vi.fn();
const candidates = vi.fn();
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { workspaceMember: { findMany: (...a: unknown[]) => findMany(...a) }, candidate: { findMany: (...a: unknown[]) => candidates(...a) } },
}));
import { staffFactsByUser } from "../backstage-people";

const rec = (memberId: string | null, email: string, startDate: string) => ({
  memberId,
  email,
  githubHandle: null,
  isDeveloper: false,
  employmentType: "EMPLOYEE",
  startDate: new Date(startDate),
});

describe("which Staff record a person's facts come from (§401)", () => {
  beforeEach(() => {
    findMany.mockResolvedValue([{ id: "m1", userId: "u1", user: { email: "dan@example.com" } }]);
  });

  it("the oldest linked record, as Me and the profile open", async () => {
    // Oldest first, as the query orders them.
    candidates.mockResolvedValue([rec("m1", "dan@example.com", "2020-01-06"), rec("m1", "dan@example.com", "2026-09-29")]);
    const facts = await staffFactsByUser("w1", ["u1"]);
    expect(facts.get("u1")?.startDate?.toISOString().slice(0, 10)).toBe("2020-01-06");
  });

  it("a linked record over an older one matched only by email", async () => {
    candidates.mockResolvedValue([rec(null, "dan@example.com", "2019-03-01"), rec("m1", "dan@example.com", "2020-01-06")]);
    const facts = await staffFactsByUser("w1", ["u1"]);
    expect(facts.get("u1")?.startDate?.toISOString().slice(0, 10)).toBe("2020-01-06");
  });

  it("the oldest email match when nothing is linked", async () => {
    candidates.mockResolvedValue([rec(null, "dan@example.com", "2019-03-01"), rec(null, "dan@example.com", "2021-05-01")]);
    const facts = await staffFactsByUser("w1", ["u1"]);
    expect(facts.get("u1")?.startDate?.toISOString().slice(0, 10)).toBe("2019-03-01");
  });
});
