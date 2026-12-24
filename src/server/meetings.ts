/**
 * Scribe — client-scoped meeting notes from Google Meet transcripts.
 *
 * Pipeline (all serverless-friendly; no long-running capture here):
 *   calendar event → fetchMeetTranscript() → upsert Meeting → summariseMeeting() (Claude)
 *
 * The manual flow (a teammate on a client page clicking "Fetch notes") passes the client
 * explicitly, so attribution is trivial. attributeToClient() is for the automated cron path,
 * which discovers meetings without a client context and matches by attendee email domain.
 */

import { workspaceIdentity, type WorkspaceIdentity } from "@/lib/workspace-identity";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { google } from "googleapis";
import { SUMMARY_RETRY_MAX, summaryFailureReason, summaryRetryDue, type SummaryFailureKind } from "@/lib/meeting-summary";
import { Prisma } from "@prisma/client";
import { searchTerms } from "@/lib/dispatch/library";
import { prisma } from "@/lib/prisma";
import { attributeMeeting, callInvolvesClient, clientDomains, OWN_DOMAINS, type AttributionClient } from "@/lib/meeting-attribution";
import { ownEmailDomains } from "@/server/workspaces/home";
import { dispatchNotification } from "@/server/notifications";
import { findGeminiNotesForEvent, extractMeetingCode } from "@/server/google-drive-notes";
import { resolveAiConfig, completeText, parseJsonObject, type WorkspaceAiFields } from "@/server/ai-provider";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { DeskActionItemDTO } from "@/types/desk";
import { isAiBudgetStopped } from "@/server/ai-budget-gate";

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

// Cap transcript size fed to the model — keeps a single call within token/latency limits.
// A ~60k-char transcript is roughly a 1.5–2h meeting; longer ones are truncated with a note.
const MAX_TRANSCRIPT_CHARS = 60_000;

/**
 * Which client a call belongs to, for the automatic (cron) pass: the client's people, then its
 * domains, then its name in the title (src/lib/meeting-attribution.ts, §218). Null when nothing
 * matches or two clients do; the caller reports those as unattributed.
 */
export async function attributeToClient(
  workspaceId: string,
  call: { attendees: string[]; title: string | null | undefined },
): Promise<string | null> {
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId, hidden: false },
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
  const matched = attributeMeeting(
    call,
    clients.map((c) => ({ ...c, peopleEmails: c.wiki?.wikiUsers.map((u) => u.email) ?? [] })),
    await ownEmailDomains(workspaceId, [...OWN_DOMAINS]),
  );
  return matched?.clientId ?? null;
}

export interface IngestMeetingArgs {
  workspaceId: string;
  clientId: string; // explicit for the manual flow (the page's client)
  ownerUserId: string | null;
  client: OAuth2Client; // resolved Google OAuth client for the signed-in user
  calendarEventId: string;
  title: string;
  meetingCode: string; // bare code or full Meet URL — normalised here
  eventStart?: string | null;
  eventEnd?: string | null;
  attendees?: string[];
}

/**
 * Fetch the Meet transcript for a calendar event and persist a Meeting record, then summarise.
 * Idempotent per (workspaceId, calendarEventId). When no transcript is available (transcription
 * was off, or it's still processing), the row is stored as NO_TRANSCRIPT and can be retried.
 */
