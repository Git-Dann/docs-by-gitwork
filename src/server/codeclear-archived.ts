/**
 * Which developers in Code belong to people who have left.
 *
 * One rule, for People, Developers, Pipeline, the Overview and HR's reminders:
 *   - a record linked to a login (`memberId`) has left when that membership is archived, whatever
 *     email is typed on the record. This is derived, never stored twice, so restoring the member
 *     brings the record back with them;
 *   - a record with no login has left when it was archived from Staff (`archivedAt`), or when its
 *     email belongs to someone whose membership here has gone (purged after the 30 days, which
 *     clears the link, or removed before archiving existed). Without that second case a developer
 *     would silently reappear on the active roster the day their 30 days ran out.
 *
 * ⚠️ Known limit: once the 30 days are up, a record with no email, or one that differs from the
 * address they signed in with, can't be matched and comes back as someone with no login.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function archivedTeamEmails(workspaceId: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        // includes-archived: this query exists to find them.
        { memberships: { some: { workspaceId, archivedAt: { not: null } } } },
        { memberships: { none: { workspaceId } } },
      ],
    },
    select: { email: true },
  });
  return users.map((u) => u.email.trim().toLowerCase()).filter(Boolean);
}

function emailMatches(emails: string[]): Prisma.CandidateWhereInput[] {
  // `mode: insensitive` on equals, one per address: Candidate.email is typed by
  // hand and is frequently capitalised differently from the Google sign-in.
  return emails.map((e) => ({ email: { equals: e, mode: "insensitive" } }));
}

/**
 * Records on the active roster: everyone whose person has NOT left.
 *
 * ⚠️ A record with no email must be matched explicitly. In SQL `NOT (email = 'x')` is NULL,
 * not true, when email is NULL, so a bare NOT hid every no-email record from Developers and
 * Staff → People. That is how Hassaan's old card (no email, nine placements) vanished and
 * he was given a second record (Nov 2026).
 */
export function activeDeveloperWhere(emails: string[]): Prisma.CandidateWhereInput {
  return {
    OR: [
      { member: { is: { archivedAt: null } } },
      {
        memberId: null,
        archivedAt: null,
        ...(emails.length ? { OR: [{ email: null }, { NOT: { OR: emailMatches(emails) } }] } : {}),
      },
    ],
  };
}

/**
 * Developer records only. Since Staff (CLAUDE.md §87) a Candidate row can be anyone on
 * the team. A record is a developer's when it has a GitHub handle (how every developer
 * card was made before Staff) OR it's marked as one (`isDeveloper`: invited as a
 * developer, or switched on in their Staff profile).
 *
 * ⚠️ Not the permission role. Everyone signs in as DEVELOPER (§57.6), so a role-based
 * rule listed every new hire, developer or not. The role was used briefly (Nov 2026);
 * `backfillDeveloperFlags` turned what it said into the flag once, for the people already here.
 *
 * Every developer-facing list — Developers, Pipeline, the Overview's counts, and the
 * iOS Dev Directory, which reads the same endpoint — filters on this.
 */
export const DEVELOPER_ROLE = "DEVELOPER";
export const DEVELOPER_RECORD: Prisma.CandidateWhereInput = {
  OR: [{ githubHandle: { not: null } }, { isDeveloper: true }],
};

/** A developer whose card can't do its job yet: no GitHub handle, or no main stack. */
export const MISSING_DEVELOPER_DETAILS: Prisma.CandidateWhereInput = {
  OR: [{ githubHandle: null }, { primaryStack: "" }],
};

/** The same rule for a record already loaded. */
export function isDeveloperRecord(r: { githubHandle: string | null; isDeveloper: boolean | null }): boolean {
  return Boolean(r.githubHandle) || r.isDeveloper === true;
}

/** Only the records whose person has left: exactly those `activeDeveloperWhere` leaves out. */
export function archivedDeveloperWhere(emails: string[]): Prisma.CandidateWhereInput {
  return {
    OR: [
      { member: { is: { archivedAt: { not: null } } } },
      { memberId: null, OR: [{ archivedAt: { not: null } }, ...emailMatches(emails)] },
    ],
  };
}
