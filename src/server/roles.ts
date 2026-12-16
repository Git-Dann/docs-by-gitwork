/**
 * Managing a business's roles (§379): rename a built-in role, add a role of its own, change
 * what it may do, archive it. The shape and every pure rule live in src/lib/roles.ts; this
 * file reads and writes `Workspace.roleSettings` and keeps members' cached permissions in step.
 *
 * Super Admins only, checked by the route (`/api/roles`), and every change is audit-logged
 * there. Nothing here changes a stored role id: renaming STAFF to "HR" changes what it is
 * called, never what `WorkspaceMember.role` holds.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { getRoleSettings, recomputeAllMembers } from "@/server/permissions";
import {
  CUSTOM_ROLE_LIMIT,
  EMPTY_ROLE_SETTINGS,
  memberRoleLabel,
  normalizeRoleSettings,
  ROLE_DESCRIPTION_MAX,
  ROLE_LABEL_MAX,
  cleanRolePermissions,
  isBuiltInRoleId,
  isRoleLabelFree,
  listWorkspaceRoles,
  makeCustomRoleKey,
  type CustomRoleDef,
  type RoleLevel,
  type RoleSettings,
  type WorkspaceRole,
} from "@/lib/roles";

class RoleError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const asJson = (v: unknown) => v as unknown as Prisma.InputJsonValue;

async function save(workspaceId: string, settings: RoleSettings): Promise<void> {
  await prisma.workspace.update({ where: { id: workspaceId }, data: { roleSettings: asJson(settings) } });
}

function cleanLabel(label: string): string {
  const out = label.trim().replace(/\s+/g, " ");
  if (!out) throw new RoleError("Give the role a name.");
  if (out.length > ROLE_LABEL_MAX) throw new RoleError(`Keep the name to ${ROLE_LABEL_MAX} characters.`);
  return out;
}

const cleanDescription = (d: string | undefined): string => (d ?? "").trim().slice(0, ROLE_DESCRIPTION_MAX);

/** How many ACTIVE members hold each role key (a built-in id, or a custom key). */
export async function countMembersByRole(workspaceId: string): Promise<Record<string, number>> {
  const rows = await prisma.workspaceMember.groupBy({
    by: ["role", "customRole"],
    where: { workspaceId, ...ACTIVE_MEMBER },
    _count: { _all: true },
  });
  const out: Record<string, number> = {};
  for (const r of rows) {
    const key = r.customRole || r.role;
    out[key] = (out[key] ?? 0) + r._count._all;
  }
  return out;
}

export async function listRolesForWorkspace(
  workspaceId: string,
  opts: { includeArchived?: boolean } = {},
): Promise<{ roles: (WorkspaceRole & { members: number })[] }> {
  const [settings, counts] = await Promise.all([getRoleSettings(workspaceId), countMembersByRole(workspaceId)]);
  return {
    roles: listWorkspaceRoles(settings, opts).map((r) => ({ ...r, members: counts[r.key] ?? 0 })),
  };
}

/**
 * Rename or re-describe a built-in role. An empty name puts Foundry's own name back.
 * The stored id never changes, so nobody's access does either.
 */
export async function renameBuiltInRole(
  workspaceId: string,
  id: string,
  input: { label?: string; description?: string },
): Promise<RoleSettings> {
  if (!isBuiltInRoleId(id)) throw new RoleError("Unknown role.", 404);
  const settings = await getRoleSettings(workspaceId);
  const current = settings.labels[id] ?? {};
  const next = { ...current };
  if (input.label !== undefined) {
    const trimmed = input.label.trim();
    if (trimmed) {
      const label = cleanLabel(trimmed);
      if (!isRoleLabelFree(settings, label, id)) throw new RoleError(`Another role is already called "${label}".`);
      next.label = label;
    } else delete next.label;
  }
  if (input.description !== undefined) {
    const d = cleanDescription(input.description);
    if (d) next.description = d;
    else delete next.description;
  }
  const labels = { ...settings.labels };
  if (next.label || next.description) labels[id] = next;
  else delete labels[id];
  const saved = { ...settings, labels };
  await save(workspaceId, saved);
  return saved;
}

