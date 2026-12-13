import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { deleteTest, updateTest } from "@/server/dispatch/tuning-config";
import { testSchema } from "@/lib/dispatch/tuning-config";

export const dynamic = "force-dynamic";

/** PATCH — change a test question or what its answer must say. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    const test = await updateTest(user.workspaceId, id, testSchema.partial().parse(await req.json()));
    if (!test) return apiError("That test question doesn't exist.", 404);
    return apiOk({ test });
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    const { id } = await params;
    if (!(await deleteTest(user.workspaceId, id))) return apiError("That test question doesn't exist.", 404);
    return apiOk({ deleted: true });
  } catch (err) {
    return fromError(err);
  }
}
