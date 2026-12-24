import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { planStaffLinks } from "@/server/staff";
import { buildCandidateWhere } from "@/server/codeclear-candidate-where";
import { currentPlacementWhere, filterStaff, isCurrentPlacement, normaliseStaffDetails, sortStaff, sortStaffBy, type StaffPerson } from "@/lib/staff";

const root = join(__dirname, "../../..");

describe("planStaffLinks — linking existing records to accounts by email", () => {
  const members = [
    { id: "m-dan", email: "dan@gitwork.co.uk" },
    { id: "m-sian", email: "Sian@Gitwork.co.uk" },
  ];

  it("links a record to the one member with the same email, ignoring case and spaces", () => {
    expect(planStaffLinks([{ id: "r1", email: " sian@gitwork.co.uk", memberId: null }], members)).toEqual([
      { recordId: "r1", memberId: "m-sian" },
    ]);
  });

  it("never guesses: two records with one email are both left unlinked", () => {
    const records = [
      { id: "r1", email: "dan@gitwork.co.uk", memberId: null },
      { id: "r2", email: "DAN@gitwork.co.uk", memberId: null },
    ];
    expect(planStaffLinks(records, members)).toEqual([]);
  });

  it("never links a member who already has a record", () => {
    const records = [
      { id: "r1", email: "dan@gitwork.co.uk", memberId: "m-dan" },
      { id: "r2", email: "dan@gitwork.co.uk", memberId: null },
    ];
    expect(planStaffLinks(records, members)).toEqual([]);
  });

  it("leaves records with no email, or no matching member, alone", () => {
    expect(
      planStaffLinks(
        [
          { id: "r1", email: null, memberId: null },
          { id: "r2", email: "contractor@elsewhere.com", memberId: null },
        ],
        members,
      ),
    ).toEqual([]);
  });

  it("does nothing once every record is linked, so the lazy backfill stops writing", () => {
    expect(planStaffLinks([{ id: "r1", email: "dan@gitwork.co.uk", memberId: "m-dan" }], members)).toEqual([]);
  });
});

describe("normaliseStaffDetails", () => {
  it("trims text and turns blanks into null", () => {
    const r = normaliseStaffDetails({ jobTitle: "  Designer ", department: "  " });
    expect(r).toEqual({ ok: true, value: { jobTitle: "Designer", department: null } });
  });

  it("refuses an unknown employment type and a malformed date", () => {
    expect(normaliseStaffDetails({ employmentType: "INTERN" as never }).ok).toBe(false);
    expect(normaliseStaffDetails({ startDate: "12/01/2025" }).ok).toBe(false);
    expect(normaliseStaffDetails({ startDate: "2025-13-40" }).ok).toBe(false);
    expect(normaliseStaffDetails({ startDate: "2025-01-12" })).toEqual({ ok: true, value: { startDate: "2025-01-12" } });
  });

  it("leaves fields it wasn't given untouched (undefined), so a PATCH changes only what it names", () => {
    const r = normaliseStaffDetails({ jobTitle: "Lead" });
    expect(r.ok && Object.keys(r.value)).toEqual(["jobTitle"]);
  });
});

const person = (over: Partial<StaffPerson>): StaffPerson => ({
  key: over.key ?? "k",
  memberId: null,
  recordId: null,
  preferredName: null,
  pronouns: null,
  archivedAt: null,
  name: "Someone",
  email: null,
  avatarUrl: null,
  role: null,
  jobTitle: null,
  department: null,
  employmentType: null,
  startDate: null,
  managerRecordId: null,
  managerName: null,
  isDeveloper: false,
  hasGithubHandle: false,
  primaryStack: null,
  currentClients: [],
  ...over,
});

describe("roster filters", () => {
  const people = [
    person({ key: "a", name: "Ali", memberId: "m1", recordId: "r1", department: "Engineering", currentClients: [{ name: "Wedge", slug: "wedge" }] }),
    person({ key: "b", name: "bea", memberId: "m2", department: "Design", employmentType: "CONTRACTOR" }),
    person({ key: "c", name: "Cara", recordId: "r3", employmentType: "FREELANCER" }),
  ];

  it("searches name, role, department and client", () => {
    expect(filterStaff(people, { q: "wedge" }).map((p) => p.key)).toEqual(["a"]);
    expect(filterStaff(people, { q: "design" }).map((p) => p.key)).toEqual(["b"]);
  });

  it("separates who signs in, who has no login and who has no profile yet", () => {
    expect(filterStaff(people, { presence: "account" }).map((p) => p.key)).toEqual(["a", "b"]);
    expect(filterStaff(people, { presence: "no-account" }).map((p) => p.key)).toEqual(["c"]);
    expect(filterStaff(people, { presence: "no-record" }).map((p) => p.key)).toEqual(["b"]);
  });

  it("sorts by name, ignoring case", () => {
    expect(sortStaff([people[2], people[1], people[0]]).map((p) => p.name)).toEqual(["Ali", "bea", "Cara"]);
  });
});

