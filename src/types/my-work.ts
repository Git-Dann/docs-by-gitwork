/** My work (§282): a person's own to-dos and lists. Private to their owner. */

export const MY_WORK_STATUSES = ["TODO", "DOING", "DONE"] as const;
export type MyWorkStatus = (typeof MY_WORK_STATUSES)[number];

export interface MyWorkItemDTO {
  id: string;
  title: string;
  note: string | null;
  listId: string | null;
  /** "YYYY-MM-DD", the owner's own calendar day. */
  dueDate: string | null;
  /** "HH:MM", 24-hour. */
  dueTime: string | null;
  repeat: "DAILY" | "WEEKDAYS" | "WEEKLY" | "MONTHLY" | null;
  status: MyWorkStatus;
  orderKey: number;
  completedAt: string | null;
  /** COMMITMENT: accepted from a suggestion Commitments found (§365). */
  source: "MANUAL" | "DESK" | "SLACK" | "COMMITMENT";
  createdAt: string;
}

export interface MyWorkListDTO {
  id: string;
  name: string;
  orderKey: number;
}

export interface MyWorkSnapshot {
  items: MyWorkItemDTO[];
  lists: MyWorkListDTO[];
}
