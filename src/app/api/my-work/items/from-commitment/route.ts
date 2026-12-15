import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createMyWorkItemFromCommitment } from "@/server/my-work";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ commitmentId: z.string().min(1).max(64) });

/**
 * POST — accept one of the caller's own commitment suggestions into My work (§360). The
 * commitment is marked done, noting where it went; the to-do keeps the quote and the link.
 */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const { commitmentId } = bodySchema.parse(await req.json());
    return apiOk({ item: await createMyWorkItemFromCommitment(user, commitmentId) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
