// PATCH  /api/backstage/commitments/lists/[id]  → rename, recolour, move
// DELETE /api/backstage/commitments/lists/[id]  → remove it and take its to-dos out of it
// Another person's list id is a 404. Since §370 these are My work's lists: deleting one deletes
// it in My work too (its to-dos stay, with no list), and the response is still `{ archived: true }`.
import { apiOk, fromError } from "@/lib/api-response";
import { commitmentsUser } from "@/server/commitments-route";
import { archiveCommitmentList, updateCommitmentList } from "@/server/commitment-lists";
import { carryOverCommitmentTodos, deleteMacList, updateMacList, usesMyWork } from "@/server/my-work";
import { commitmentListUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await commitmentsUser(req);
    const { id } = await params;
    const body = commitmentListUpdateSchema.parse(await req.json());
    if (!usesMyWork(user)) return apiOk({ list: await updateCommitmentList(user, id, body) });
    await carryOverCommitmentTodos(user);
    return apiOk({ list: await updateMacList(user, id, body) });
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await commitmentsUser(req);
    const { id } = await params;
    if (!usesMyWork(user)) await archiveCommitmentList(user, id);
    else {
      await carryOverCommitmentTodos(user);
      await deleteMacList(user, id);
    }
    return apiOk({ archived: true });
  } catch (e) {
    return fromError(e);
  }
}
