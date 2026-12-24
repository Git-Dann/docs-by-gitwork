import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/server/tasks-standup.ts", "utf8");
const body = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));

describe("the standup preview", () => {
  it("⚠️ reads the same tasks the Slack post does, so nothing goes to a client it didn't show", () => {
    const read = 'listTasks(user, { assigneeId: "me", includeSubtasks: true })';
    expect(body("async function postStandupToSlack", "allGroups")).toContain(read);
    const myDay = body("export async function getMyDay", "\n}\n");
    expect(myDay).toContain(read);
    expect(myDay).toContain("posting: { doing: posting.doing, done: posting.done }");
  });
});
