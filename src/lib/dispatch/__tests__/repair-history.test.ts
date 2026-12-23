import { describe, expect, it } from "vitest";
import { repairHistory } from "../repair-history";

const text = (t: string) => ({ type: "text", text: t });
const call = (id: string) => ({ type: "tool_use", id, name: "my_work", input: {} });
const result = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok" });
const user = (...content: object[]) => ({ role: "user" as const, content });
const ai = (...content: object[]) => ({ role: "assistant" as const, content });

describe("repairHistory", () => {
  it("leaves a whole chat exactly as it was", () => {
    const chat = [user(text("Hi")), ai(text("Looking"), call("a"), call("b")), user(result("a"), result("b"), text("Last one")), ai(text("Done"))];
    const out = repairHistory(chat);
    out.forEach((m, i) => expect(m).toBe(chat[i]));
  });

  it("drops a call nothing answered, as when a deploy lands mid-answer", () => {
    expect(repairHistory([user(text("Hi")), ai(text("Looking"), call("a")), user(text("Hello?"))])[1].content).toEqual([text("Looking")]);
    expect(repairHistory([user(text("Hi")), ai(call("a"))])[1].content).toEqual([text("(This turn was interrupted.)")]);
  });

  it("drops both halves when another question landed between them", () => {
    const out = repairHistory([user(text("One")), ai(call("a")), user(text("Two")), ai(text("Two's answer")), user(result("a")), ai(text("One's answer"))]);
    expect(JSON.stringify(out)).not.toContain("tool_");
    expect(out.every((m) => (m.content as object[]).length > 0)).toBe(true);
  });

  it("never leaves a message empty, or as thinking alone", () => {
    expect(repairHistory([user(text("Hi")), ai()])[1].content).toEqual([text("(This turn was interrupted.)")]);
    const thinking = { type: "thinking", thinking: "…", signature: "s" };
    expect(repairHistory([user(text("Hi")), ai(thinking, call("a"))])[1].content).toEqual([thinking, text("(This turn was interrupted.)")]);
  });
});
