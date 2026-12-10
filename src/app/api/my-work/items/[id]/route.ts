import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deleteMyWorkItem, updateMyWorkItem } from "@/server/my-work";
import { myWorkItemUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH — change one of the caller's own items. Someone else's id is a 404 (§282). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    const body = myWorkItemUpdateSchema.parse(await req.json());
    return apiOk({ item: await updateMyWorkItem(user, id, body) });
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    await deleteMyWorkItem(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
