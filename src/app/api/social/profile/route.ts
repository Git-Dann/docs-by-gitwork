import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { saveProfile } from "@/server/social";
import { socialProfileSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PUT — what the writer knows about someone and may say for them (§444). */
export async function PUT(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const { for: forId, ...profile } = socialProfileSchema.parse(await req.json());
    return apiOk({ profile: await saveProfile(user, forId, profile) });
  } catch (e) {
    return fromError(e);
  }
}
