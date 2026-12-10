import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deleteMyWorkList, renameMyWorkList } from "@/server/my-work";
import { myWorkListUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH — rename one of the caller's own lists. Someone else's id is a 404 (§282). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    const body = myWorkListUpdateSchema.parse(await req.json());
    return apiOk({ list: await renameMyWorkList(user, id, body.name) });
  } catch (e) {
    return fromError(e);
  }
}

/** DELETE — remove a list. Its items stay, in the Inbox. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    await deleteMyWorkList(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
