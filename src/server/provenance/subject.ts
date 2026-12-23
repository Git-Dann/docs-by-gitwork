// Provenance — what counts as "the same subject" when one mark supersedes another (§430).
// Pure, so the issue path and the schedule path agree and both can be tested without a DB.

import type { Prisma } from "@prisma/client";

/** What identifies a mark's subject (§430). */
export interface SubjectKey {
  clientId: string | null;
  subjectName: string;
  subjectRepo: string | null;
  subjectUrl: string | null;
}

/**
 * The Prisma filter for "marks of the same subject" (§430): the same client (null-safe), the
 * same name, and the repo when the subject has one, else its URL. A subject with neither is
 * matched on its name, within the same client only.
 */
export function sameSubjectWhere(subject: SubjectKey) {
  return {
    clientId: subject.clientId ?? null,
    subjectName: subject.subjectName,
    ...(subject.subjectRepo
      ? { subjectRepo: subject.subjectRepo }
      : subject.subjectUrl
        ? { subjectRepo: null, subjectUrl: subject.subjectUrl }
        : { subjectRepo: null, subjectUrl: null }),
  } satisfies Prisma.CountermarkWhereInput;
}

/** The in-memory twin of `sameSubjectWhere`. */
export function isSameSubject(a: SubjectKey, b: SubjectKey): boolean {
  if ((a.clientId ?? null) !== (b.clientId ?? null) || a.subjectName !== b.subjectName) return false;
  if (a.subjectRepo || b.subjectRepo) return a.subjectRepo === b.subjectRepo;
  return (a.subjectUrl ?? null) === (b.subjectUrl ?? null);
}
