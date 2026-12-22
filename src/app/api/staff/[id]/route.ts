/**
 * GET   /api/staff/[id] — a person's profile (src/server/hr/profile.ts): the directory tier,
 *       plus the employment tier when the viewer may see it. Personal details are a separate,
 *       logged request (./personal).
 * PATCH /api/staff/[id] — a Staff record's directory details (job title, department, type,
 *       start, manager, preferred name, pronouns). `code.manage` or HR (`hr.manage`, §402); the
 *       developer switch and removing a GitHub handle are `code.manage` only.
 * DELETE /api/staff/[id] — delete a record made by mistake. Refused for anyone with
 *       history (a login, placements, developer reviews): archive them instead.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { ForbiddenError, assertCan, canEditStaffDirectory, canManageCode, requireAuthedUser } from "@/server/auth/effective-user";
import { assertMayAppointManager, updateStaffDetails } from "@/server/staff";
import { deleteRecord, getStaffProfile } from "@/server/hr/profile";
import { recordAuditEntry } from "@/server/audit-log";
import { EMPLOYMENT_TYPES } from "@/lib/staff";

export const dynamic = "force-dynamic";

const updateSchema = z
  .object({
    preferredName: z.string().max(200).nullable().optional(),
    pronouns: z.string().max(100).nullable().optional(),
    jobTitle: z.string().max(200).nullable().optional(),
    department: z.string().max(200).nullable().optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional(),
    startDate: z.string().max(20).nullable().optional(),
    managerRecordId: z.string().max(64).nullable().optional(),
    isDeveloper: z.boolean().optional(),
    removeGithubHandle: z.literal(true).optional(),
  })
  .strict();

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { id } = await params;
    return apiOk(await getStaffProfile(user, id));
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    assertCan(user, canEditStaffDirectory, "edit staff details");
    const { id } = await params;
    const input = updateSchema.parse(await request.json());
    if (!canManageCode(user)) {
      // HR without `code.manage` (§402): the details, not the developer side. The form sends
      // the developer switch unchanged with every save, so it's dropped rather than refused.
      if (input.removeGithubHandle) throw new ForbiddenError("Removing a GitHub handle needs Edit staff records");
      delete input.isDeveloper;
    }
    await assertMayAppointManager(user, input.managerRecordId, id);
    await updateStaffDetails(user.workspaceId, id, input);
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { id } = await params;
    const { name } = await deleteRecord(user, id);
    await recordAuditEntry({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: "staff.record.deleted",
      target: `staff:${id}`,
      metadata: { name },
    });
    return apiOk({ ok: true });
  } catch (error) {
    return fromError(error);
  }
}
