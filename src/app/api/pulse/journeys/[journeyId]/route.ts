import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { updateJourneySchema } from "@/server/pulse-journeys/schema";
import { deleteJourney, getJourney, journeyScope, updateJourney } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ journeyId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    return apiOk({ journey: await getJourney(await journeyScope(await getEffectiveUserOrNull(request)), (await params).journeyId) });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "change Pulse journeys");
    const input = updateJourneySchema.parse(await request.json());
    return apiOk({ journey: await updateJourney(await journeyScope(user), (await params).journeyId, input) });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "delete Pulse journeys");
    await deleteJourney(await journeyScope(user), (await params).journeyId);
    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
