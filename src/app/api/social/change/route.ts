import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { changePost } from "@/server/social-writer";
import { socialChangeSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST — change a post's words as asked, or suggest another picture for it (§451). Nothing is saved. */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const { for: forId, ...input } = socialChangeSchema.parse(await req.json());
    return apiOk(await changePost(user, { ...input, forId }));
  } catch (e) {
    return fromError(e);
  }
}
