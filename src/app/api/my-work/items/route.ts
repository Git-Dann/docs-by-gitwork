import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createMyWorkItem } from "@/server/my-work";
import { myWorkItemCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST — add an item to the caller's own My work (§282). */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const body = myWorkItemCreateSchema.parse(await req.json());
    return apiOk({ item: await createMyWorkItem(user, body) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
