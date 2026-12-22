import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { assertCron } from "@/server/auth/cron";
import { loggerFor } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { DEFAULT_WORKSPACE_SLUG } from "@/server/proposals";
import { googleClientForRefreshToken } from "@/server/google-auth";
import { GOOGLE_SCOPES, businessGoogleClient } from "@/server/google-business-oauth";
import { forEachWorkspace } from "@/server/workspaces/for-each";
import { gitworkWorkspaceId } from "@/server/workspaces/home";
import {
  listRecentMeetCalls,
  attributeToClient,
  ingestMeeting,
  retryFailedSummaries,
  type CalendarCandidate,
} from "@/server/meetings";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { scribeLookbackDays, scribeShouldIngest } from "@/lib/meeting-attribution";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type GClient = NonNullable<ReturnType<typeof googleClientForRefreshToken>>;

// How far back to scan each run: two days (SCRIBE_LOOKBACK_DAYS), or `?days=N` for a one-off
// catch-up (§218). Transcripts appear minutes-to-hours after a call; re-scanning a couple of days
// lets late ones get picked up. SUMMARISED meetings are skipped, and so is any other record once
// it's past that window (scribeShouldIngest), so re-scans are cheap and a catch-up drains.

// Hard cap on transcripts summarised per workspace per run (§430: each business its own), so one
// cron invocation stays bounded.
// Backlog clears over subsequent runs (oldest first). Anything dropped is logged in the result.
const MAX_PER_RUN = 6;

// Scribe auto-pulls only from the calendars of the people who organise client calls, so it
// doesn't ingest everyone's internal standups (e.g. a dev's daily standup). Anyone can still
// pull a specific call by hand via "Grab note" on the client page.
const SCRIBE_ORGANISER_EMAILS = new Set([
  "dan@gitwork.co.uk",
  "harry@gitwork.co.uk",
  "syed@gitwork.co.uk",
]);

/**
 * GET /api/cron/meet-transcripts  (VPS crontab: deploy/crontab)
 *
 * Scribe automation: auto-pull Google Meet transcripts for recently-ended client calls so notes
 * appear on client pages without anyone clicking "Fetch notes".
 *
 * Transcripts are readable via a *participant's* OAuth, so we iterate workspace members' stored
 * Google tokens. Each meeting is processed once per run (deduped by calendar event), preferring
 * the organiser's token (most likely to have transcript access), and only when its attendees
 * attribute to exactly one client. Idempotent: ingestMeeting upserts by (workspace, event).
 */
export async function GET(request: NextRequest) {
  try {
    assertCron(request);
    const days = scribeLookbackDays(request.nextUrl.searchParams.get("days"));

    // Gitwork first, exactly as before: SCRIBE_ORGANISER_EMAILS above are Gitwork addresses. Other
    // businesses follow in pullBusinesses (§273), each with its own members' business Google.
    // A failure in Gitwork's pull is logged and the other businesses still run (§430).
    let gitwork: Record<string, unknown>;
    try {
      gitwork = await pullGitwork(days);
    } catch (err) {
      console.error("[meet-transcripts] Gitwork's pull failed", err);
      gitwork = { gitworkError: err instanceof Error ? err.message : String(err) };
    }
    // Each business gets its own cap (§430): sharing what Gitwork left meant a busy Gitwork run
    // left every other business nothing.
    const businesses = await pullBusinesses(days, MAX_PER_RUN);
    return apiOk({ ...gitwork, businesses });
  } catch (error) {
    return fromError(error);
  }
}