export async function ingestMeeting(args: IngestMeetingArgs) {
  const code = extractMeetingCode(args.meetingCode);
  const baseData = {
    meetingCode: code,
    title: args.title,
    startedAt: args.eventStart ? new Date(args.eventStart) : null,
    endedAt: args.eventEnd ? new Date(args.eventEnd) : null,
    attendees: args.attendees ?? [],
  };
  // §430: the client and owner are set when the meeting is first stored, and only filled in
  // later if still empty. Writing them on every ingest let the Scribe cron undo a manual move
  // (reassignMeetingClient, the MCP's move_meeting) on its next run.
  const existing = await prisma.meeting.findFirst({
    where: { workspaceId: args.workspaceId, calendarEventId: args.calendarEventId },
    select: { clientId: true, ownerUserId: true, status: true, transcriptText: true },
  });

  // Find the "Notes by Gemini" doc Google generated for this call (by title + time).
  const notes = await findGeminiNotesForEvent(args.client, {
    title: args.title,
    startISO: args.eventStart,
  }).catch(() => null);

  // A notes doc belongs to one call. The search is by title and time, so a second calendar event
  // (a recurring instance, a duplicate invite) can find a doc already on another meeting; storing
  // it again would break the unique doc id and fail this call on every run. Leave this one
  // without notes instead (§223).
  const docTaken = notes
    ? await prisma.meeting.findFirst({
        where: { workspaceId: args.workspaceId, conferenceRecordName: notes.docId, calendarEventId: { not: args.calendarEventId } },
        select: { id: true },
      })
    : null;

  // Fields written only when the notes doc was found. transcriptText holds the Gemini notes
  // text (fed to the summariser); conferenceRecordName holds the Drive doc id for reference.
  const notesFields = notes && !docTaken
    ? {
        conferenceRecordName: notes.docId,
        transcriptText: notes.text,
        status: "TRANSCRIBED" as const,
      }
    : null;
  // §430: the same notes on a meeting already summarised: nothing to redo. Re-summarising would
  // spend an AI call and replace the action items, losing which were done or made into tasks.
  const alreadySummarised = !!notesFields && existing?.status === "SUMMARISED" && existing.transcriptText === notesFields.transcriptText;

  const meeting = await prisma.meeting.upsert({
    where: { workspaceId_calendarEventId: { workspaceId: args.workspaceId, calendarEventId: args.calendarEventId } },
    create: {
      workspaceId: args.workspaceId,
      calendarEventId: args.calendarEventId,
      clientId: args.clientId,
      ownerUserId: args.ownerUserId,
      ...baseData,
      ...(notesFields ?? { status: "NO_TRANSCRIPT" as const }),
    },
    update: {
      ...baseData,
      ...(existing && !existing.clientId ? { clientId: args.clientId } : {}),
      ...(existing && !existing.ownerUserId ? { ownerUserId: args.ownerUserId } : {}),
      ...(notesFields && !alreadySummarised ? notesFields : {}),
    },
  });

  // Summarise when the notes were just read, or when notes were stored on an earlier run and the
  // summary failed: Retry then works even if this person's Drive can't see the notes doc.
  if ((notesFields && !alreadySummarised) || (meeting.transcriptText && meeting.status !== "SUMMARISED")) {
    await summariseMeeting(meeting.id).catch((err) => {
      console.error("[scribe] summariseMeeting failed", meeting.id, err);
    });
  }

  return prisma.meeting.findUnique({
    where: { id: meeting.id },
    include: { actionItems: { orderBy: { createdAt: "asc" } } },
  });
}

/**
 * The summary failed after the notes were read: ERROR (shown as "Summary failed"), with the
 * reason in plain words and one more attempt counted, so the cron backs off.
 */
async function markSummaryFailed(meetingId: string, kind: SummaryFailureKind, raw?: string | null) {
  await prisma.meeting.update({
    where: { id: meetingId },
    data: {
      status: "ERROR",
      summaryError: summaryFailureReason(kind, raw),
      summaryAttempts: { increment: 1 },
      summaryAttemptedAt: new Date(),
    },
  });
}

/** How many failed summaries one run may retry, so the cron stays inside maxDuration. */
const MAX_SUMMARY_RETRIES_PER_RUN = 6;

/**
 * Re-summarise meetings whose AI summary failed (the notes are stored), bounded and backed off by
 * summaryRetryDue. Idempotent: a success clears the error; a failure counts one more attempt.
 * Reaches past the cron's 2-day calendar look-back, which never revisited older failures.
 */
