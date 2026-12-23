import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ALL_PERMISSION_IDS,
  DEFAULT_ROLE_PERMISSIONS,
  LEGACY_PERMISSION_ALIASES,
  ROLES,
  isSuperAdmin,
  isValidPermissionId,
  normalizeMatrix,
  normalizeOverrides,
  resolveEffectivePermissions,
  type ConfigurableRoleId,
  type PermissionOverrides,
  type RoleMatrix,
} from "@/types/auth";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { cleanRolePermissions, customRoleBase, normalizeRoleSettings, type RoleSettings } from "@/lib/roles";

// ════════════════════════════════════════════════════════════════════════════
// Permission resolution + the role matrix.
//
// Source of truth: Workspace.rolePermissions (the matrix) + each member's
// WorkspaceMember.permissionOverrides (a per-person delta). The resolved set is
// cached on WorkspaceMember.permissions and recomputed here whenever any of those
// change, so middleware / requireAuthedUser / the can* helpers all keep reading
// the single `permissions` field.
// ════════════════════════════════════════════════════════════════════════════

// Derived from ROLES, never hand-listed. `freezeExistingMembers` rewrites any member
// whose role is not in here TO STAFF — so a role missing from this set is not a typo,
// it is a silent privilege escalation for everyone holding it. GUEST was exactly that
// case when it was added: rank 10, default grant of nothing, and it would have been
// frozen into STAFF with STAFF's full module set.
const KNOWN_ROLES = new Set<string>(ROLES.map((r) => r.id));

/** Emails that are always Super Admins (the workspace owner). Idempotently enforced. */
export const KNOWN_SUPER_ADMIN_EMAILS = ["dan@gitwork.co.uk"];

const asJson = (v: unknown) => v as unknown as Prisma.InputJsonValue;

/**
 * The matrix as stored: with the permission ids this business has already been given (§467), so
 * unticking one for every role isn't mistaken for an id that has never been seen.
 */
const matrixJson = (matrix: RoleMatrix) => asJson({ ...matrix, _known: ALL_PERMISSION_IDS });

// ── Matrix get/set ─────────────────────────────────────────────────────────────
export async function getRoleMatrix(workspaceId: string): Promise<RoleMatrix> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { rolePermissions: true },
  });
  return normalizeMatrix(ws?.rolePermissions);
}

/** The business's own role names and custom roles (§379, src/lib/roles.ts). */
export async function getRoleSettings(workspaceId: string): Promise<RoleSettings> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { roleSettings: true },
  });
  return normalizeRoleSettings(ws?.roleSettings);
}

/** Persist a new matrix and recompute every member's cached permissions. */
export async function setRoleMatrix(workspaceId: string, matrix: RoleMatrix): Promise<RoleMatrix> {
  const normalized = normalizeMatrix(matrix);
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { rolePermissions: matrixJson(normalized) },
  });
  await recomputeAllMembers(workspaceId, normalized);
  return normalized;
}

// ── Recompute the cached effective list ──────────────────────────────────────────
export async function recomputeMember(memberId: string, matrix?: RoleMatrix): Promise<string[]> {
  const member = await prisma.workspaceMember.findUnique({
    where: { id: memberId },
    select: {
      role: true,
      customRole: true,
      workspaceId: true,
      permissionOverrides: true,
      workspace: { select: { roleSettings: true } },
    },
  });
  if (!member) return [];
  const m = matrix ?? (await getRoleMatrix(member.workspaceId));
  const resolved = resolveEffectivePermissions(
    member.role,
    m,
    normalizeOverrides(member.permissionOverrides),
    customRoleBase(normalizeRoleSettings(member.workspace.roleSettings), member.customRole),
  );
  await prisma.workspaceMember.update({
    where: { id: memberId },
    data: { permissions: asJson(resolved) },
  });
  return resolved;
}

export async function recomputeAllMembers(workspaceId: string, matrix?: RoleMatrix): Promise<void> {
  const m = matrix ?? (await getRoleMatrix(workspaceId));
  const roleSettings = await getRoleSettings(workspaceId);
  // includes-archived: this refreshes a CACHE, not a roster. Keeping archived members'
  // cached permissions current means Restore hands back the right set; it grants nothing,
  // because access is refused at the gate, not by this column.
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { id: true, role: true, customRole: true, permissionOverrides: true },
  });
  await Promise.all(
    members.map((member) =>
      prisma.workspaceMember.update({
        where: { id: member.id },
        data: {
          permissions: asJson(
            resolveEffectivePermissions(
              member.role,
              m,
              normalizeOverrides(member.permissionOverrides),
              customRoleBase(roleSettings, member.customRole),
            ),
          ),
        },
      }),
    ),
  );
}

// ── Migration (idempotent, called from ensureBaseRecords) ─────────────────────────
/**
 * Brings an existing workspace onto the role-matrix model without changing anyone's
 * effective access. Runs on boot (memoised by ensureBaseRecords):
 *   1. Always: ensure known super-admin emails carry the SUPER_ADMIN role.
 *   2. Once (when the matrix has never been seeded): seed DEFAULT_ROLE_PERMISSIONS and
 *      give every member a permissionOverrides delta so their resolved permissions
 *      exactly equal what they had before — admins keep their old role-bypass (ALL),
 *      staff keep their explicit array. Dan then edits the matrix to apply new policy.
 */
