import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { retryRecordingSummary } from "@/server/recordings";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST — write the summary of the caller's own recording again, after it failed (§449). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    return apiOk({ recording: await retryRecordingSummary(user, (await params).id) });
  } catch (e) {
    return fromError(e);
  }
}