/** Gitwork's own pull: its designated Scribe organisers' Google. */
async function pullGitwork(days: number): Promise<Record<string, unknown>> {
  const workspace = await prisma.workspace.findFirst({
    where: { slug: DEFAULT_WORKSPACE_SLUG },
    select: { id: true },
  });
  if (!workspace) return { reason: "gitwork_workspace_not_found", processed: 0 };

  // Members with a stored Google refresh token (their calendar + Meet access), scoped to the
  // designated Scribe organisers so we don't auto-ingest everyone's internal standups.
  // ACTIVE only: an archived member's stored Google refresh token must stop being used to
  // read their Drive the moment they leave.
  const connectedMembers = await prisma.workspaceMember.findMany({
    where: { workspaceId: workspace.id, user: { googleOAuthRefreshToken: { not: null } }, ...ACTIVE_MEMBER },
    select: {
      user: { select: { id: true, googleOAuthRefreshToken: true, googleOAuthEmail: true } },
    },
  });
  const members = connectedMembers.filter((m) => {
    const email = m.user.googleOAuthEmail?.toLowerCase();
    return email !== undefined && SCRIBE_ORGANISER_EMAILS.has(email);
  });
  if (members.length === 0) return { reason: "no_connected_organisers", processed: 0 };

  const organisers: Organiser[] = [];
  for (const { user } of members) {
    if (!user.googleOAuthRefreshToken) continue;
    const client = googleClientForRefreshToken(user.googleOAuthRefreshToken);
    if (!client) continue;
    organisers.push({ userId: user.id, email: user.googleOAuthEmail?.toLowerCase() ?? null, label: user.googleOAuthEmail ?? user.id, client });
  }
  const r = await pullForWorkspace(workspace.id, organisers, days, MAX_PER_RUN);
  return { members: members.length, ...r };
}

/** One person whose Google is read for calls: their client, and who they are. */
type Organiser = { userId: string; email: string | null; label: string; client: GClient };

type PullResult = {
  candidates: number;
  processed: number;
  ingested: number;
  withTranscript: number;
  dropped: number;
  summaryRetries: Awaited<ReturnType<typeof retryFailedSummaries>> | { due: number; summarised: number; errors: number };
  unattributed: number;
  unattributedSample: string[];
  errors: string[];
};

/**
 * The pull itself, for one workspace and the organisers whose Google it reads: gather recent
 * ended calls, tie each to exactly one client, ingest up to `cap`, retry failed summaries.
 */
async function pullForWorkspace(workspaceId: string, organisers: Organiser[], days: number, cap: number): Promise<PullResult> {
  // Existing meetings → status, so we skip already-summarised events (no re-charging the AI).
  const existing = await prisma.meeting.findMany({
    where: { workspaceId: workspaceId, calendarEventId: { not: null } },
    select: { calendarEventId: true, status: true },
  });
  const statusByEvent = new Map(
    existing.map((m: { calendarEventId: string | null; status: string }) => [m.calendarEventId!, m.status]),
  );

  // Gather candidate calls across all members, grouped by calendar event. We track which
  // members' clients can be used per event so we can prefer the organiser's token.
  type EventWork = {
    call: CalendarCandidate;
    clientByEmail: Map<string, GClient>;
    memberIdByEmail: Map<string, string>;
  };
  const byEvent = new Map<string, EventWork>();
  const now = Date.now();
  const memberErrors: string[] = [];

  for (const { userId, email, label, client } of organisers) {
    let calls: CalendarCandidate[];
    try {
      calls = await listRecentMeetCalls(client, days);
    } catch (err) {
      memberErrors.push(`${label}: ${String(err).slice(0, 120)}`);
      continue;
    }

    for (const call of calls) {
      // Only ended meetings can have a transcript.
      if (call.end && new Date(call.end).getTime() > now) continue;

      let work = byEvent.get(call.calendarEventId);
      if (!work) {
        work = { call, clientByEmail: new Map(), memberIdByEmail: new Map() };
        byEvent.set(call.calendarEventId, work);
      }
      if (email) {
        work.clientByEmail.set(email, client);
        work.memberIdByEmail.set(email, userId);
      }
    }
  }

  // Resolve each event to a single client + the best token to fetch with.
  type WorkItem = { call: CalendarCandidate; client: GClient; ownerUserId: string | null; clientId: string };
  const workItems: WorkItem[] = [];
  // Calls we looked at but couldn't tie to exactly one client (no match or ambiguous). These
  // are silently skipped today; surfacing them lets an operator spot notes that never landed.
  const unattributed: string[] = [];
  for (const [eventId, work] of byEvent) {
    if (!scribeShouldIngest(statusByEvent.get(eventId), work.call.end, now)) continue;

    const clientId = await attributeToClient(workspaceId, { attendees: work.call.attendees, title: work.call.title });
    if (!clientId) {
      unattributed.push(work.call.title?.trim() || eventId);
      continue; // not a client meeting (or ambiguous) — skip
    }

    const organiser = work.call.organizerEmail?.toLowerCase();
    const chosenEmail =
      organiser && work.clientByEmail.has(organiser) ? organiser : [...work.clientByEmail.keys()][0];
    const client = chosenEmail ? work.clientByEmail.get(chosenEmail) : undefined;
    if (!client) continue;

    workItems.push({
      call: work.call,
      client,
      ownerUserId: chosenEmail ? work.memberIdByEmail.get(chosenEmail) ?? null : null,
      clientId,
    });
  }

  // Oldest first so a backlog drains in order; cap per run.
  workItems.sort((a, b) => a.call.start.localeCompare(b.call.start));
  const toProcess = workItems.slice(0, cap);
  const dropped = workItems.length - toProcess.length;

  // Process the batch concurrently — each ingest is an independent Meet fetch + one AI call,
  // so wall-time stays bounded by the slowest single meeting (not the sum) within maxDuration.
  let ingested = 0;
  let withTranscript = 0;
  const ingestErrors: string[] = [];
  const results = await Promise.allSettled(
    toProcess.map((item) =>
      ingestMeeting({
        workspaceId: workspaceId,
        clientId: item.clientId,
        ownerUserId: item.ownerUserId,
        client: item.client,
        calendarEventId: item.call.calendarEventId,
        title: item.call.title,
        meetingCode: item.call.meetingCode ?? "",
        eventStart: item.call.start,
        eventEnd: item.call.end,
        attendees: item.call.attendees,
      }),
    ),
  );
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      ingested += 1;
      if (r.value && (r.value.status === "SUMMARISED" || r.value.status === "TRANSCRIBED")) {
        withTranscript += 1;
      }
    } else {
      ingestErrors.push(`${toProcess[i].call.calendarEventId}: ${String(r.reason).slice(0, 120)}`);
    }
  });

  // Meetings whose notes were read but whose AI summary failed (e.g. the provider was out of
  // credit). The calendar pass above only looks back two days, so it never revisited them.
  const retries = await retryFailedSummaries(workspaceId).catch((err) => {
    memberErrors.push(`summary retry: ${String(err).slice(0, 120)}`);
    return { due: 0, summarised: 0, errors: 1 };
  });

  const log = loggerFor("cron:meet-transcripts");
  if (dropped > 0) {
    log.warn("eligible meetings deferred to a later run", { workspaceId, dropped, cap });
  }
  if (unattributed.length > 0) {
    log.warn("recent calls had no single-client match (skipped)", {
      workspaceId,
      count: unattributed.length,
      sample: unattributed.slice(0, 10),
    });
  }

  return {
    candidates: workItems.length,
    processed: toProcess.length,
    ingested,
    withTranscript,
    dropped,
    summaryRetries: retries,
    unattributed: unattributed.length,
    unattributedSample: unattributed.slice(0, 10),
    errors: [...memberErrors, ...ingestErrors],
  };
}

