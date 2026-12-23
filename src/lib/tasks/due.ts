/**
 * Overdue: one rule for a task's due date. A due date is a day, saved as midnight UTC, so
 * comparing it with the clock called everything due today overdue from the first minute.
 */
export function isPastDue(dueDate: string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const pad = (n: number) => String(n).padStart(2, "0");
  // Today where the person is, against the due day as it was picked.
  return dueDate.slice(0, 10) < `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
