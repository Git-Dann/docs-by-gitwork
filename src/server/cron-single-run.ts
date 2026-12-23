import { prisma } from "@/lib/prisma";

/**
 * Head-room added to the caller's `timeoutMs` for the transaction that holds the lock, so a job
 * that runs right up to its own limit doesn't also hit Prisma's transaction timeout.
 */
const LOCK_MARGIN_MS = 60_000;

/**
 * Run `fn` only if no other process is running the same `key` right now; otherwise return null.
 *
 * For a scheduled job that may be triggered twice at once, e.g. a line in two crontabs (the
 * repo-managed one and an old hand-installed one). Holds a transaction-scoped Postgres advisory
 * lock for the length of `fn`, so the second caller skips instead of repeating the work. It does
 * not queue: a skipped run is simply not needed, because the one holding the lock did it.
 *
 * Why a transaction: Prisma pools connections, and an advisory lock belongs to one connection.
 * An interactive `$transaction` is the only way Prisma guarantees every statement (here the lock
 * and its release at commit) runs on the same connection, so a session-level
 * pg_advisory_lock/unlock pair would be no safer. `timeoutMs` is the job's expected limit.
 *
 * ⚠️ When `fn` outlasted the transaction's timeout, Prisma rolled the transaction back (so the
 * lock went early) and then threw P2028 at the commit — so a backup that had SUCCEEDED, slowly,
 * answered 500. Now the transaction gets LOCK_MARGIN_MS beyond the job's limit, and if it still
 * expires after `fn` finished, `fn`'s result is returned: the work was done, and the only loss
 * was the lock's last few moments. An error from `fn` itself is still thrown as before.
 */
export async function runOnce<T>(key: string, fn: () => Promise<T>, timeoutMs = 25_000): Promise<T | null> {
  let done: { value: T } | null = null;
  try {
    return await prisma.$transaction(
      async (tx) => {
        // pg_try_advisory_xact_lock returns a boolean, so $queryRaw (unlike the void
        // pg_advisory_xact_lock, which must go through $executeRaw).
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${`cron:${key}`})) AS locked`;
        if (!rows[0]?.locked) return null;
        const value = await fn();
        done = { value };
        return value;
      },
      { timeout: timeoutMs + LOCK_MARGIN_MS, maxWait: 5_000 },
    );
  } catch (err) {
    // `done` is set inside the callback, which TypeScript can't see from here.
    const finished = done as { value: T } | null;
    if (finished) {
      console.warn(`[cron-single-run] ${key} finished after its lock's transaction closed; returning its result`, err);
      return finished.value;
    }
    throw err;
  }
}
