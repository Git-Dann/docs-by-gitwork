import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createPost } from "@/server/social";
import { socialPostCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST — keep a draft in someone's Social planner (§444). */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const { for: forId, ...post } = socialPostCreateSchema.parse(await req.json());
    return apiOk({ post: await createPost(user, forId, post) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
