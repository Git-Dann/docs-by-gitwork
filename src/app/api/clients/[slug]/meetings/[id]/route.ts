import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import {
  addMeetingDecision,
  getMeeting,
  linkActionItemTask,
  reassignMeetingClient,
  removeMeetingDecision,
  setActionItemDone,
} from "@/server/meetings";
import { filedRecordingSound } from "@/server/recordings";
import { meetingUpdateSchema } from "@/server/validators";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { assertClientAccess, assertClientAccessBySlug } from "@/server/client-assignments";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ slug: string; id: string }> };

/**
 * Is this meeting filed under the client in the path? Access is checked against the path's client,
 * so a meeting (or action item) anywhere else is "not found" here, however its id was learnt (§220).
 */
async function meetingOnClient(workspaceId: string, slug: string, id: string): Promise<boolean> {
  const client = await prisma.workspaceClient.findUnique({
    where: { workspaceId_slug: { workspaceId, slug } },
    select: { id: true },
  });
  if (!client) return false;
  const meeting = await prisma.meeting.findFirst({ where: { id, workspaceId, clientId: client.id }, select: { id: true } });
  return meeting !== null;
}

/** GET /api/clients/{slug}/meetings/{id} — full meeting incl. transcript + notes. */
export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const workspaceId = await workspaceIdForRequest(req);
    const { slug, id } = await context.params;
    const user = await getEffectiveUserOrNull(req);
    await assertClientAccessBySlug(user, slug);
    if (!(await meetingOnClient(workspaceId, slug, id))) return apiError("Meeting not found", 404);
    const meeting = await getMeeting(workspaceId, id);
    if (!meeting) return apiError("Meeting not found", 404);
    return apiOk({ meeting, recording: await filedRecordingSound(user, meeting) });
  } catch (error) {
    return fromError(error);
  }
}

/**
 * PATCH /api/clients/{slug}/meetings/{id}
 *   { actionItemId, done }  → toggle an action item
 *   { clientId }            → re-attribute the meeting to a client (or null)
 *   { decisionText }        → add a manual decision bullet
 *   { removeDecisionIndex } → remove one decision bullet
 */
export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const workspaceId = await workspaceIdForRequest(req);
    const { slug, id } = await context.params;
    const user = await getEffectiveUserOrNull(req);
    await assertClientAccessBySlug(user, slug);
    if (!(await meetingOnClient(workspaceId, slug, id))) return apiError("Meeting not found", 404);
    const body = meetingUpdateSchema.parse(await req.json());

    // An action item is this meeting's, never another one's.
    if (body.actionItemId !== undefined) {
      const item = await prisma.meetingActionItem.findFirst({ where: { id: body.actionItemId, meetingId: id }, select: { id: true } });
      if (!item) return apiError("Action item not found", 404);
    }

    if (body.actionItemId !== undefined && body.done !== undefined) {
      const updated = await setActionItemDone(workspaceId, body.actionItemId, body.done);
      if (!updated) return apiError("Action item not found", 404);
    }

    if (body.actionItemId !== undefined && body.taskId !== undefined) {
      const updated = await linkActionItemTask(workspaceId, body.actionItemId, body.taskId);
      if (!updated) return apiError("Action item not found", 404);
    }

    if (body.clientId !== undefined) {
      // Moving it to a client you can't see would hand that client's page your notes, and you
      // couldn't see it afterwards either. Moving it to no client needs nothing more.
      if (body.clientId !== null) await assertClientAccess(user, body.clientId);
      const updated = await reassignMeetingClient(workspaceId, id, body.clientId, user?.id ?? null);
      if (!updated) return apiError("Meeting not found", 404);
    }

    if (body.decisionText !== undefined) {
      const updated = await addMeetingDecision(workspaceId, id, body.decisionText);
      if (!updated) return apiError("Meeting not found", 404);
    }

    if (body.removeDecisionIndex !== undefined) {
      const updated = await removeMeetingDecision(workspaceId, id, body.removeDecisionIndex);
      if (!updated) return apiError("Meeting decision not found", 404);
    }

    const meeting = await getMeeting(workspaceId, id);
    if (!meeting) return apiError("Meeting not found", 404);
    return apiOk({ meeting });
  } catch (error) {
    return fromError(error);
  }
}
