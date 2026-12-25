import { NextRequest } from "next/server";
import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requireScanAccess } from "@/server/pulse";
import { assertCan, canManagePulse, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { getFindingStates, setFindingDecision } from "@/server/pulse-findings";
import { projectViewer } from "@/server/pulse-project-access";

export const dynamic = "force-dynamic";

/** GET /api/pulse/scans/[scanId]/findings — the team's decisions and board tasks for this scan's project. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    return apiOk(await getFindingStates(scanId, await projectViewer(await getEffectiveUserOrNull(request))));
  } catch (error) {
    return fromError(error);
  }
}

const decisionSchema = z.object({
  checkKey: z.string().min(1).max(120),
  /** The other checks of the same issue, so one decision covers one problem. */
  alsoKeys: z.array(z.string().min(1).max(120)).max(50).optional(),
  decision: z.enum(["ACCEPTED_RISK", "FALSE_POSITIVE"]).nullable(),
  note: z.string().max(1000).nullable().optional(),
  /** Bring an accepted risk back to Open after this many months. */
  reviewInMonths: z.number().int().min(1).max(24).nullable().optional(),
}).strict();

/** PUT — accept the risk of, dismiss as not a real issue, or (decision: null) reopen one finding. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ scanId: string }> }) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManagePulse, "triage Pulse findings");
    const { scanId } = await params;
    await requireScanAccess(request, scanId);
    const body = decisionSchema.parse(await request.json());
    await setFindingDecision(user, scanId, body.checkKey, body.decision, body.note ?? null, body.alsoKeys ?? [], body.reviewInMonths ?? null);
    return apiOk(await getFindingStates(scanId, await projectViewer(user)));
  } catch (error) {
    return fromError(error);
  }
}
