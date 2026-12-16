/**
 * GET  /api/roles → the business's roles: built-ins under their own names, then its custom
 *                  roles, each with how many people hold it (§379). Anyone inside the business
 *                  may read the names (they appear on every team list); only Admins and up see
 *                  what a custom role grants, archived roles and each role's dashboard (§381).
 * POST /api/roles → add a role of the business's own. Super Admins only, audit-logged.
 *
 * ⚠️ The caller's role is read from the DATABASE (requireAuthedUser), never the token.
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { createCustomRole, listRolesForWorkspace } from "@/server/roles";
import { getRoleDashboards } from "@/server/role-dashboards";
import { recordAuditEntry } from "@/server/audit-log";
import { ROLE_LEVELS } from "@/lib/roles";
import { isAtLeast, isExternalRole } from "@/types/auth";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  label: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  level: z.enum(ROLE_LEVELS),
  permissions: z.array(z.string()).max(300).default([]),
});

export async function GET(request: Request) {
  try {
    const user = await requireAuthedUser(request);
    if (isExternalRole(user.role)) return apiError("Forbidden", 403);
    const admin = isAtLeast(user.role, "ADMIN");
    const { roles } = await listRolesForWorkspace(user.workspaceId, { includeArchived: admin });
    // Each role's HQ dashboard (§381), for Admins: the editor, and a preview drawing HQ as
    // that role would see it. Null for a role on Foundry's default.
    const dashboards = admin ? await getRoleDashboards(user.workspaceId) : undefined;
    return apiOk({
      ...(dashboards ? { dashboards } : {}),
      roles: admin
        ? roles
        : roles.map((r) => ({
            key: r.key,
            label: r.label,
            description: r.description,
            level: r.level,
            builtIn: r.builtIn,
            archived: r.archived,
          })),
    });
  } catch (e) {
    return fromError(e);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAuthedUser(request);
    assertSuperAdmin(actor);
    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);

    const role = await createCustomRole(actor.workspaceId, parsed.data);
    await recordAuditEntry({
      workspaceId: actor.workspaceId,
      actorId: actor.id,
      action: "roles.custom.created",
      target: `role:${role.key}`,
      after: role,
    });
    return apiOk({ role }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
