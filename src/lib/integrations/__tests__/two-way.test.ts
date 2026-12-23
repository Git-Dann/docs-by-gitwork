/** The pure half of two-way sync (CLAUDE.md §447). */
import { describe, expect, it } from "vitest";
import { currentHolds, holdDifferences, isStuck, parseHolds, toSend } from "../holds";
import { adfToText } from "../jira-map";
import { pickPriority, planStatus, type JiraTransition } from "../jira-write";
import { markdownToAdf, wouldLose } from "../markdown-adf";

describe("holds", () => {
  const theirs = { title: "A", status: "TODO", description: null };
  it("what differed at the start isn't sent, until somebody edits it", () => {
    const ours = { ...theirs, description: "Our notes" };
    const holds = holdDifferences(ours, theirs);
    expect(toSend(theirs, ours, holds)).toEqual({});
    expect(toSend(theirs, { ...ours, description: "Our better notes", title: "B" }, holds)).toEqual({ description: "Our better notes", title: "B" });
  });
  it("lapse when the two agree or the card moves on", () => {
    const holds = { title: { value: "X", why: "no" }, status: { value: "DONE" } };
    expect(currentHolds(holds, { title: "X", status: "DONE" }, theirs)).toEqual(holds);
    expect(currentHolds(holds, { title: "A", status: "DOING" }, theirs)).toEqual({});
    expect(isStuck(holds)).toBe(true);
    expect(isStuck({ status: { value: "DONE" } })).toBe(false);
  });
  it("reads only what it wrote", () => {
    expect(parseHolds({ a: { value: null, why: 4 }, b: 1, c: { value: {} }, d: { value: "x", why: "y" } })).toEqual({ a: { value: null }, d: { value: "x", why: "y" } });
    expect(parseHolds([1])).toEqual({});
  });
});

describe("markdownToAdf", () => {
  it.each([
    "Plain words",
    "One\ntwo\n\nThree",
    "# Title\n\nBody with **bold**, _slanted_, `code` and [a link](https://a.test/x?y=1)",
    "- one\n- two\n  - nested\n  - again\n- three",
    "1. one\n2. two\n   - nested under two\n3. three",
    "```\nconst a = `b`;\n\nif (a) {}\n```",
    "> quoted\n\nafter",
    "Above\n\n---\n\nBelow",
    "snake_case_name and 2 * 3 * 4",
  ])("comes back from Jira as it went: %j", (text) => expect(adfToText(markdownToAdf(text))).toBe(text));

  it("only builds what Jira accepts", () => {
    const [list] = markdownToAdf("- # Heading\n- > quote\n- - deep").content;
    expect(list.content!.map((i) => i.content!.map((c) => c.type))).toEqual([["paragraph"], ["paragraph"], ["paragraph", "bulletList"]]);
    expect(markdownToAdf("**`x`**").content[0].content).toEqual([{ type: "text", text: "x", marks: [{ type: "code" }] }]);
    expect(JSON.stringify(markdownToAdf("[x](javascript:alert(1)) <script>alert(1)</script> ![i](data:image/png;base64,AA)"))).not.toMatch(/"href"/);
    expect(JSON.stringify(markdownToAdf("```\n```"))).not.toContain('"text":""');
    expect(markdownToAdf("")).toEqual({ type: "doc", version: 1, content: [] });
  });
});

it("names what sending a description would delete", () => {
  const doc = (n: unknown) => ({ type: "doc", content: [n] });
  expect(wouldLose(null)).toBeNull();
  expect(wouldLose(markdownToAdf("# A\n\n- **b** `c` [d](https://a.test)"))).toBeNull();
  expect(wouldLose(doc({ type: "table", content: [] }))).toBe("a table");
  expect(wouldLose(doc({ type: "paragraph", content: [{ type: "mention" }] }))).toBe("a mention of someone");
  expect(wouldLose(doc({ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "strike" }] }] }))).toBe("struck-through text");
  expect(wouldLose(doc({ type: "constructor" }))).toBe("formatting Foundry doesn't have");
  let deep: unknown = { type: "text", text: "x" };
  for (let i = 0; i < 200; i++) deep = { type: "blockquote", content: [deep] };
  expect(wouldLose(deep)).toBeTruthy();
});

describe("planStatus", () => {
  const st = (name: string, key: string) => ({ name, statusCategory: { key } });
  const go = (id: string, name: string, key: string, needs: string[] = []): JiraTransition => ({ id, name, to: st(name, key), needs });
  const TODO = st("To Do", "new");
  const simple = [go("1", "To Do", "new"), go("2", "In Progress", "indeterminate"), go("3", "Done", "done")];

  it("takes the one step there", () => {
    expect(planStatus(TODO, "DONE", simple)).toEqual({ kind: "move", transitionId: "3" });
    expect(planStatus(TODO, "TODO", simple)).toEqual({ kind: "nothing" });
  });
  it("uses the nearest thing when the workflow has no such status, and stays put if it's there already", () => {
    expect(planStatus(TODO, "IN_REVIEW", simple)).toEqual({ kind: "move", transitionId: "2" });
    expect(planStatus(st("In Progress", "indeterminate"), "IN_REVIEW", simple)).toEqual({ kind: "nothing" });
    expect(planStatus(TODO, "BACKLOG", simple)).toEqual({ kind: "nothing" });
  });
  it("never cancels an issue to finish it", () => {
    expect(planStatus(TODO, "DONE", [go("9", "Won't Do", "done")])).toMatchObject({ kind: "refused" });
    expect(planStatus(TODO, "DONE", [go("9", "Cancelled", "done"), go("3", "Done", "done")])).toEqual({ kind: "move", transitionId: "3" });
  });
  it("asks rather than guesses", () => {
    expect(planStatus(TODO, "DONE", [go("2", "In Progress", "indeterminate")])).toEqual({ kind: "refused", why: "Jira's workflow can't move this from To Do to Done in one step." });
    expect(planStatus(TODO, "DONE", [go("4", "Live in UK", "done"), go("5", "Live in US", "done")])).toEqual({ kind: "refused", why: "Jira has more than one status for Done (Live in UK, Live in US). Move it in Jira." });
    expect(planStatus(TODO, "DONE", [go("3", "Done", "done", ["Resolution"])])).toEqual({ kind: "refused", why: "Jira asks for Resolution when moving this to Done. Move it in Jira." });
    expect(planStatus(TODO, "DONE", [go("3", "Done", "done", ["Resolution"]), go("6", "Done", "done")])).toEqual({ kind: "move", transitionId: "6" });
  });
  it("follows the client's own mapping", () => {
    expect(planStatus(TODO, "UI_DONE", [...simple, go("7", "Design signed off", "indeterminate")], { statuses: { "design signed off": "UI_DONE" } })).toEqual({ kind: "move", transitionId: "7" });
  });
});

it("picks a priority the issue may have, or none", () => {
  const jira = ["Highest", "High", "Medium", "Low", "Lowest"].map((name, i) => ({ id: String(i + 1), name }));
  expect(["HIGH", "MEDIUM", "LOW"].map((p) => pickPriority(p, jira))).toEqual(["2", "3", "4"]);
  expect(pickPriority("HIGH", [{ id: "1", name: "Blocker" }])).toBe("1");
  expect(pickPriority("MEDIUM", [{ id: "1", name: "Zebra" }])).toBeNull();
});
