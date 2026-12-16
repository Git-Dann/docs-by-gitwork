/**
 * Siân's access (Nov 2026): Staff + Backstage only, approving Gitwork staff's leave (never
 * developers'), reviewing expenses, and told about both. The rules live in
 * src/types/auth.ts (preset, expense permission), src/server/auth/effective-user.ts
 * (expense gates) and src/server/backstage-people.ts (whose leave).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Member = { id: string; userId: string; role: string; permissions: string[]; email: string };
type Record_ = {
  memberId: string | null;
  email: string | null;
  githubHandle: string | null;
  isDeveloper: boolean | null;
  employmentType: string | null;
  startDate: Date | null;
};
const db = vi.hoisted(() => ({ members: [] as Member[], records: [] as Record_[], hrCoversEveryone: false }));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: {
      findUnique: vi.fn(async () => ({ hrCoversEveryone: db.hrCoversEveryone })),
    },
    workspaceMember: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        let rows = db.members;
        const uid = where.userId as { in?: string[] } | undefined;
        if (uid?.in) rows = rows.filter((m) => uid.in!.includes(m.userId));
        const or = where.OR as Array<Record<string, { in: string[] }>> | undefined;
        if (or) {
          const ids = or.find((o) => o.id)?.id.in ?? [];
          const emails = (or.find((o) => o.user) as unknown as { user: { email: { in: string[] } } } | undefined)?.user.email.in ?? [];
          rows = rows.filter((m) => ids.includes(m.id) || emails.includes(m.email.toLowerCase()));
        }
        return rows.map((m) => ({ ...m, user: { id: m.userId, email: m.email } }));
      }),
    },
    candidate: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const types = (where.employmentType as { in?: string[] } | undefined)?.in;
        return types ? db.records.filter((r) => r.employmentType && types.includes(r.employmentType)) : db.records;
      }),
    },
  },
}));

import {
  DEFAULT_ROLE_PERMISSIONS,
  EMPTY_OVERRIDES,
  PEOPLE_OPS_PERMISSIONS,
  PERMISSION_PRESETS,
  resolveEffectivePermissions,
} from "@/types/auth";
import { canManageExpenses, canReviewExpenses, type EffectiveUser } from "@/server/auth/effective-user";
import {
  assertLooksAfterLeaveOf,
  leaveApproverUserIds,
  looksAfterDevelopers,
  looksAfterEveryone,
  staffOnlyView,
} from "@/server/backstage-people";
import { listExpenseReviewerEmails } from "@/server/email";

const user = (over: Partial<EffectiveUser> = {}): EffectiveUser => ({
  id: "u-sian",
  email: "sian@gitwork.co.uk",
  name: "Siân",
  avatarUrl: null,
  role: "STAFF",
  permissions: [...PEOPLE_OPS_PERMISSIONS],
  workspaceId: "w1",
  membershipId: "m-sian",
  ...over,
});

beforeEach(() => {
  db.members = [
    { id: "m-dan", userId: "u-dan", role: "SUPER_ADMIN", permissions: [], email: "dan@gitwork.co.uk" },
    { id: "m-syed", userId: "u-syed", role: "ADMIN", permissions: ["backstage.approve"], email: "syed@gitwork.co.uk" },
    { id: "m-sian", userId: "u-sian", role: "STAFF", permissions: [...PEOPLE_OPS_PERMISSIONS], email: "sian@gitwork.co.uk" },
    { id: "m-dev", userId: "u-dev", role: "DEVELOPER", permissions: ["backstage"], email: "dev@gitwork.co.uk" },
    { id: "m-ops", userId: "u-ops", role: "STAFF", permissions: ["backstage"], email: "ops@gitwork.co.uk" },
    { id: "m-hassaan", userId: "u-hassaan", role: "ADMIN", permissions: [], email: "hassaan@gitwork.co.uk" },
    { id: "m-syed", userId: "u-syed2", role: "STAFF", permissions: ["backstage"], email: "syed2@gitwork.co.uk" },
  ];
  db.records = [
    { memberId: "m-dev", email: "dev@gitwork.co.uk", githubHandle: "devhandle", isDeveloper: true, employmentType: "EMPLOYEE", startDate: null },
    { memberId: "m-ops", email: "ops@gitwork.co.uk", githubHandle: null, isDeveloper: false, employmentType: "EMPLOYEE", startDate: new Date("2024-03-14") },
    // A Product Manager on contract: not a developer, and still not Gitwork's own staff.
    { memberId: "m-hassaan", email: "hassaan@gitwork.co.uk", githubHandle: null, isDeveloper: false, employmentType: "CONTRACTOR", startDate: null },
    // m-syed has no Staff record at all.
  ];
});

describe("the People & office preset", () => {
  const preset = PERMISSION_PRESETS.find((p) => p.id === "people-ops");

  it("is Staff and Backstage, with HR, leave approval and expenses, and nothing else", () => {
    expect(preset?.role).toBe("STAFF");
    const effective = resolveEffectivePermissions("STAFF", DEFAULT_ROLE_PERMISSIONS, {
      grant: PEOPLE_OPS_PERMISSIONS.filter((id) => !DEFAULT_ROLE_PERMISSIONS.STAFF.includes(id)),
      revoke: DEFAULT_ROLE_PERMISSIONS.STAFF.filter((id) => !PEOPLE_OPS_PERMISSIONS.includes(id)),
    });
    expect([...effective].sort()).toEqual([...PEOPLE_OPS_PERMISSIONS].sort());
    for (const notTheirs of ["pulse", "clients", "proposals", "support", "monitors", "seeAllClients", "devsignal"]) {
      expect(effective).not.toContain(notTheirs);
    }
  });
});

describe("expenses are granted per person", () => {
  it("is in no role's defaults, so no Admin gains the ledger by role", () => {
    for (const role of ["ADMIN", "STAFF", "DEVELOPER", "GUEST"] as const) {
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain("backstage.expenses");
    }
    expect(resolveEffectivePermissions("ADMIN", DEFAULT_ROLE_PERMISSIONS, EMPTY_OVERRIDES)).not.toContain("backstage.expenses");
  });

  it("opens and reviews expenses for a Super Admin or a holder, not a leave approver", () => {
    expect(canManageExpenses(user())).toBe(true);
    expect(canReviewExpenses(user())).toBe(true);
    expect(canManageExpenses(user({ role: "SUPER_ADMIN", permissions: [] }))).toBe(true);
    expect(canManageExpenses(user({ role: "ADMIN", permissions: ["backstage", "backstage.approve"] }))).toBe(false);
  });

  it("emails a new expense to Super Admins and holders only", async () => {
    expect((await listExpenseReviewerEmails("w1")).sort()).toEqual(["dan@gitwork.co.uk", "sian@gitwork.co.uk"]);
    expect(await listExpenseReviewerEmails("w1", "u-sian")).toEqual(["dan@gitwork.co.uk"]);
  });
});

describe("a leave approver who isn't an Admin looks after Gitwork staff, not developers", () => {
  it("knows who looks after developers", async () => {
    expect(looksAfterDevelopers({ role: "ADMIN" })).toBe(true);
    expect(looksAfterDevelopers({ role: "SUPER_ADMIN" })).toBe(true);
    expect(looksAfterDevelopers({ role: "STAFF" })).toBe(false);
    expect(await staffOnlyView(user())).toBe(true);
    expect(await staffOnlyView(user({ role: "ADMIN" }))).toBe(false);
    // Not an approver at all: their own views are untouched.
    expect(await staffOnlyView(user({ permissions: ["backstage"] }))).toBe(false);
  });

  it("refuses a developer's leave and allows staff, herself and Admins", async () => {
    await expect(assertLooksAfterLeaveOf(user(), "u-dev")).rejects.toThrow(/Admins/);
    // A contractor and someone with no Staff record aren't hers either.
    await expect(assertLooksAfterLeaveOf(user(), "u-hassaan")).rejects.toThrow(/Admins/);
    await expect(assertLooksAfterLeaveOf(user(), "u-syed2")).rejects.toThrow(/Admins/);
    await expect(assertLooksAfterLeaveOf(user(), "u-ops")).resolves.toBeUndefined();
    await expect(assertLooksAfterLeaveOf(user(), "u-sian")).resolves.toBeUndefined();
    await expect(assertLooksAfterLeaveOf(user({ id: "u-syed", role: "ADMIN" }), "u-dev")).resolves.toBeUndefined();
  });

  it("tells her about staff leave, and leaves developers' leave to Admins", async () => {
    expect((await leaveApproverUserIds("w1", "u-ops")).sort()).toEqual(["u-dan", "u-hassaan", "u-sian", "u-syed"]);
    expect((await leaveApproverUserIds("w1", "u-dev")).sort()).toEqual(["u-dan", "u-hassaan", "u-syed"]);
    expect(await leaveApproverUserIds("w1", "u-syed2")).not.toContain("u-sian");
    // Never tells someone about their own request.
    expect(await leaveApproverUserIds("w1", "u-sian")).not.toContain("u-sian");
  });
});

describe("a business can have HR look after everyone (§380)", () => {
  beforeEach(() => {
    db.hrCoversEveryone = true;
  });
  afterEach(() => {
    db.hrCoversEveryone = false;
  });

  it("widens HR's view to everyone, and leaves Admins as they were", async () => {
    expect(await looksAfterEveryone(user())).toBe(true);
    expect(await staffOnlyView(user())).toBe(false);
    expect(await looksAfterEveryone(user({ role: "ADMIN" }))).toBe(true);
  });

  it("lets her act on a developer's and a contractor's leave, and tells her about it", async () => {
    await expect(assertLooksAfterLeaveOf(user(), "u-dev")).resolves.toBeUndefined();
    await expect(assertLooksAfterLeaveOf(user(), "u-hassaan")).resolves.toBeUndefined();
    expect(await leaveApproverUserIds("w1", "u-dev")).toContain("u-sian");
  });

  it("is off by default, so Gitwork's rule holds without anyone setting it", async () => {
    db.hrCoversEveryone = false;
    expect(await looksAfterEveryone(user())).toBe(false);
    const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
    expect(schema).toMatch(/hrCoversEveryone\s+Boolean\s+@default\(false\)/);
  });

  it("is changed by Super Admins only, audit-logged", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/settings/hr-coverage/route.ts"), "utf8");
    expect(src.match(/assertSuperAdmin\(/g)?.length).toBe(2);
    expect(src).toMatch(/action: "settings\.hr\.coverage\.updated"/);
  });
});

describe("HQ and the shell for someone with no Portal", () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

  it("puts client-work feeds behind Portal and gives approvers and HR their own tiles", async () => {
    const { HQ_TILES } = await import("@/lib/hq-tiles");
    expect(HQ_TILES.mail.module).toBe("clients");
    expect(HQ_TILES.calendar.module).toBe("clients");
    expect(HQ_TILES["team-leave"].module).toBe("backstage.approve");
    expect(HQ_TILES.hr.module).toBe("hr.manage");
    expect(HQ_TILES.expenses.module).toBe("backstage.expenses");
  });

  it("only treats someone as a developer on HQ when they work on clients", () => {
    expect(read("src/lib/hq-tiles.ts")).toMatch(
      /clients && !permissions\.includes\("seeAllClients"\)\) return "team"/,
    );
  });

  it("draws HQ for the previewed person's role, so no Admin bypass leaks into a preview", () => {
    const src = read("src/components/app-overview.tsx");
    expect(src).toMatch(/const acct = \{ role: viewRole, permissions: resolvedPermissions \}/);
    expect(src).not.toMatch(/isSuperAdmin\(role\) && workspaceHasModule/);
  });

  it("hides the client-work Desk drawer without Portal", () => {
    expect(read("src/components/app-shell.tsx")).toMatch(/!realPermissions\.includes\("clients"\)\) \? null : \(/);
  });
});

describe("Staff → People for someone who looks after Gitwork's own staff", () => {
  it("puts Gitwork's people first and everyone else (developers) apart", async () => {
    const { splitGitworkStaff } = await import("@/lib/staff");
    const p = (name: string, employmentType: string | null, isDeveloper = false) =>
      ({ name, employmentType, isDeveloper }) as unknown as import("@/lib/staff").StaffPerson;
    const { gitwork, others } = splitGitworkStaff([
      p("Dan", "EMPLOYEE"),
      p("Harry", "DIRECTOR"),
      p("Siân", "EMPLOYEE"),
      p("Hassaan", "CONTRACTOR"),
      p("Syed", null),
      p("Ali", "EMPLOYEE", true),
    ]);
    expect(gitwork.map((x) => x.name)).toEqual(["Dan", "Harry", "Siân"]);
    expect(others.map((x) => x.name)).toEqual(["Hassaan", "Syed", "Ali"]);
  });

  it("folds the rest only for someone who isn't an Admin, and follows view-as", () => {
    const src = readFileSync(join(process.cwd(), "src/components/staff/staff-roster.tsx"), "utf8");
    expect(src).toMatch(/const looksAfterEveryone = isAdmin \|\| account\.data\?\.hrCoversEveryone === true/);
    expect(src).toMatch(/const focused = !looksAfterEveryone &&/);
    expect(src).toMatch(/<details[^>]*data-staff-others/);
  });
});