export async function retryFailedSummaries(workspaceId: string, now = new Date()) {
  const failed = await prisma.meeting.findMany({
    where: {
      workspaceId,
      // Foundry OS recordings are analysed by src/server/os/analysis.ts, never this summariser.
      source: "GOOGLE_MEET",
      status: "ERROR",
      transcriptText: { not: null },
      summaryAttempts: { lt: SUMMARY_RETRY_MAX },
    },
    select: { id: true, summaryAttempts: true, summaryAttemptedAt: true },
    orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
    take: 50,
  });
  const due = failed
    .filter((m) =>
      summaryRetryDue({ status: "ERROR", hasNotes: true, attempts: m.summaryAttempts, attemptedAt: m.summaryAttemptedAt, now }),
    )
    .slice(0, MAX_SUMMARY_RETRIES_PER_RUN);
  const results = await Promise.allSettled(due.map((m) => summariseMeeting(m.id)));
  const summarised = await prisma.meeting.count({
    where: { id: { in: due.map((m) => m.id) }, status: "SUMMARISED" },
  });
  return { due: due.length, summarised, errors: results.filter((r) => r.status === "rejected").length };
}

/**
 * Retry for a meeting whose notes are stored but whose summary failed (ERROR): summarise the
 * saved notes again. Returns null when there's nothing stored to retry from, so the caller falls
 * back to reading Drive. Scoped to the workspace and client in the URL.
 */
export async function resummariseStoredNotes(workspaceId: string, clientId: string, calendarEventId: string) {
  const existing = await prisma.meeting.findFirst({
    where: { workspaceId, clientId, calendarEventId, status: "ERROR", transcriptText: { not: null } },
    select: { id: true },
  });
  if (!existing) return null;
  await summariseMeeting(existing.id).catch((err) => {
    console.error("[scribe] resummarise failed", existing.id, err);
  });
  return prisma.meeting.findUnique({
    where: { id: existing.id },
    include: { actionItems: { orderBy: { createdAt: "asc" } } },
  });
}

interface SummaryShape {
  summary: string;
  decisions: string[];
  actionItems: Array<{ title?: string | null; text: string; owner?: string | null }>;
}

const SUMMARY_SYSTEM = `You are Scribe, the meeting-notes assistant for Gitwork, a UK digital design-and-build agency.
You are given Google's AI-generated notes ("Notes by Gemini") for a client meeting — typically with summary, decisions, and next-steps sections. Re-express them in our house format — British English, no filler, never invent content not supported by the source. Preserve action-item owners where Gemini names them (e.g. "[Saf] Draft Privacy Policy"). For each action item give a short imperative "title" (≤8 words, e.g. "Build messaging service") plus a fuller "text" describing what to do.

Respond with ONLY a JSON object, no prose, no code fences, in exactly this shape:
{
  "summary": "2–4 sentence plain-English overview of what the meeting covered",
  "decisions": ["each clear decision made, one per string"],
  "actionItems": [{ "title": "short imperative title, ≤8 words", "text": "the action / detail in one or two sentences", "owner": "person responsible, or null if unclear" }]
}
Use empty arrays when there are no decisions or action items.`;

/** Gitwork's prompt exactly; another business's names that business instead (§271). */
export function scribeSystemFor(identity: WorkspaceIdentity): string {
  if (identity.isGitwork) return SUMMARY_SYSTEM;
  return SUMMARY_SYSTEM.replace("for Gitwork, a UK digital design-and-build agency", `for ${identity.companyName}`);
}

/**
 * Summarise a meeting's stored transcript into summary + decisions + action items.
 * Replaces any existing action-item rows. Falls back to storing the raw model text as the
 * summary if structured JSON can't be parsed, so a meeting is never left un-summarised.
 */