describe("whether a placement is still on", () => {
  const at = (iso: string) => new Date(iso);
  it("counts the whole of a day picked as the last one", () => {
    expect(isCurrentPlacement(at("2026-12-24T00:00:00Z"), at("2026-12-24T17:00:00Z"))).toBe(true);
    expect(isCurrentPlacement(at("2026-12-24T00:00:00Z"), at("2026-12-25T00:00:00Z"))).toBe(false);
  });
  it("ends at once when someone is taken off a client", () => {
    expect(isCurrentPlacement(at("2026-12-24T16:59:59Z"), at("2026-12-24T17:00:00Z"))).toBe(false);
  });
  it("counts no end date, and one in the future", () => {
    expect(isCurrentPlacement(null)).toBe(true);
    expect(isCurrentPlacement("2099-01-01")).toBe(true);
  });
  it("asks the database for the same thing", () => {
    expect(currentPlacementWhere(at("2026-12-24T17:00:00Z"))).toEqual({
      OR: [{ endDate: null }, { endDate: { gt: at("2026-12-24T17:00:00Z") } }, { endDate: at("2026-12-24T00:00:00Z") }],
    });
  });
});

describe("developer lists stay developers-only", () => {
  it("every developer list query requires a GitHub handle", () => {
    const where = buildCandidateWhere("ws", new URLSearchParams());
    expect(JSON.stringify(where)).toContain('"githubHandle":{"not":null}');
    const archived = buildCandidateWhere("ws", new URLSearchParams("archived=1"));
    expect(JSON.stringify(archived)).toContain('"githubHandle":{"not":null}');
  });

  it("the Overview's counts use the same filter", () => {
    const src = readFileSync(join(root, "src/server/codeclear.ts"), "utf8");
    expect(src).toMatch(/AND: \[activeDeveloperWhere\(await archivedTeamEmails\(workspaceId\)\), DEVELOPER_RECORD\]/);
  });

  it("a missing handle is sent as an empty string, because the iOS app decodes it as a required String", () => {
    const src = readFileSync(join(root, "src/server/codeclear.ts"), "utf8");
    expect(src).toContain('githubHandle: candidate.githubHandle ?? "",');
    const schedule = readFileSync(join(root, "src/server/schedule.ts"), "utf8");
    expect(schedule).toContain('githubHandle: placement.candidate.githubHandle ?? "",');
  });
});

describe("Staff routes are gated", () => {
  it("listing needs the Staff permission; creating and editing need code.manage or HR (§402)", () => {
    const list = readFileSync(join(root, "src/app/api/staff/route.ts"), "utf8");
    expect(list).toMatch(/GET[\s\S]*assertCan\(user, canViewStaff/);
    expect(list).toMatch(/POST[\s\S]*assertCan\(user, canEditStaffDirectory/);
    const edit = readFileSync(join(root, "src/app/api/staff/[id]/route.ts"), "utf8");
    expect(edit).toMatch(/PATCH[\s\S]*assertCan\(user, canEditStaffDirectory/);
    // Behaviour, HR without code.manage included: src/server/__tests__/hr-runs-records.test.ts.
  });

  it("/app/code redirects to Staff, so old links land somewhere", () => {
    // A next.config.ts redirect since §371 (was a page stub); src/__tests__/legacy-app-redirects.test.ts
    // checks it lands, query string included.
    const config = readFileSync(join(root, "next.config.ts"), "utf8");
    expect(config).toContain('{ source: "/app/code", destination: "/app/staff", permanent: false }');
  });
});

describe("sortStaffBy", () => {
  const p = (name: string, extra: Partial<StaffPerson> = {}): StaffPerson => ({
    key: name, memberId: null, recordId: null, name, preferredName: null, pronouns: null, archivedAt: null, email: null, avatarUrl: null, role: null,
    jobTitle: null, department: null, employmentType: null, startDate: null, managerRecordId: null,
    managerName: null, isDeveloper: false, hasGithubHandle: false, primaryStack: null, currentClients: [], ...extra,
  });
  const people = [p("Cara", { startDate: "2024-03-01" }), p("Abe"), p("Bea", { startDate: "2023-01-01" })];

  it("puts people with no start date last in both directions", () => {
    expect(sortStaffBy(people, "startDate", "asc").map((x) => x.name)).toEqual(["Bea", "Cara", "Abe"]);
    expect(sortStaffBy(people, "startDate", "desc").map((x) => x.name)).toEqual(["Cara", "Bea", "Abe"]);
  });

  it("sorts names either way", () => {
    expect(sortStaffBy(people, "name", "desc").map((x) => x.name)).toEqual(["Cara", "Bea", "Abe"]);
  });
});
