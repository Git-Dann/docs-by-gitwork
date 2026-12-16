/**
 * PATCH /api/roles/[key] → change one role (§379). Super Admins only, audit-logged.
 *   • A built-in id (ADMIN, STAFF …): { label?, description? }. Renames it in this business;
 *     the stored id, and so everyone's access, is untouched. An empty label restores the default.
 *   • A custom key: { label?, description?, permissions?, archived? }. Archiving is refused
 *     while anyone still holds the role.
 *
 * What a BUILT-IN role may do is still the matrix (PUT /api/roles/permissions).
 */

import { z } from "zod";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { renameBuiltInRole, updateCustomRole } from "@/server/roles";
import { recordAuditEntry } from "@/server/audit-log";
import { isBuiltInRoleId } from "@/lib/roles";

export const dynamic = "force-dynamic";

const builtInSchema = z.object({
  label: z.string().max(80).optional(),
  description: z.string().max(500).optional(),
});

const customSchema = builtInSchema.extend({
  permissions: z.array(z.string()).max(300).optional(),
  archived: z.boolean().optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const actor = await requireAuthedUser(request);
    assertSuperAdmin(actor);
    const { key } = await params;
    const body = await request.json().catch(() => null);

    if (isBuiltInRoleId(key)) {
      const parsed = builtInSchema.safeParse(body);
      if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);
      const saved = await renameBuiltInRole(actor.workspaceId, key, parsed.data);
      await recordAuditEntry({
        workspaceId: actor.workspaceId,
        actorId: actor.id,
        action: "roles.builtin.renamed",
        target: `role:${key}`,
        after: saved.labels[key] ?? null,
      });
      return apiOk({ labels: saved.labels });
    }

    const parsed = customSchema.safeParse(body);
    if (!parsed.success) return apiError(parsed.error.issues.map((i) => i.message).join(", "), 400);
    const { before, after } = await updateCustomRole(actor.workspaceId, key, parsed.data);
    await recordAuditEntry({
      workspaceId: actor.workspaceId,
      actorId: actor.id,
      action: parsed.data.archived === true ? "roles.custom.archived" : "roles.custom.updated",
      target: `role:${key}`,
      before,
      after,
    });
    return apiOk({ role: after });
  } catch (e) {
    return fromError(e);
  }
}
