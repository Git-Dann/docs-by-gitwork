import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { getUserGoogleAuth } from "@/server/google-auth";
import { listClientMeetings, findPastClientCalls, listRecentMeetCalls } from "@/server/meetings";
import { getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { assertClientAccessBySlug } from "@/server/client-assignments";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

type RouteContext = { params: Promise<{ slug: string }> };

/**
 * GET /api/clients/{slug}/meetings
 *
 * Scribe's per-client view: the meetings we've already captured notes for, plus recent past
 * client calls on the signed-in user's calendar that we *could* pull notes for (candidates).
 * Calendar is best-effort — if Google isn't connected we just return the stored meetings.
 */
export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const workspaceId = await workspaceIdForRequest(req);
    const { slug } = await context.params;
    await assertClientAccessBySlug(await getEffectiveUserOrNull(req), slug);
    const q = req.nextUrl.searchParams.get("q")?.trim() || undefined;

    const client = await prisma.workspaceClient.findFirst({
      where: { slug, workspaceId },
      select: {
        id: true,
        name: true,
        slug: true,
        website: true,
        primaryContactEmail: true,
        invoiceEmail: true,
        crmEmailDomains: true,
        wiki: { select: { wikiUsers: { select: { email: true } } } },
      },
    });
    if (!client) return apiError("Client not found", 404);

    const meetings = await listClientMeetings(workspaceId, client.id, q);

    // `all=1` → the manual "grab a note" picker: EVERY recent Meet call on the user's calendar,
    // unfiltered by name/domain, so a mis-named call (or an internal-only call) can still be
    // grabbed by hand. Default mode returns only name/domain-matched candidates.
    const all = req.nextUrl.searchParams.get("all") === "1";

    // Candidate past calls from the signed-in user's calendar (best-effort). Skipped in search
    // mode — candidates have no transcript to search, and the user is looking through past notes.
    let candidates: Awaited<ReturnType<typeof findPastClientCalls>> = [];
    let calendarConnected = false;
    if (!q || all) {
      const auth = await getUserGoogleAuth({ needs: ["calendar"] });
      if (auth.ok) {
        calendarConnected = true;
        try {
          // A call whose notes weren't ready is stored with nothing in it and hidden from the list,
          // so it has to stay on offer: in the picker always, and here for two days, which is long
          // enough for Google to write the notes without old calls that never had any coming back.
          const recently = Date.now() - 2 * 24 * 60 * 60 * 1000;
          const ingestedEventIds = new Set(
            meetings
              .filter((m) => m.status !== "NO_TRANSCRIPT" || (!all && (m.startedAt?.getTime() ?? 0) < recently))
              .map((m) => m.calendarEventId)
              .filter(Boolean),
          );
          const found = all
            ? await listRecentMeetCalls(auth.client, 90) // manual picker: look back a full quarter so older missed calls still appear
            : await findPastClientCalls(auth.client, { ...client, peopleEmails: client.wiki?.wikiUsers.map((u) => u.email) ?? [] });
          candidates = found.filter((c) => !ingestedEventIds.has(c.calendarEventId));
        } catch {
          // Calendar unavailable — keep the stored meetings, drop candidates.
        }
      }
    }

    return apiOk({ meetings, candidates, calendarConnected, query: q ?? null });
  } catch (error) {
    return fromError(error);
  }
}