export async function migratePermissionModel(workspaceId: string): Promise<void> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { rolePermissions: true },
  });
  if (!ws) return;

  await promoteKnownSuperAdmins(workspaceId);

  if (ws.rolePermissions == null) {
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { rolePermissions: matrixJson(DEFAULT_ROLE_PERMISSIONS) },
    });
    await freezeExistingMembers(workspaceId);
  } else {
    // Matrix already seeded — fold in any permission ids added to the catalog since
    // (e.g. a new Settings sub-section) so they get their default-role grants.
    await reconcileNewPermissions(workspaceId, ws.rolePermissions);
  }
}

/**
 * When new permission ids are introduced in the catalog after a workspace's matrix was
 * seeded, grant them to roles per DEFAULT_ROLE_PERMISSIONS so the new capability behaves
 * like it always existed (e.g. new Settings sections default to ADMIN-only). An id is
 * "new" only if it isn't in the stored `_known` list, so a Super Admin's intentional removals
 * are never silently re-added. A matrix saved before `_known` existed falls back once to "in no
 * role's array", which can't tell a removal from a new id (§467).
 */
async function reconcileNewPermissions(workspaceId: string, stored: unknown): Promise<void> {
  const matrix = normalizeMatrix(stored);
  const known = (stored as { _known?: unknown } | null)?._known;
  const seen = new Set<unknown>(Array.isArray(known) ? known : [...matrix.ADMIN, ...matrix.STAFF, ...matrix.DEVELOPER]);
  const newIds = ALL_PERMISSION_IDS.filter((id) => !seen.has(id));
  if (newIds.length === 0) {
    if (!Array.isArray(known)) await prisma.workspace.update({ where: { id: workspaceId }, data: { rolePermissions: matrixJson(matrix) } });
    return;
  }

  for (const role of ["ADMIN", "STAFF", "DEVELOPER"] as ConfigurableRoleId[]) {
    for (const id of newIds) {
      if (DEFAULT_ROLE_PERMISSIONS[role].includes(id)) matrix[role].push(id);
    }
  }
  // A custom role gets a new id when its level's default has it (§379), by the same rule.
  const settings = await getRoleSettings(workspaceId);
  const custom = settings.custom.map((c) => {
    const add = newIds.filter((id) => DEFAULT_ROLE_PERMISSIONS[c.level].includes(id));
    return add.length ? { ...c, permissions: cleanRolePermissions([...c.permissions, ...add]) } : c;
  });
  const customChanged = custom.some((c, i) => c !== settings.custom[i]);
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: {
      rolePermissions: matrixJson(matrix),
      ...(customChanged ? { roleSettings: asJson({ ...settings, custom }) } : {}),
    },
  });
  await recomputeAllMembers(workspaceId, matrix);
}

async function promoteKnownSuperAdmins(workspaceId: string): Promise<void> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, user: { email: { in: KNOWN_SUPER_ADMIN_EMAILS } }, ...ACTIVE_MEMBER },
    select: { id: true, role: true },
  });
  for (const member of members) {
    if (member.role !== "SUPER_ADMIN") {
      await prisma.workspaceMember.update({
        where: { id: member.id },
        data: { role: "SUPER_ADMIN" },
      });
      await recomputeMember(member.id);
    }
  }
}

/** Map an old-model member to the permission set they effectively had. */
function legacyEffective(role: string, permissionsJson: unknown): string[] {
  // Old model: ADMIN (and any super admin) bypassed every check → effectively ALL.
  if (role === "ADMIN" || isSuperAdmin(role)) return [...ALL_PERMISSION_IDS];
  const arr = Array.isArray(permissionsJson)
    ? (permissionsJson as unknown[]).filter((x): x is string => typeof x === "string")
    : [];
  const expanded = new Set<string>();
  for (const id of arr) {
    const alias = LEGACY_PERMISSION_ALIASES[id];
    if (alias) alias.forEach((a) => expanded.add(a));
    else expanded.add(id);
  }
  return ALL_PERMISSION_IDS.filter((id) => expanded.has(id));
}

async function freezeExistingMembers(workspaceId: string): Promise<void> {
  const matrix = DEFAULT_ROLE_PERMISSIONS;
  // includes-archived: a one-time data migration over every row that exists.
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { id: true, role: true, permissions: true },
  });

  for (const member of members) {
    const role = KNOWN_ROLES.has(member.role) ? member.role : "STAFF";
    const overrides = deltaOverrides(role, legacyEffective(role, member.permissions), matrix);
    const resolved = resolveEffectivePermissions(role, matrix, overrides);
    await prisma.workspaceMember.update({
      where: { id: member.id },
      data: {
        ...(role !== member.role ? { role } : {}),
        permissionOverrides: asJson(overrides),
        permissions: asJson(resolved),
      },
    });
  }
}

/** Overrides that make resolveEffectivePermissions(role, matrix, …) equal `target`. */
function deltaOverrides(role: string, target: string[], matrix: RoleMatrix): PermissionOverrides {
  if (isSuperAdmin(role)) return { grant: [], revoke: [] };
  const base = new Set(matrix[role as ConfigurableRoleId] ?? []);
  const want = new Set(target.filter(isValidPermissionId));
  const grant = [...want].filter((id) => !base.has(id));
  const revoke = [...base].filter((id) => !want.has(id));
  return { grant, revoke };
}
