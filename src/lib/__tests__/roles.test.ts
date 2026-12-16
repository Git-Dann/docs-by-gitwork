import { describe, expect, it } from "vitest";
import {
  CUSTOM_ROLE_PREFIX,
  activeCustomRole,
  builtInRoleLabel,
  cleanRolePermissions,
  customRoleBase,
  isRoleLabelFree,
  listWorkspaceRoles,
  makeCustomRoleKey,
  memberRoleLabel,
  normalizeRoleSettings,
  resolveRoleAssignment,
  type RoleSettings,
} from "../roles";
import {
  ALL_PERMISSION_IDS,
  DEFAULT_ROLE_PERMISSIONS,
  PER_PERSON_PERMISSION_IDS,
  canManageRole,
  normalizeMatrix,
  resolveEffectivePermissions,
} from "@/types/auth";

/**
 * A business's own roles (§379). The rules that matter most are the safety ones: a renamed
 * role changes no one's access, a custom role is never more powerful than its level, and a
 * key that has gone grants nothing.
 */

const staffCopy = [...DEFAULT_ROLE_PERMISSIONS.STAFF];

const settings: RoleSettings = normalizeRoleSettings({
  labels: { STAFF: { label: "HR", description: "People and office" }, DEVELOPER: { label: "Team" } },
  custom: [
    { key: "custom-staff", label: "Staff", description: "Everything but admin", level: "STAFF", permissions: staffCopy, createdAt: "2026-12-16T00:00:00Z" },
    { key: "custom-old", label: "Old", description: "", level: "DEVELOPER", permissions: ["clients"], createdAt: "2026-12-01T00:00:00Z", archivedAt: "2026-12-10T00:00:00Z" },
  ],
});

describe("normalizeRoleSettings", () => {
  it("drops anything malformed rather than guessing", () => {
    const s = normalizeRoleSettings({
      labels: { STAFF: { label: "  HR  " }, NOT_A_ROLE: { label: "x" }, ADMIN: "nope" },
      custom: [
        { key: "no-prefix", label: "A", level: "STAFF" },
        { key: "custom-a", label: "", level: "STAFF" },
        { key: "custom-b", label: "B", level: "SUPER_ADMIN" },
        { key: "custom-c", label: "C", level: "STAFF", permissions: ["clients", "not.a.permission"] },
        { key: "custom-c", label: "Duplicate", level: "STAFF" },
      ],
    });
    expect(s.labels).toEqual({ STAFF: { label: "HR" } });
    expect(s.custom.map((c) => c.key)).toEqual(["custom-c"]);
    expect(s.custom[0].permissions).toEqual(["clients"]);
  });

  it("reads null as no roles", () => {
    expect(normalizeRoleSettings(null)).toEqual({ labels: {}, custom: [] });
  });

  it("never lets a custom role sit on SUPER_ADMIN", () => {
    const s = normalizeRoleSettings({ custom: [{ key: "custom-x", label: "X", level: "SUPER_ADMIN", permissions: [] }] });
    expect(s.custom).toEqual([]);
  });
});

describe("cleanRolePermissions", () => {
  it("never puts HR records or expenses on a role", () => {
    const out = cleanRolePermissions([...ALL_PERMISSION_IDS]);
    for (const id of PER_PERSON_PERMISSION_IDS) expect(out).not.toContain(id);
  });
});

describe("custom role permissions", () => {
  const matrix = normalizeMatrix(null);

  it("a custom role's own list replaces its level's matrix row", () => {
    const perms = resolveEffectivePermissions("STAFF", matrix, { grant: [], revoke: [] }, customRoleBase(settings, "custom-staff"));
    expect(new Set(perms)).toEqual(new Set(staffCopy));
  });

  it("no custom role means the matrix row", () => {
    expect(customRoleBase(settings, null)).toBeUndefined();
    const perms = resolveEffectivePermissions("DEVELOPER", matrix, { grant: [], revoke: [] }, customRoleBase(settings, null));
    expect(new Set(perms)).toEqual(new Set(DEFAULT_ROLE_PERMISSIONS.DEVELOPER));
  });

  it("fails closed: a key that has gone, or been archived, grants nothing", () => {
    expect(customRoleBase(settings, "custom-missing")).toEqual([]);
    expect(customRoleBase(settings, "custom-old")).toEqual([]);
    const perms = resolveEffectivePermissions("ADMIN", matrix, { grant: [], revoke: [] }, customRoleBase(settings, "custom-missing"));
    expect(perms).toEqual([]);
  });

  it("per-person grants still apply on top of a custom role", () => {
    const perms = resolveEffectivePermissions("STAFF", matrix, { grant: ["hr.manage"], revoke: ["clients"] }, customRoleBase(settings, "custom-staff"));
    expect(perms).toContain("hr.manage");
    expect(perms).not.toContain("clients");
  });

  it("Super Admin still bypasses everything", () => {
    expect(resolveEffectivePermissions("SUPER_ADMIN", matrix, { grant: [], revoke: [] }, [])).toEqual([...ALL_PERMISSION_IDS]);
  });
});

