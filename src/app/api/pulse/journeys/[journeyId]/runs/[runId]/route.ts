import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getRun, journeyScope } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ journeyId: string; runId: string }> }) {
  try {
    const { journeyId, runId } = await params;
    return apiOk({ run: await getRun(await journeyScope(await getEffectiveUserOrNull(request)), journeyId, runId) });
  } catch (error) {
    return fromError(error);
  }
}
