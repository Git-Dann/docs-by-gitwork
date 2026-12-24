import { NextRequest, NextResponse } from "next/server";
import { fromError } from "@/lib/api-response";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getShot, journeyScope } from "@/server/pulse-journeys/store";

export const dynamic = "force-dynamic";

/** GET ?which=failure|end: the picture a run took, for whoever may see the journey. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ journeyId: string; runId: string }> }) {
  try {
    const { journeyId, runId } = await params;
    const which = request.nextUrl.searchParams.get("which") === "failure" ? "failure" : "end";
    const bytes = await getShot(await journeyScope(await getEffectiveUserOrNull(request)), journeyId, runId, which);
    return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" } });
  } catch (error) {
    return fromError(error);
  }
}
