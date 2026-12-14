/**
 * The business suite is Admins and Super Admins only (§337), by role: no permission a Staff member
 * or a developer can be granted opens it, and the create route refuses the suite to anyone else.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { canUseBusinessSuite, type EffectiveUser } from "@/server/auth/effective-user";

const user = (role: string, permissions: string[] = []) => ({ id: "u", email: "u@x", name: "U", role, permissions }) as unknown as EffectiveUser;

describe("canUseBusinessSuite", () => {
  it("lets Admins and Super Admins in", () => {
    expect(canUseBusinessSuite(user("ADMIN"))).toBe(true);
    expect(canUseBusinessSuite(user("SUPER_ADMIN"))).toBe(true);
  });

  it("keeps everyone else out, whatever they have been granted", () => {
    for (const role of ["STAFF", "DEVELOPER", "CLIENT", "GUEST"]) {
      expect(canUseBusinessSuite(user(role, ["docs.manage", "docs.share", "proposals"]))).toBe(false);
    }
  });
});

describe("the create route", () => {
  const src = readFileSync(join(process.cwd(), "src/app/api/proposals/route.ts"), "utf8");

  it("checks the gate before writing a suite document", () => {
    const branch = src.slice(src.indexOf("if (body.pressSuite)"));
    expect(branch.indexOf("canUseBusinessSuite")).toBeGreaterThan(-1);
    expect(branch.indexOf("canUseBusinessSuite")).toBeLessThan(branch.indexOf("createSuiteDocument("));
  });
});
