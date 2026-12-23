import { NextRequest } from "next/server";
import { REQUEST_MAX_TITLE } from "@/lib/wiki-request-title";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { addWikiIntakeItemByToken, publicWikiIntakeState } from "@/server/wiki";
import { resolveRequestsAccess } from "@/server/wiki-requests-access";
import { resolveRequestedBy } from "@/server/wiki-intake-attribution";

const bodySchema = z.object({
  type: z.enum(["BUG", "FEEDBACK", "TASK", "DESIGN"]).default("FEEDBACK"),
  title: z.string().trim().min(1).max(REQUEST_MAX_TITLE),
  description: z.string().trim().max(10_000).optional().nullable(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  requestedBy: z.string().trim().max(120).optional().nullable(),
  externalRef: z.string().trim().max(180).optional().nullable(),
  label: z.enum(["BACKEND", "FRONTEND", "UI_UX", "RESEARCH", "DESIGN", "SUPPORT"]).optional().nullable(),
  device: z.string().trim().max(120).optional().nullable(),
  osVersion: z.string().trim().max(120).optional().nullable(),
  /** One of the client's own category ids — decides `type` server-side. */
  categoryId: z.string().trim().max(64).optional().nullable(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const body = bodySchema.parse(await req.json());

    /**
     * Attribute the request to whoever is actually signed in, rather than to
     * whatever the form typed. Two kinds of visitor reach this route:
     *   · a client user logged into their wiki (ClientWikiUser, cookie-bound)
     *   · this client's own team, through their Foundry session (wikiStaffViewer)
     *
     * Resolved SERVER-SIDE and allowed to override `requestedBy`, because the
     * body is caller-controlled: a "Requested by" a visitor types is a claim,
     * not an identity. Anyone else is refused (§430): the share URL alone used to
     * be enough to file a request, while viewing the same wiki needed a sign-in.
     */
    const access = await resolveRequestsAccess(req, token, { write: true });
    if (!access.ok) return apiError(access.error, access.status);
    const { actor } = access;

    const item = await addWikiIntakeItemByToken(token, {
      ...body,
      requestedBy: resolveRequestedBy({
        clientUserName: actor.kind === "client" ? actor.user.displayName : null,
        staffName: actor.kind === "team" ? actor.user.name : null,
        typedName: body.requestedBy,
      }),
    });
    if (!item) {
      // Three very different causes, and reporting the credential for all of them is how a
      // switched-off Requests section reached the client as "invalid wiki token".
      const state = await publicWikiIntakeState(token);
      if (state === "intake_disabled") {
        return apiError(
          "Requests are switched off for this client, so this form can't accept submissions yet. Nothing is wrong with your link.",
          409,
        );
      }
      if (state === "ok") {
        return apiError("There's already an open request with that title. Add to that one, or change the title.", 409);
      }
      return apiError("Invalid wiki token", 404);
    }
    return apiOk(item, { status: 201 });
  } catch (err) {
    return fromError(err);
  }
}
