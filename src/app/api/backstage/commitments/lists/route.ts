// GET  /api/backstage/commitments/lists  → the signed-in person's lists (not archived), in order
// POST /api/backstage/commitments/lists  → make one. Private to the caller, like Commitments.
// Since §370 these are My work's lists, with the Mac's colour, symbol and area kept on them.
import { apiOk, fromError } from "@/lib/api-response";
import { commitmentsUser } from "@/server/commitments-route";
import { createCommitmentList, listCommitmentLists } from "@/server/commitment-lists";
import { carryOverCommitmentTodos, createMacList, listMacLists, usesMyWork } from "@/server/my-work";
import { commitmentListCreateSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await commitmentsUser(req);
    if (!usesMyWork(user)) return apiOk({ lists: await listCommitmentLists(user) });
    await carryOverCommitmentTodos(user);
    return apiOk({ lists: await listMacLists(user) });
  } catch (e) {
    return fromError(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await commitmentsUser(req);
    const body = commitmentListCreateSchema.parse(await req.json());
    if (!usesMyWork(user)) return apiOk({ list: await createCommitmentList(user, body) }, { status: 201 });
    await carryOverCommitmentTodos(user);
    return apiOk({ list: await createMacList(user, body) }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