export async function createCustomRole(
  workspaceId: string,
  input: { label: string; description?: string; level: RoleLevel; permissions: readonly string[] },
): Promise<CustomRoleDef> {
  const settings = await getRoleSettings(workspaceId);
  if (settings.custom.filter((c) => !c.archivedAt).length >= CUSTOM_ROLE_LIMIT) {
    throw new RoleError(`A business can have up to ${CUSTOM_ROLE_LIMIT} roles of its own. Archive one first.`);
  }
  const label = cleanLabel(input.label);
  if (!isRoleLabelFree(settings, label)) throw new RoleError(`Another role is already called "${label}".`);
  const def: CustomRoleDef = {
    key: makeCustomRoleKey(label, settings.custom.map((c) => c.key)),
    label,
    description: cleanDescription(input.description),
    level: input.level,
    permissions: cleanRolePermissions([...input.permissions]),
    createdAt: new Date().toISOString(),
    archivedAt: null,
  };
  await save(workspaceId, { ...settings, custom: [...settings.custom, def] });
  return def;
}

/**
 * Change a custom role's name, description, permissions, or archive / restore it. Its level
 * is fixed once made: moving it would change the rank of everyone holding it, which is a
 * decision about each person, not about the role. Make a new role on the other level instead.
 */
export async function updateCustomRole(
  workspaceId: string,
  key: string,
  input: { label?: string; description?: string; permissions?: readonly string[]; archived?: boolean },
): Promise<{ before: CustomRoleDef; after: CustomRoleDef }> {
  const settings = await getRoleSettings(workspaceId);
  const before = settings.custom.find((c) => c.key === key);
  if (!before) throw new RoleError("Unknown role.", 404);
  const after: CustomRoleDef = { ...before };

  if (input.archived === true && !before.archivedAt) {
    const held = (await countMembersByRole(workspaceId))[key] ?? 0;
    if (held > 0) {
      throw new RoleError(
        `${held} ${held === 1 ? "person has" : "people have"} this role. Move them to another role first.`,
      );
    }
    after.archivedAt = new Date().toISOString();
  } else if (input.archived === false && before.archivedAt) {
    if (settings.custom.filter((c) => !c.archivedAt).length >= CUSTOM_ROLE_LIMIT) {
      throw new RoleError(`A business can have up to ${CUSTOM_ROLE_LIMIT} roles of its own. Archive one first.`);
    }
    if (!isRoleLabelFree(settings, before.label, key)) {
      throw new RoleError(`Another role is now called "${before.label}". Rename one of them first.`);
    }
    after.archivedAt = null;
  }
  if (input.label !== undefined) {
    const label = cleanLabel(input.label);
    if (!isRoleLabelFree(settings, label, key)) throw new RoleError(`Another role is already called "${label}".`);
    after.label = label;
  }
  if (input.description !== undefined) after.description = cleanDescription(input.description);
  if (input.permissions !== undefined) after.permissions = cleanRolePermissions([...input.permissions]);

  await save(workspaceId, { ...settings, custom: settings.custom.map((c) => (c.key === key ? after : c)) });
  // Only a change to what the role grants (or whether it exists) moves anyone's access.
  const permsChanged = before.permissions.join() !== after.permissions.join();
  if (permsChanged || !!before.archivedAt !== !!after.archivedAt) await recomputeAllMembers(workspaceId);
  return { before, after };
}

/**
 * What a member's role is called in their business, for words written about them (Dispatch's
 * context, emails). One small read; falls back to Foundry's own name if anything is missing.
 */
export async function roleLabelForMember(user: { role: string; membershipId?: string | null }): Promise<string> {
  const fallback = memberRoleLabel(EMPTY_ROLE_SETTINGS, user.role);
  if (!user.membershipId) return fallback;
  try {
    const member = await prisma.workspaceMember.findUnique({
      where: { id: user.membershipId },
      select: { customRole: true, workspace: { select: { roleSettings: true } } },
    });
    return memberRoleLabel(normalizeRoleSettings(member?.workspace.roleSettings), user.role, member?.customRole ?? null);
  } catch {
    // A name is a nicety: never fail what the caller is doing over it.
    return fallback;
  }
}