export async function summariseMeeting(meetingId: string): Promise<void> {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    select: {
      id: true,
      workspaceId: true,
      clientId: true,
      title: true,
      transcriptText: true,
      attendees: true,
      client: { select: { slug: true, name: true } },
    },
  });
  if (!meeting?.transcriptText) return;

  const ws = await prisma.workspace.findUnique({
    where: { id: meeting.workspaceId },
    select: {
      slug: true, name: true, branding: true,
      aiProvider: true,
      anthropicApiKey: true, platformAiKeysAllowed: true, anthropicModel: true,
      openaiApiKey: true, openaiModel: true,
      geminiApiKey: true, geminiModel: true,
      localLlmUrl: true, localLlmModel: true,
    },
  });
  if (!ws) return;

  const config = resolveAiConfig(ws as WorkspaceAiFields);
  if (!config.apiKey) {
    await markSummaryFailed(meetingId, "no_ai_key");
    return;
  }

  let notesText = meeting.transcriptText;
  let truncatedNote = "";
  if (notesText.length > MAX_TRANSCRIPT_CHARS) {
    notesText = notesText.slice(0, MAX_TRANSCRIPT_CHARS);
    truncatedNote = "\n\n[Notes truncated for length.]";
  }

  const userPrompt = `Meeting: ${meeting.title}\n\nNotes:\n${notesText}${truncatedNote}`;

  let raw = "";
  try {
    // Structured summarisation (→ {summary, decisions, actionItems}) is a Haiku-class
    // task, and this is the recurring AI cost behind the Scribe→proposal pipeline (runs
    // once per meeting at ingest). It's always human-reviewed before any client-facing
    // use (the automation layer is manual-gated), so "light" trades ~3.75× cost for a
    // small, operator-caught quality margin. Revert to standard if summaries thin out.
    raw = await completeText({
      config,
      system: scribeSystemFor(workspaceIdentity({ slug: ws.slug, name: ws.name, branding: parseWorkspaceBranding(ws.branding) })),
      user: userPrompt,
      maxTokens: 4000,
      tier: "light",
      usageContext: { module: "SCRIBE", workspaceId: meeting.workspaceId, operation: "summariseMeeting" },
    });
  } catch (err) {
    // §376: a budget stop is expected, not an error: the meeting says why and can be retried.
    if (!isAiBudgetStopped(err)) console.error("[scribe] AI completion failed", meetingId, err);
    await markSummaryFailed(meetingId, "ai_failed", err instanceof Error ? err.message : String(err));
    return;
  }

  const parsed = parseJsonObject<SummaryShape>(raw);
  if (!parsed) {
    // Couldn't parse the structured JSON (usually a truncated model response). Mark the
    // meeting ERROR so the UI offers a retry, rather than dumping raw JSON into the summary.
    console.error("[scribe] failed to parse summary JSON", meetingId, raw.slice(0, 300));
    await markSummaryFailed(meetingId, "unparsable");
    return;
  }

  const decisions = Array.isArray(parsed.decisions)
    ? parsed.decisions.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
    : [];
  const actionItems = Array.isArray(parsed.actionItems)
    ? parsed.actionItems
        .filter((a) => a && typeof a.text === "string" && a.text.trim().length > 0)
        .map((a) => ({ title: a.title?.toString().trim() || null, text: a.text.trim(), owner: a.owner?.toString().trim() || null }))
    : [];

  // §430: an item that comes back with the same wording keeps whether it was done and the task
  // made from it; replacing the rows used to drop both.
  const previous = await prisma.meetingActionItem.findMany({
    where: { meetingId },
    select: { text: true, done: true, taskId: true },
  });
  const keyOf = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
  const carried = new Map<string, { done: boolean; taskId: string | null }>();
  for (const p of previous) {
    if (p.done || p.taskId) carried.set(keyOf(p.text), { done: p.done, taskId: p.taskId });
  }

  await prisma.$transaction([
    prisma.meeting.update({
      where: { id: meetingId },
      data: {
        summary: parsed.summary?.trim() || null,
        decisions,
        modelUsed: config.model,
        status: "SUMMARISED",
        summaryError: null,
        summaryAttempts: 0,
        summaryAttemptedAt: new Date(),
      },
    }),
    prisma.meetingActionItem.deleteMany({ where: { meetingId } }),
    ...(actionItems.length > 0
      ? [prisma.meetingActionItem.createMany({ data: actionItems.map((a) => ({ meetingId, title: a.title, text: a.text, owner: a.owner, ...(carried.get(keyOf(a.text)) ?? {}) })) })]
      : []),
  ]);

  // Notes are ready — tell the client's team (only when attributed to a client).
  // Notes are ready. Recipients: anyone who was ON the call (attendees matched to
  // workspace users — so a super-admin on lots of calls gets their notes regardless
  // of client attribution) PLUS the client's team when attributed. Group per client
  // so many calls for the same client collapse into "N meeting notes ready · Client".
  const attendeeUserIds =
    meeting.attendees.length > 0
      ? (
          await prisma.user.findMany({
            where: {
              email: { in: meeting.attendees },
              memberships: { some: { workspaceId: meeting.workspaceId } },
            },
            select: { id: true },
          })
        ).map((u) => u.id)
      : [];

  if (meeting.clientId || attendeeUserIds.length > 0) {
    const clientName = meeting.client?.name;
    const title = (n: number) =>
      n === 1
        ? `Notes ready: ${meeting.title ?? "meeting"}`
        : `${n} meeting notes ready${clientName ? ` · ${clientName}` : ""}`;
    dispatchNotification({
      event: "meetings.notes_ready",
      workspaceId: meeting.workspaceId,
      // Attendees are always notified; the client team is added (scoped) when attributed.
      target: meeting.clientId
        ? { kind: "clientTeam" }
        : { kind: "users", userIds: attendeeUserIds },
      clientId: meeting.clientId ?? null,
      alwaysUserIds: attendeeUserIds,
      title: title(1),
      titleForCount: title,
      actionUrl: meeting.client?.slug ? `/app/portal/${meeting.client.slug}` : "/app/portal",
      groupKey: meeting.clientId
        ? `meetings.notes_ready:${meeting.clientId}`
        : `meetings.notes_ready:attendee`,
      metadata: { meetingId: meeting.id },
    });
  }
}

