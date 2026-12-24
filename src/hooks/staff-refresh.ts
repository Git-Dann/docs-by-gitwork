import type { QueryClient } from "@tanstack/react-query";

/**
 * After anything that changes a person or where they're placed: refresh every screen that shows
 * them. People and their profile, Developers and Hiring, and the Portal pages listing a client's
 * developers all read the same record, so one list here beats each hook remembering its own.
 *
 * ⚠️ Never a bare `["staff"]` invalidation. That refetches the open personal-details read, which
 * the HR access log records as a second look nobody took (§94).
 *
 * `gone` is a record that was just deleted or merged away: asking for it again would flash
 * "not found" before the page moves on.
 */
export function refreshStaff(qc: QueryClient, gone?: string): Promise<unknown> {
  return qc.invalidateQueries({
    predicate: ({ queryKey: key }) => {
      if (gone && key.includes(gone)) return false;
      if (key[0] === "staff") return key[1] !== "personal";
      return key[0] === "codeclear" || key[0] === "client" || key[0] === "clients";
    },
  });
}
