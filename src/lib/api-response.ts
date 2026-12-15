import { NextResponse } from "next/server";
import { ZodError } from "zod";

/**
 * `headers` is optional and additive — existing callers are unaffected.
 *
 * Added so the public scan endpoint can advertise the rate limit it actually
 * enforces. Pulse's own `api_rate_limit_headers` check WARNS every scanned site
 * for omitting these, so sending none was the plainest hypocrisy in the audit.
 */
export function apiOk<T>(data: T, init?: { status?: number; headers?: Record<string, string> }) {
  return NextResponse.json(data, {
    status: init?.status ?? 200,
    ...(init?.headers ? { headers: init.headers } : {}),
  });
}

export function apiError(message: string, status = 500, details?: unknown) {
  return NextResponse.json(
    {
      error: message,
      details,
    },
    {
      status,
    },
  );
}

export function fromError(error: unknown) {
  if (error instanceof ZodError) {
    return apiError(describeValidation(error), 400, error.issues);
  }

  // Errors that carry their own HTTP status (e.g. UnauthorizedError, ForbiddenError)
  if (error instanceof Error) {
    const maybeStatus = (error as unknown as { status?: unknown }).status;
    if (typeof maybeStatus === "number") {
      return apiError(error.message, maybeStatus);
    }
  }

  // A 500 is a bug or an outage, so it is logged and reported, never only shown (§353). Until
  // Dec 2026 a caught error became a 500 that nobody saw: it never reached `onRequestError`,
  // because the route had caught it, and it wasn't logged.
  console.error("[api] unhandled error in a route:", error);
  try {
    caughtErrorReporter?.(error);
  } catch {
    // Reporting must never turn one error into two.
  }
  // Prisma's messages name tables, columns and query shapes, so they stay in the logs. Other
  // messages are kept: many routes throw a plain Error with a sentence written for the person.
  if (isDatabaseError(error)) return apiError("Something went wrong on our side. It has been logged.", 500);
  const message = error instanceof Error ? error.message : "Unexpected server error";
  return apiError(message, 500);
}

/** A Prisma client error (known, unknown, validation, init or panic). */
export function isDatabaseError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return typeof name === "string" && name.startsWith("PrismaClient");
}

type CaughtErrorReporter = (error: unknown) => void;
let caughtErrorReporter: CaughtErrorReporter | null = null;

/**
 * Server only: src/instrumentation-node.ts registers the ops-alert reporter here, so this file
 * stays free of server imports (it is also loaded in component tests).
 */
export function setCaughtErrorReporter(reporter: CaughtErrorReporter | null): void {
  caughtErrorReporter = reporter;
}

/**
 * "Validation failed" alone told the person on the other end nothing — not which field,
 * not why — and most callers render `error` straight onto the screen. A client logging a
 * 258-character request on PollenIQ's wiki saw exactly those two words and gave up. Name
 * the first offending field and the reason; the full list stays in `details`.
 */
export function describeValidation(error: ZodError): string {
  const first = error.issues[0];
  if (!first) return "Validation failed";
  const field = first.path.map(String).join(".");
  return field ? `Validation failed: ${field} — ${first.message}` : `Validation failed: ${first.message}`;
}
