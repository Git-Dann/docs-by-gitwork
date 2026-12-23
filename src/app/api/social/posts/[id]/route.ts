import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deletePost, updatePost } from "@/server/social";
import { socialPostUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** PATCH — change a saved post, or mark it posted. A post the caller can't open is a 404 (§444). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    return apiOk({ post: await updatePost(user, id, socialPostUpdateSchema.parse(await req.json())) });
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    await deletePost(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
