// PATCH  /api/backstage/commitments/[id]  → edit, accept, complete, snooze, dismiss, reopen
//        → { commitment, next }: `next` is the new occurrence when a repeating to-do is completed
// DELETE /api/backstage/commitments/[id]  → delete one typed by hand (suggestions are dismissed)
//
// Since §370 a to-do is a My work item with the same id: it's edited there. Accepting a
// suggestion (state open, or straight to done) makes it one. A suggestion otherwise stays in
// Commitments, and a guest keeps Commitments' own tables.
import { apiOk, fromError } from "@/lib/api-response";
import { commitmentsUser } from "@/server/commitments-route";
import { deleteCommitment, updateCommitment } from "@/server/commitments";
import {
  acceptCommitmentAsMacTodo,
  carryOverCommitmentTodos,
  deleteMacTodo,
  myMacTodoIds,
  updateMacTodo,
  usesMyWork,
} from "@/server/my-work";
import { commitmentUpdateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await commitmentsUser(req);
    const { id } = await params;
    const body = commitmentUpdateSchema.parse(await req.json());
    if (usesMyWork(user)) {
      await carryOverCommitmentTodos(user);
      if ((await myMacTodoIds(user, [id])).has(id)) return apiOk(await updateMacTodo(user, id, body));
      if (body.state === "open" || body.state === "done") {
        const accepted = await acceptCommitmentAsMacTodo(user, id, body);
        if (accepted) return apiOk(accepted);
      }
    }
    return apiOk(await updateCommitment(user, id, body));
  } catch (e) {
    return fromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await commitmentsUser(req);
    const { id } = await params;
    if (usesMyWork(user)) {
      await carryOverCommitmentTodos(user);
      if ((await myMacTodoIds(user, [id])).has(id)) {
        await deleteMacTodo(user, id);
        return apiOk({ deleted: true });
      }
    }
    await deleteCommitment(user, id);
    return apiOk({ deleted: true });
  } catch (e) {
    return fromError(e);
  }
}
