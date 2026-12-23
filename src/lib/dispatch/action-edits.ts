/**
 * Changes a person makes to something Dispatch proposed, before they confirm it (pure, tested).
 *
 * The iOS app shows a proposed task as a short card; "Create Task" opens a sheet with its title,
 * owner and due date filled in, and the person can change them before it is made. Only those
 * fields can change, only on the three kinds of action that carry them, and never in a way the
 * proposal itself couldn't: a new task is still the asker's or nobody's (the executor checks
 * that again), and a task update still goes through `mayChangeTask` when it runs.
 */
import { z } from "zod";
import { TASK_STATUSES } from "@/types/tasks";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const actionEditsSchema = z
  .object({
    /** create_tasks / create_subtasks: one entry per proposed task, in the same order. */
    tasks: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(200).optional(),
            dueDate: isoDate.nullable().optional(),
            assignToMe: z.boolean().optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    /** update_task */
    title: z.string().trim().min(1).max(200).optional(),
    dueDate: isoDate.nullable().optional(),
    status: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
  })
  .strict();

export type ActionEdits = z.infer<typeof actionEditsSchema>;

export class ActionEditError extends Error {
  readonly status = 400;
}

type Payload = Record<string, unknown>;

/**
 * The stored payload with the person's edits applied. Throws `ActionEditError` (400) when the
 * edits don't fit the action: the wrong kind, a task list of a different length, or fields that
 * belong to another kind.
 */
export function applyActionEdits(kind: string, payload: Payload, edits: ActionEdits, askerId: string): Payload {
  const hasTaskList = edits.tasks !== undefined;
  const hasUpdate = edits.title !== undefined || edits.dueDate !== undefined || edits.status !== undefined;
  if (!hasTaskList && !hasUpdate) return payload;

  if (kind === "create_tasks" || kind === "create_subtasks") {
    if (hasUpdate) throw new ActionEditError("Edit each new task in `tasks`.");
    const stored = Array.isArray(payload.tasks) ? (payload.tasks as Payload[]) : [];
    const list = edits.tasks ?? [];
    if (list.length !== stored.length) throw new ActionEditError("The edits don't match the proposed tasks.");
    return {
      ...payload,
      tasks: stored.map((task, i) => {
        const edit = list[i];
        const next: Payload = { ...task };
        if (edit.title !== undefined) next.title = edit.title;
        if (edit.dueDate === null) delete next.dueDate;
        else if (edit.dueDate !== undefined) next.dueDate = edit.dueDate;
        // Only ever the asker or nobody: the same rule the proposal was made under.
        if (edit.assignToMe !== undefined) next.assigneeIds = edit.assignToMe ? [askerId] : [];
        return next;
      }),
    };
  }

  if (kind === "update_task") {
    if (hasTaskList) throw new ActionEditError("This change edits one task, not a list.");
    const next: Payload = { ...payload };
    if (edits.title !== undefined) next.title = edits.title;
    if (edits.dueDate !== undefined) next.dueDate = edits.dueDate;
    if (edits.status !== undefined) next.status = edits.status;
    return next;
  }

  throw new ActionEditError("This can't be edited.");
}