// ── Reads / mutations used by the API routes ─────────────────────────────────

/**
 * List view — omits the heavy transcript fields (fetched only in the detail endpoint).
 *
 * When `q` is given it is split into words (§357), each matched in the title, summary or
 * transcript. `match: "all"` (the default, for a search box) wants every word somewhere in the
 * meeting; `"any"` (Dispatch, which ranks what comes back) wants at least one. It used to match
 * `q` as one phrase, so "iOS release feedback" found only a meeting with those words in that order.
 */
export function listClientMeetings(workspaceId: string, clientId: string, q?: string, opts: { match?: "all" | "any" } = {}) {
  const terms = searchTerms(q);
  const inMeeting = (w: string) => ({
    OR: [
      { title: { contains: w, mode: "insensitive" as const } },
      { summary: { contains: w, mode: "insensitive" as const } },
      { transcriptText: { contains: w, mode: "insensitive" as const } },
    ],
  });
  return prisma.meeting.findMany({
    where: {
      workspaceId,
      clientId,
      ...(terms.length ? (opts.match === "any" ? { OR: terms.map(inMeeting) } : { AND: terms.map(inMeeting) }) : {}),
    },
    select: {
      id: true,
      clientId: true,
      calendarEventId: true,
      source: true,
      meetingCode: true,
      conferenceRecordName: true,
      title: true,
      startedAt: true,
      endedAt: true,
      attendees: true,
      status: true,
      summary: true,
      decisions: true,
      modelUsed: true,
      summaryError: true,
      // What a phone recording was of: a voice note, or a call or meeting it listened to (§481).
      osUpload: { select: { mode: true } },
      // Portal marks a call shared to the client's wiki (§197).
      sharedWithClientAt: true,
      createdAt: true,
      updatedAt: true,
      actionItems: { orderBy: { createdAt: "asc" } },
    },
    orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
    // Defensive ceiling — the panel shows recent calls and is well above any
    // realistic per-client meeting count. Served by the [clientId, startedAt] index.
    take: 100,
  });
}

export function getMeeting(workspaceId: string, id: string) {
  return prisma.meeting.findFirst({
    where: { id, workspaceId },
    include: {
      actionItems: { orderBy: { createdAt: "asc" } },
      client: { select: { id: true, name: true, slug: true } },
      osUpload: { select: { mode: true } },
    },
  });
}

function decisionStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

/** Toggle an action item, verifying it belongs to a meeting in this workspace. */
export async function setActionItemDone(workspaceId: string, itemId: string, done: boolean) {
  const item = await prisma.meetingActionItem.findFirst({
    where: { id: itemId, meeting: { workspaceId } },
    select: { id: true },
  });
  if (!item) return null;
  return prisma.meetingActionItem.update({ where: { id: itemId }, data: { done } });
}

/** Link (or, with null, unlink) the board Task created from an action item — drives the
 *  persistent "Added" state. Verifies the item belongs to a meeting in this workspace. */
