/**
 * Data-protection requests (CLAUDE.md §425): the shapes and the rules, pure so they are tested.
 * The database side is src/server/privacy/requests.ts.
 */

import { z } from "zod";

export const PRIVACY_REQUEST_KINDS = ["ACCESS", "DELETE", "CORRECT", "OPT_OUT", "OTHER"] as const;
export const PRIVACY_REQUEST_SOURCES = ["ACCOUNT", "FORM", "GPC", "EMAIL"] as const;
export const PRIVACY_REQUEST_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "REFUSED"] as const;

export type PrivacyRequestKind = (typeof PRIVACY_REQUEST_KINDS)[number];
export type PrivacyRequestSource = (typeof PRIVACY_REQUEST_SOURCES)[number];
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export const KIND_LABELS: Record<PrivacyRequestKind, string> = {
  ACCESS: "See my data",
  DELETE: "Delete my data",
  CORRECT: "Correct my data",
  OPT_OUT: "Opt out of sale or sharing",
  OTHER: "Something else",
};

export const SOURCE_LABELS: Record<PrivacyRequestSource, string> = {
  ACCOUNT: "Account settings",
  FORM: "Public form",
  GPC: "Browser signal (GPC)",
  EMAIL: "Email",
};

export const STATUS_LABELS: Record<PrivacyRequestStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  DONE: "Done",
  REFUSED: "Refused",
};

/**
 * One month, the UK and EU GDPR deadline (Article 12(3)), counted as 30 days to keep it simple and
 * never late. California allows 45 days (Cal. Civ. Code section 1798.130(a)(2)); the shorter one is used
 * for everyone.
 */
export const PRIVACY_REQUEST_DUE_DAYS = 30;

export function privacyRequestDueAt(from: Date): Date {
  return new Date(from.getTime() + PRIVACY_REQUEST_DUE_DAYS * 24 * 60 * 60 * 1000);
}

export function isClosedStatus(status: string): boolean {
  return status === "DONE" || status === "REFUSED";
}

/** Overdue: still open past its due date. A closed request is never overdue. */
export function isOverdue(row: { status: string; dueAt: Date | string }, now: Date = new Date()): boolean {
  if (isClosedStatus(row.status)) return false;
  return new Date(row.dueAt).getTime() < now.getTime();
}

/** Open ones first by due date (most urgent at the top), then closed ones newest first. */
export function sortPrivacyRequests<T extends { status: string; dueAt: Date | string; createdAt: Date | string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ca = isClosedStatus(a.status);
    const cb = isClosedStatus(b.status);
    if (ca !== cb) return ca ? 1 : -1;
    if (!ca) return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

/** The public form's body. `website` is a honeypot. */
export const publicPrivacyRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
    name: z.string().trim().max(200).optional(),
    kind: z.enum(PRIVACY_REQUEST_KINDS),
    details: z.string().trim().max(4000).optional(),
    /** "California resident", "customer of a business on Foundry", etc. Free text, optional. */
    relationship: z.string().trim().max(200).optional(),
    turnstileToken: z.string().max(4096).optional(),
    website: z.string().max(500).optional(),
  })
  .strict();

export type PublicPrivacyRequestInput = z.infer<typeof publicPrivacyRequestSchema>;

/** A platform admin's change to one request. */
export const privacyRequestUpdateSchema = z
  .object({
    status: z.enum(PRIVACY_REQUEST_STATUSES).optional(),
    resolution: z.string().max(8000).nullable().optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || v.resolution !== undefined, { message: "Nothing to change." });

/** Logging a request that arrived by email, from the console. */
export const manualPrivacyRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
    kind: z.enum(PRIVACY_REQUEST_KINDS),
    details: z.string().trim().max(4000).optional(),
    receivedAt: z.string().datetime().optional(),
  })
  .strict();

/** The form's free-text fields, joined into the request's `details`. */
export function composeDetails(input: { name?: string; relationship?: string; details?: string; gpc?: boolean }): string | null {
  const parts = [
    input.name ? `Name given: ${input.name}` : null,
    input.relationship ? `Relationship: ${input.relationship}` : null,
    input.gpc ? "The browser sent a Global Privacy Control signal." : null,
    input.details ? input.details : null,
  ].filter(Boolean);
  return parts.length ? parts.join("\n") : null;
}

/** What the console shows for one request. Dates as ISO strings. */
export interface PrivacyRequestRow {
  id: string;
  userId: string | null;
  email: string;
  workspaceId: string | null;
  workspaceName: string | null;
  kind: PrivacyRequestKind;
  source: PrivacyRequestSource;
  status: PrivacyRequestStatus;
  dueAt: string;
  details: string | null;
  resolution: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The account this email belongs to today, if any (so the admin can see who it is). */
  accountExists: boolean;
  /** Has the account already been erased? */
  accountErased: boolean;
}
