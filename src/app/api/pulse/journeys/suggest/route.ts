import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { suggestSchema } from "@/server/pulse-journeys/schema";
import { journeyScope, suggestForProject } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST: open the site in a browser and propose journeys from what is there. Saves nothing. */
export async function POST(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "create Pulse journeys");
    const { project, baseUrl } = suggestSchema.parse(await request.json());
    return apiOk(await suggestForProject(await journeyScope(user), project, baseUrl));
  } catch (error) {
    return fromError(error);
  }
}
