import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createMyWorkList } from "@/server/my-work";
import { myWorkListCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** POST — make a new list in the caller's own My work (§282). */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const body = myWorkListCreateSchema.parse(await req.json());
    return apiOk({ list: await createMyWorkList(user, body.name) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