export async function linkActionItemTask(workspaceId: string, itemId: string, taskId: string | null) {
  const item = await prisma.meetingActionItem.findFirst({
    where: { id: itemId, meeting: { workspaceId } },
    select: { id: true },
  });
  if (!item) return null;
  // The task must be this business's too (§369): `taskId` is a loose id, so nothing else stops
  // a Super Admin linking their own note to another business's task.
  if (taskId !== null) {
    const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: { id: true } });
    if (!task) return null;
  }
  return prisma.meetingActionItem.update({ where: { id: itemId }, data: { taskId } });
}

export async function addMeetingDecision(workspaceId: string, meetingId: string, text: string) {
  const value = text.trim();
  if (!value) return null;
  const meeting = await prisma.meeting.findFirst({
    where: { id: meetingId, workspaceId },
    select: { id: true, decisions: true },
  });
  if (!meeting) return null;
  const decisions = [...decisionStrings(meeting.decisions), value];
  return prisma.meeting.update({ where: { id: meetingId }, data: { decisions } });
}

export async function removeMeetingDecision(workspaceId: string, meetingId: string, index: number) {
  const meeting = await prisma.meeting.findFirst({
    where: { id: meetingId, workspaceId },
    select: { id: true, decisions: true },
  });
  if (!meeting) return null;
  const decisions = decisionStrings(meeting.decisions);
  if (index < 0 || index >= decisions.length) return null;
  decisions.splice(index, 1);
  return prisma.meeting.update({ where: { id: meetingId }, data: { decisions } });
}

/** Re-attribute a meeting to a different client (manual override for missed attribution). */
/**
 * Whether `actorUserId` may open or move this meeting (§430): a Foundry OS recording is its
 * owner's private record, even once filed under a client, so only its owner reads or moves it.
 * Any other meeting: anyone with access to its client.
 */
export function meetingOpenTo(meeting: { source: string; ownerUserId: string | null }, actorUserId: string | null): boolean {
  if (meeting.source !== "FOUNDRY_OS") return true;
  return Boolean(actorUserId && meeting.ownerUserId === actorUserId);
}

export async function reassignMeetingClient(workspaceId: string, meetingId: string, clientId: string | null, actorUserId: string | null) {
  const meeting = await prisma.meeting.findFirst({ where: { id: meetingId, workspaceId }, select: { id: true, clientId: true, source: true, ownerUserId: true } });
  // Someone else's Foundry OS recording reads as not found: filing it under a client would put
  // a private recording on that client's page (§430).
  if (!meeting || !meetingOpenTo(meeting, actorUserId)) return null;
  // Only onto a client of the same business (§369). A Super Admin passes `assertClientAccess`
  // for any id, so without this a meeting could be moved onto another business's client page.
  if (clientId !== null) {
    const client = await prisma.workspaceClient.findFirst({ where: { id: clientId, workspaceId }, select: { id: true } });
    if (!client) return null;
  }
  // Shared to a wiki means one client's wiki. Moving it must not put it on the next client's (§449).
  const moved = clientId !== meeting.clientId;
  return prisma.meeting.update({ where: { id: meetingId }, data: { clientId, ...(moved ? { sharedWithClientAt: null } : {}) } });
}

/** The set of email/web domains that identify a client (used to match calendar attendees). */
export function deriveClientDomains(client: {
  website: string | null;
  primaryContactEmail: string | null;
  invoiceEmail?: string | null;
  crmEmailDomains?: readonly string[];
}): string[] {
  return clientDomains({ id: "", name: "", slug: "", ...client });
}

export interface CalendarCandidate {
  calendarEventId: string;
  title: string;
  start: string;
  end: string;
  meetingCode: string | null;
  attendees: string[];
  organizerEmail: string | null;
}

/**
 * Recent *past* Meet calls (last `days`) on this OAuth client's primary calendar — every call
 * with a Meet link, regardless of client. The per-client UI filters these by domain; the cron
 * attributes each to a client. Returns [] when the calendar can't be read.
 */
