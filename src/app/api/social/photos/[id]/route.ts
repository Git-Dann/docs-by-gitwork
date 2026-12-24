import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { deletePhoto, readPhoto } from "@/server/social";

export const dynamic = "force-dynamic";

/** GET — the photo itself. Only its owner and Super Admins (§444). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    const photo = await readPhoto(user, id);
    return new Response(new Uint8Array(photo.data), {
      headers: { "content-type": photo.mime, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { id } = await params;
    await deletePhoto(user, id);
    return apiOk({ ok: true });
  } catch (e) {
    return fromError(e);
  }
}
