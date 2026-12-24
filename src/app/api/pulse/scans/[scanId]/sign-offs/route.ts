import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { SIGN_OFF_QUESTIONS } from "@/lib/pulse-signoff";
import { requireScanAccess } from "@/server/pulse";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { projectViewer } from "@/server/pulse-project-access";
import { addSignOff, getSignOffs } from "@/server/pulse-signoff";

export const dynamic = "force-dynamic";

/** GET /api/pulse/scans/[scanId]/sign-offs — what people have confirmed about this scan's project. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    return apiOk({ signOffs: await getSignOffs(scanId, await projectViewer(await getEffectiveUserOrNull(request))) });
  } catch (error) {
    return fromError(error);
  }
}

const bodySchema = z.object({
  question: z.enum(SIGN_OFF_QUESTIONS.map((q) => q.id) as [string, ...string[]]),
  answer: z.enum(["YES", "NOT_YET", "NOT_NEEDED"]),
  note: z.string().max(300).nullable().optional(),
}).strict();

/** POST — answer one question. An answer is somebody's word, so it needs a signed-in person. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "confirm things about a product");
    // A shared key has nobody behind it to take the word of.
    if (!user) return apiError("Sign in to answer this.", 401);
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const body = bodySchema.parse(await request.json());
    await addSignOff(scanId, user, { question: body.question, answer: body.answer, note: body.note ?? null });
    return apiOk({ signOffs: await getSignOffs(scanId, await projectViewer(user)) });
  } catch (error) {
    return fromError(error);
  }
}
