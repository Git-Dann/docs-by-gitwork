import { describe, expect, it } from "vitest";
import { actionEditsSchema, applyActionEdits, ActionEditError } from "../action-edits";

const tasks = { tasks: [{ title: "A", assigneeIds: ["me"], dueDate: "2027-01-05" }, { title: "B", assigneeIds: [] }] };

describe("applyActionEdits", () => {
  it("changes a new task's title, date and owner, index by index", () => {
    const next = applyActionEdits("create_tasks", tasks, { tasks: [{ title: "A2", dueDate: null, assignToMe: false }, { dueDate: "2027-02-01", assignToMe: true }] }, "me");
    expect(next.tasks).toEqual([
      { title: "A2", assigneeIds: [] },
      { title: "B", assigneeIds: ["me"], dueDate: "2027-02-01" },
    ]);
  });

  it("refuses a task list of a different length", () => {
    expect(() => applyActionEdits("create_tasks", tasks, { tasks: [{ title: "only one" }] }, "me")).toThrow(ActionEditError);
  });

  it("can only make a new task the asker's or nobody's: there is no field for anyone else", () => {
    expect(actionEditsSchema.safeParse({ tasks: [{ assigneeIds: ["ali"] }] }).success).toBe(false);
    const next = applyActionEdits("create_subtasks", { parentId: "p", tasks: [{ title: "x" }] }, { tasks: [{ assignToMe: true }] }, "me");
    expect((next.tasks as { assigneeIds: string[] }[])[0].assigneeIds).toEqual(["me"]);
  });

  it("changes an update's title, date and status", () => {
    const next = applyActionEdits("update_task", { taskId: "t1", status: "BLOCKED" }, { status: "IN_PROGRESS", dueDate: null, title: "New" }, "me");
    expect(next).toEqual({ taskId: "t1", status: "IN_PROGRESS", dueDate: null, title: "New" });
  });

  it("refuses edits on any other kind, and fields from the wrong kind", () => {
    for (const kind of ["comment", "flag", "slack_post", "foundry"]) {
      expect(() => applyActionEdits(kind, {}, { title: "x" }, "me")).toThrow("This can't be edited.");
    }
    expect(() => applyActionEdits("update_task", {}, { tasks: [] }, "me")).toThrow(ActionEditError);
    expect(() => applyActionEdits("create_tasks", tasks, { title: "x" }, "me")).toThrow(ActionEditError);
  });

  it("no edits leaves the payload as it was", () => {
    expect(applyActionEdits("comment", { body: "hi" }, {}, "me")).toEqual({ body: "hi" });
  });

  it("the schema refuses unknown fields, bad dates and unknown statuses", () => {
    expect(actionEditsSchema.safeParse({ taskId: "other" }).success).toBe(false);
    expect(actionEditsSchema.safeParse({ dueDate: "tomorrow" }).success).toBe(false);
    expect(actionEditsSchema.safeParse({ status: "SHIPPED_TO_MARS" }).success).toBe(false);
    expect(actionEditsSchema.safeParse({ tasks: [{ title: "" }] }).success).toBe(false);
  });
});