/**
 * Scribe for every other business (CLAUDE.md §273). There is no list of named organisers: every
 * active member who has connected Google through the business client AND was granted
 * drive.readonly (tier 2, only asked for once GOOGLE_RESTRICTED_SCOPES_APPROVED=1) is read, so a
 * server without that approval simply finds nobody. Only calls that tie to exactly one of the
 * business's own clients are ingested. Gitwork is never in this loop.
 */
async function pullBusinesses(days: number, cap: number) {
  const gitworkId = await gitworkWorkspaceId();
  const runs = await forEachWorkspace(
    { where: gitworkId ? { id: { not: gitworkId } } : {}, select: { id: true } },
    async (ws) => {
      const connected = await prisma.workspaceMember.findMany({
        where: {
          workspaceId: ws.id,
          ...ACTIVE_MEMBER,
          user: { googleBusinessRefreshToken: { not: null }, googleBusinessScopes: { has: GOOGLE_SCOPES.driveRead } },
        },
        select: { user: { select: { id: true, googleBusinessRefreshToken: true, googleBusinessEmail: true } } },
      });
      const organisers: Organiser[] = [];
      for (const { user } of connected) {
        const client = businessGoogleClient(user.googleBusinessRefreshToken);
        if (client) organisers.push({ userId: user.id, email: user.googleBusinessEmail?.toLowerCase() ?? null, label: user.googleBusinessEmail ?? user.id, client });
      }
      if (organisers.length === 0) return { members: organisers.length, processed: 0 };
      // `cap` is per business (§430), not shared across them.
      const r = await pullForWorkspace(ws.id, organisers, days, cap);
      return { members: organisers.length, ...r };
    },
  );
  return runs.filter((run) => !run.ok || run.result.members > 0);
}
