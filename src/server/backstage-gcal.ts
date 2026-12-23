import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { GOOGLE_CONNECTION_SELECT, googleAuthFromRow, googleConnectedWhere, googleConnectionUsable } from "@/server/google-auth";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { CalendarConnectionMember, TeamCalendarEvent } from "@/types/backstage";
import { seedAccountUserWhere, isSeedAccount } from "@/server/seed-accounts";
import { dedupeAbsences } from "@/lib/backstage/dedupe-absences";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { staffFactsByUser } from "@/server/backstage-people";

function displayName(u: { name: string | null; email: string }): string {
  return u.name?.trim() ? u.name : u.email;
}

// Monday-first 6-week grid window for the given month — matches getCalendarMonth
// so overlaid Google events line up with the rendered cells.
export function monthGridRange(year: number, month: number): { from: Date; to: Date } {
  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const mondayOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const from = new Date(firstOfMonth);
  from.setUTCDate(firstOfMonth.getUTCDate() - mondayOffset);
  const to = new Date(from);
  to.setUTCDate(from.getUTCDate() + 6 * 7); // 42 days, exclusive upper bound is fine for timeMax
  return { from, to };
}

// Workspace members who have connected Google (hold a per-user refresh token), so
// their calendar can be overlaid. The bootstrap placeholder is excluded.
export async function listCalendarConnections(
  user: EffectiveUser,
): Promise<{ selfConnected: boolean; members: CalendarConnectionMember[] }> {
  // ACTIVE only — never read a leaver's calendar with their stored token. At another business a
  // person's own Connect Google counts too, if it granted Calendar (§273); Gitwork's is unchanged.
  const gitwork = await isGitworkWorkspace(user.workspaceId);
  const found = await prisma.workspaceMember.findMany({
    where: {
      ...ACTIVE_MEMBER,
      workspaceId: user.workspaceId,
      user: {
        ...seedAccountUserWhere(),
        ...googleConnectedWhere(gitwork),
      },
    },
    include: { user: { select: { id: true, name: true, email: true, ...GOOGLE_CONNECTION_SELECT } } },
    orderBy: { user: { name: "asc" } },
  });
  const members = found.filter((m) => googleConnectionUsable(m.user, { gitwork, needs: ["calendar"] }));
  // Employees first in the picker, contractors and developers apart (§405): the same rule as
  // Staff → People and HR's leave (isGitworkStaff, through their Staff record).
  const facts = members.length ? await staffFactsByUser(user.workspaceId, members.map((m) => m.user.id)) : new Map();

  return {
    selfConnected: members.some((m) => m.user.id === user.id),
    members: members
      .filter((m) => !isSeedAccount({ email: m.user.email, name: m.user.name }))
      .map((m) => ({
        id: m.user.id,
        name: displayName(m.user),
        isSelf: m.user.id === user.id,
        isEmployee: facts.get(m.user.id)?.isGitwork === true,
      })),
  };
}

// Fetch primary-calendar events for the requested connected members over the
// month grid window. Each member's own stored refresh token is used (read-only).
// A member whose token is missing/expired is silently skipped.
export async function getTeamCalendarEvents(
  user: EffectiveUser,
  userIds: string[],
  year: number,
  month: number,
): Promise<TeamCalendarEvent[]> {
  return getCalendarEventsBetween(user, userIds, monthGridRange(year, month));
}

/** The same, over any window. `onUnread` hears about a member whose calendar couldn't be read. */
export async function getCalendarEventsBetween(
  user: EffectiveUser,
  userIds: string[],
  { from, to }: { from: Date; to: Date },
  onUnread?: (userId: string) => void,
): Promise<TeamCalendarEvent[]> {
  if (userIds.length === 0) return [];

  const gitwork = await isGitworkWorkspace(user.workspaceId);
  const members = await prisma.workspaceMember.findMany({
    where: {
      ...ACTIVE_MEMBER,
      workspaceId: user.workspaceId,
      userId: { in: userIds },
      user: googleConnectedWhere(gitwork),
    },
    include: {
      user: { select: { id: true, name: true, email: true, ...GOOGLE_CONNECTION_SELECT } },
    },
  });

  const perMember = await Promise.all(
    members.map(async (m): Promise<TeamCalendarEvent[]> => {
      // Gitwork: the member's googleOAuthRefreshToken on Gitwork's client, as before. Another
      // business: their own connection (§273); one without Calendar is skipped like a missing token.
      const google_ = googleAuthFromRow(m.user, { gitwork, needs: ["calendar"] });
      if (!google_.ok) return [];
      const client = google_.client;
      try {
        const calendar = google.calendar({ version: "v3", auth: client });
        const res = await calendar.events.list({
          calendarId: "primary",
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          singleEvents: true,
          orderBy: "startTime",
          maxResults: 250,
          // ⚠️ Ask for MEETINGS, not everything on the calendar. Without this the API
          // also returns `birthday` and `workingLocation` events — neither is a meeting,
          // both are all-day, and Google marks contact birthdays `visibility: private`,
          // so they arrived here as anonymous all-day "Busy" blocks on the viewer's own
          // row. (Reported live: two "Busy" bars that were one duplicated contact's
          // birthday.) Both types also carry `transparency: transparent`, i.e. Google
          // itself says they do not make you busy.
          eventTypes: ["default", "outOfOffice", "focusTime"],
        });
        const name = displayName(m.user);
        const out: TeamCalendarEvent[] = [];
        for (const ev of res.data.items ?? []) {
          if (ev.status === "cancelled") continue;
          const startRaw = ev.start?.dateTime ?? ev.start?.date;
          const endRaw = ev.end?.dateTime ?? ev.end?.date;
          if (!startRaw) continue;
          const allDay = !ev.start?.dateTime;
          // ⚠️ Mask private titles from COLLEAGUES, never from the person whose calendar
          // it is. The masking exists so one teammate cannot read another's private
          // event titles — applied to your own row it just hides your day from you, and
          // an unlabelled "Busy" on your own calendar reads as a bug in the product
          // rather than as privacy working.
          const isOwnCalendar = m.user.id === user.id;
          const isPrivate = ev.visibility === "private" && !isOwnCalendar;
          const summary = isPrivate ? "Busy" : ev.summary ?? "Busy";
          // Reliable conference link only (hangout / Meet video entry point) —
          // never scrape description/location for other members' events. Null on
          // private events so a masked "Busy" block carries no join link.
          const meetLink = isPrivate
            ? null
            : ev.hangoutLink ??
              ev.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ??
              null;
          out.push({
            id: `${m.user.id}:${ev.id ?? startRaw}`,
            userId: m.user.id,
            userName: name,
            summary,
            start: startRaw,
            end: endRaw ?? startRaw,
            allDay,
            meetLink,
            outOfOffice: ev.eventType === "outOfOffice",
          });
        }
        return out;
      } catch {
        // Token revoked/expired or API error — skip this member rather than failing the whole grid.
        onUnread?.(m.user.id);
        return [];
      }
    }),
  );

  // One absence booked twice (an HR sync plus a hand-made out-of-office) is one
  // absence. Narrow by design — see dedupe-absences.ts for why this can never
  // swallow a meeting.
  return dedupeAbsences(perMember.flat());
}
