// POST /api/backstage/commitments/reorder  { ids: string[] }  → orderKey = position, in one go.
// At most 500 ids, every one the caller's own. Since §370 the ids can be My work to-dos and
// Commitments suggestions together; each keeps its position.
import { apiOk, fromError } from "@/lib/api-response";
import { commitmentsUser } from "@/server/commitments-route";
import { CommitmentError, ownCommitmentIds, reorderCommitments, setCommitmentOrder } from "@/server/commitments";
import { carryOverCommitmentTodos, myMacTodoIds, reorderMacTodos, usesMyWork } from "@/server/my-work";
import { commitmentReorderSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await commitmentsUser(req);
    const { ids } = commitmentReorderSchema.parse(await req.json());
    if (!usesMyWork(user)) {
      await reorderCommitments(user, ids);
      return apiOk({ reordered: ids.length });
    }
    if (new Set(ids).size !== ids.length) throw new CommitmentError("Each to-do can appear in the order once.");
    await carryOverCommitmentTodos(user);
    const [todos, suggestions] = await Promise.all([myMacTodoIds(user, ids), ownCommitmentIds(user, ids)]);
    if (ids.some((id) => !todos.has(id) && !suggestions.has(id))) {
      throw new CommitmentError("Some of those to-dos aren't yours.", 404);
    }
    const order = ids.map((id, orderKey) => ({ id, orderKey }));
    await reorderMacTodos(user, order.filter((o) => todos.has(o.id)));
    await setCommitmentOrder(user, order.filter((o) => !todos.has(o.id)));
    return apiOk({ reordered: ids.length });
  } catch (e) {
    return fromError(e);
  }
}
