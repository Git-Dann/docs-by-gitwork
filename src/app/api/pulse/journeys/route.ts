import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { createJourneySchema } from "@/server/pulse-journeys/schema";
import { createJourney, journeyScope, listJourneys, listJourneysForScan } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";

/** GET ?project=<slug> or ?scanId=<id>: the journeys of one project the caller can see. */
export async function GET(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    const scanId = request.nextUrl.searchParams.get("scanId");
    if (scanId) return apiOk(await listJourneysForScan(request, await journeyScope(user), scanId));
    const project = request.nextUrl.searchParams.get("project");
    if (!project) return apiError("Say which project.", 400);
    return apiOk(await listJourneys(await journeyScope(user), project));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "create Pulse journeys");
    const input = createJourneySchema.parse(await request.json());
    return apiOk({ journey: await createJourney(await journeyScope(user), input) }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
