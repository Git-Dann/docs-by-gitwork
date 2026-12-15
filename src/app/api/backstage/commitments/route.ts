// GET  /api/backstage/commitments  → the signed-in person's commitments, settings and lists
// POST /api/backstage/commitments  → add one by hand
// Used by Backstage → Commitments and by Foundry for Mac (mobile JWT). Private to the caller.
//
// Since §370 the to-dos are My work: a to-do added here is a My work item, and the list is My
// work's to-dos plus the suggestions Commitments still holds, in the same shape as before
// (docs/commitments.md). A guest keeps Commitments' own tables (`usesMyWork`).
import { apiOk, fromError } from "@/lib/api-response";
import { commitmentsUser } from "@/server/commitments-route";
import { createCommitment, getCommitmentSettings, listCommitments } from "@/server/commitments";
import { listCommitmentLists } from "@/server/commitment-lists";
import { carryOverCommitmentTodos, createMacTodo, listMacLists, listMacTodos, usesMyWork } from "@/server/my-work";
import { mergeCommitments } from "@/lib/my-work/mac-todo";
import { commitmentCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await commitmentsUser(req);
    if (!usesMyWork(user)) {
      const [commitments, settings, lists] = await Promise.all([
        listCommitments(user),
        getCommitmentSettings(user),
        listCommitmentLists(user),
      ]);
      return apiOk({ commitments, settings, lists });
    }
    await carryOverCommitmentTodos(user);
    const [suggestions, todos, settings, lists] = await Promise.all([
      listCommitments(user),
      listMacTodos(user),
      getCommitmentSettings(user),
      listMacLists(user),
    ]);
    return apiOk({ commitments: mergeCommitments(suggestions, todos), settings, lists });
  } catch (e) {
    return fromError(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await commitmentsUser(req);
    const body = commitmentCreateSchema.parse(await req.json());
    if (!usesMyWork(user)) return apiOk({ commitment: await createCommitment(user, body) }, { status: 201 });
    await carryOverCommitmentTodos(user);
    return apiOk({ commitment: await createMacTodo(user, body) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
