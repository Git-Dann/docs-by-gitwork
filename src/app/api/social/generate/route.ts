import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { writePost } from "@/server/social-writer";
import { socialWriteSchema } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST — write one post and the words for its image (§444). Nothing is saved: it goes back as a draft. */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const { for: forId, ...input } = socialWriteSchema.parse(await req.json());
    return apiOk({ post: await writePost(user, { ...input, forId }) });
  } catch (e) {
    return fromError(e);
  }
}