export async function listRecentMeetCalls(client: OAuth2Client, days = 30): Promise<CalendarCandidate[]> {
  const calendar = google.calendar({ version: "v3", auth: client });
  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const res = await calendar.events.list({
    calendarId: "primary",
    timeMin: since.toISOString(),
    timeMax: now.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    // Google Calendar only orders ASCENDING (oldest first) and caps each page. With a low cap
    // over a 90-day window the page fills with the OLDEST events and recent calls — including
    // today's — never get returned, so our newest-first sort below has nothing recent to surface.
    // Pull the whole window (2500 is the API max; 90 days of Meet calls is far under that) and
    // let the sort put the most recent on top.
    maxResults: 2500,
  });

  const out: CalendarCandidate[] = [];
  for (const ev of res.data.items ?? []) {
    if ((ev.eventType ?? "default") !== "default") continue;
    if (!ev.start?.dateTime || !ev.id) continue;

    const meetLink =
      ev.hangoutLink ??
      ev.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ??
      null;
    const meetingCode = extractMeetingCode(meetLink);
    if (!meetingCode) continue;

    const attendeeEmails = (ev.attendees ?? [])
      .map((a) => a.email ?? "")
      .filter((e): e is string => e.length > 0);

    out.push({
      calendarEventId: ev.id,
      title: ev.summary ?? "(no title)",
      start: ev.start.dateTime,
      end: ev.end?.dateTime ?? ev.end?.date ?? "",
      meetingCode,
      attendees: attendeeEmails,
      organizerEmail: ev.organizer?.email ?? null,
    });
  }
  // Most recent first.
  return out.sort((a, b) => b.start.localeCompare(a.start));
}

/**
 * Recent past calls that involve a given client, for its page's "Recent calls": one of its people
 * or domains attended, or the title names it ("Speakify x Gitwork", "Fellas x Gitwork - Review").
 * The same four tests as the automatic pass (src/lib/meeting-attribution.ts, §218), so a call the
 * cron files under a client is one its page lists too.
 */
export async function findPastClientCalls(
  client: OAuth2Client,
  match: AttributionClient,
  days = 90, // per-client manual "Recent calls" looks back a full quarter so older calls/notes still surface (cron uses its own shorter window)
): Promise<CalendarCandidate[]> {
  const calls = await listRecentMeetCalls(client, days);
  return calls.filter((c) => callInvolvesClient(c, match));
}

// ─── The Desk: my open action items ──────────────────────────────────────────

/**
 * Open Scribe action items relevant to the current user, for the Desk drawer.
 *
 * "Relevant" = the user attended the meeting (their email is in `Meeting.attendees`)
 * OR the item has been turned into a board task assigned to them. Read-only aggregation;
 * done items and other people's meetings are excluded. Capped for the drawer.
 */
export async function getMyActionItems(user: EffectiveUser): Promise<DeskActionItemDTO[]> {
  // Task ids assigned to the user (m-n relation, with the legacy single-assignee fallback).
  const myTasks = await prisma.task.findMany({
    where: {
      workspaceId: user.workspaceId,
      OR: [{ assignees: { some: { id: user.id } } }, { assigneeId: user.id }],
    },
    select: { id: true },
  });
  const myTaskIds = myTasks.map((t) => t.id);

  const relevance: Prisma.MeetingActionItemWhereInput[] = [];
  if (user.email) relevance.push({ meeting: { attendees: { has: user.email } } });
  if (myTaskIds.length) relevance.push({ taskId: { in: myTaskIds } });
  if (relevance.length === 0) return [];

  const items = await prisma.meetingActionItem.findMany({
    where: {
      done: false,
      meeting: { workspaceId: user.workspaceId },
      OR: relevance,
    },
    include: {
      meeting: {
        select: {
          id: true,
          title: true,
          startedAt: true,
          client: { select: { slug: true, name: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  return items.map((item) => ({
    id: item.id,
    title: (item.title ?? item.text).trim(),
    text: item.text,
    meetingId: item.meeting.id,
    meetingTitle: item.meeting.title,
    meetingStartedAt: item.meeting.startedAt?.toISOString() ?? null,
    clientSlug: item.meeting.client?.slug ?? null,
    clientName: item.meeting.client?.name ?? null,
    hasTask: Boolean(item.taskId),
  }));
}
