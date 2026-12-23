import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { addPhoto, MAX_PHOTO_BYTES } from "@/server/social";

export const dynamic = "force-dynamic";

/** POST — add a photo to a planner (§444). Form data: file, for?. Shrunk in the browser first. */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES + 64 * 1024) return apiError("That photo is too big. Try one under 2MB.", 413);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return apiError("Choose a photo to add.", 400);
    const forId = form.get("for");
    const photo = await addPhoto(user, typeof forId === "string" ? forId : null, file.name, Buffer.from(await file.arrayBuffer()));
    return apiOk({ photo }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
