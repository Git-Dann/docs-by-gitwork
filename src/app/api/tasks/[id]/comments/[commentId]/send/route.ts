/** Try again with a note that didn't reach the client's tool (CLAUDE.md §483). */
import { apiOk } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { resendNote } from "@/server/integrations/comment-send";
import { integrationFailure } from "@/server/integrations/failure";
import { getTask } from "@/server/tasks";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request, { params }: { params: Promise<{ id: string; commentId: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id, commentId } = await params;
    await resendNote(user, id, commentId);
    return apiOk((await getTask(user, id)).comments.find((c) => c.id === commentId) ?? null);
  } catch (err) {
    return integrationFailure(err);
  }
}
