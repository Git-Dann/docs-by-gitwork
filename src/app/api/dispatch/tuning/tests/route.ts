import { apiOk, fromError } from "@/lib/api-response";
import { assertSuperAdmin, requireAuthedUser } from "@/server/auth/effective-user";
import { createTest, listTests } from "@/server/dispatch/tuning-config";
import { testSchema } from "@/lib/dispatch/tuning-config";

export const dynamic = "force-dynamic";


/** GET — the test questions and their last results (§305). */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    return apiOk({ tests: await listTests(user.workspaceId) });
  } catch (err) {
    return fromError(err);
  }
}

/** POST { question, clientId?, mustInclude?, mustNotInclude? } */
export async function POST(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    assertSuperAdmin(user);
    return apiOk({ test: await createTest(user, testSchema.parse(await req.json())) });
  } catch (err) {
    return fromError(err);
  }
}
