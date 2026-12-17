/**
 * The Calendars picker's groups (§405): employees first, then contractors, developers and anyone
 * with no Staff record. `isEmployee` is `isGitworkStaff` from their Staff record, worked out on the
 * server, so the picker, Staff → People and HR's leave agree. You are always in the main list.
 * With nobody marked an employee (a business that hasn't filled in Staff) it's one plain list.
 */
export function splitCalendarPicker<T extends { isEmployee: boolean; isSelf: boolean }>(
  members: T[],
): { grouped: boolean; employees: T[]; others: T[] } {
  if (!members.some((m) => m.isEmployee)) return { grouped: false, employees: members, others: [] };
  return {
    grouped: true,
    employees: members.filter((m) => m.isEmployee || m.isSelf),
    others: members.filter((m) => !m.isEmployee && !m.isSelf),
  };
}