describe("names", () => {
  it("a renamed built-in shows its new name; its stored id does not change", () => {
    expect(builtInRoleLabel(settings, "STAFF")).toBe("HR");
    expect(builtInRoleLabel(settings, "DEVELOPER")).toBe("Team");
    expect(builtInRoleLabel(settings, "ADMIN")).toBe("Admin");
    expect(resolveRoleAssignment(settings, "STAFF")).toEqual({ role: "STAFF", customRole: null });
  });

  it("a member's label is their custom role's name, else their built-in's", () => {
    expect(memberRoleLabel(settings, "STAFF", "custom-staff")).toBe("Staff");
    expect(memberRoleLabel(settings, "STAFF", null)).toBe("HR");
    // An archived role still names the person who (wrongly) holds it, so the list is readable.
    expect(memberRoleLabel(settings, "DEVELOPER", "custom-old")).toBe("Old");
    expect(memberRoleLabel(settings, "DEVELOPER", "custom-gone")).toBe("Team");
  });

  it("two live roles may not share a name", () => {
    expect(isRoleLabelFree(settings, "staff")).toBe(false);
    expect(isRoleLabelFree(settings, "hr")).toBe(false);
    expect(isRoleLabelFree(settings, "Staff", "custom-staff")).toBe(true);
    // The built-in STAFF is now "HR", so "Old" (archived) and "Contractor" are free.
    expect(isRoleLabelFree(settings, "Old")).toBe(true);
    expect(isRoleLabelFree(settings, "Contractor")).toBe(true);
  });
});

describe("listWorkspaceRoles", () => {
  it("lists built-ins strongest first, each followed by the custom roles on its level", () => {
    expect(listWorkspaceRoles(settings).map((r) => r.key)).toEqual([
      "SUPER_ADMIN",
      "ADMIN",
      "STAFF",
      "custom-staff",
      "DEVELOPER",
      "GUEST",
    ]);
  });

  it("archived roles only when asked", () => {
    expect(listWorkspaceRoles(settings, { includeArchived: true }).map((r) => r.key)).toContain("custom-old");
  });

  it("says what a renamed built-in used to be called", () => {
    expect(listWorkspaceRoles(settings).find((r) => r.key === "STAFF")?.defaultLabel).toBe("Staff");
  });
});

describe("assigning", () => {
  it("a custom key stores its level, so rank rules see the level", () => {
    const a = resolveRoleAssignment(settings, "custom-staff");
    expect(a).toEqual({ role: "STAFF", customRole: "custom-staff" });
    // An Admin may give it, as they may give STAFF; a Staff-level person may not.
    expect(canManageRole("ADMIN", a!.role)).toBe(true);
    expect(canManageRole("STAFF", a!.role)).toBe(false);
  });

  it("refuses an archived or unknown key", () => {
    expect(resolveRoleAssignment(settings, "custom-old")).toBeNull();
    expect(resolveRoleAssignment(settings, "custom-nope")).toBeNull();
    expect(resolveRoleAssignment(settings, "OWNER")).toBeNull();
    expect(activeCustomRole(settings, "custom-old")).toBeNull();
  });
});

describe("makeCustomRoleKey", () => {
  it("is prefixed, slugged and unique", () => {
    expect(makeCustomRoleKey("Client viewer", [])).toBe(`${CUSTOM_ROLE_PREFIX}client-viewer`);
    expect(makeCustomRoleKey("Staff", ["custom-staff"])).toBe("custom-staff-2");
    expect(makeCustomRoleKey("Staff", ["custom-staff", "custom-staff-2"])).toBe("custom-staff-3");
    expect(makeCustomRoleKey("!!!", [])).toBe("custom-role");
  });
});
