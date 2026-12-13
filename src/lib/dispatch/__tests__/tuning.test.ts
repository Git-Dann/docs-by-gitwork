import { describe, expect, it } from "vitest";
import { chatTimeline } from "@/server/dispatch/assistant/timeline";
import { CAUSE_FIX, CAUSE_LABEL, ROOT_CAUSES, asCause, chatTurns, isQuestionRow, matchTurn, summarise } from "../tuning";

const q = (text: string) => ({ role: "user", content: [{ type: "text", text: "<chat_context>ctx</chat_context>" }, { type: "text", text }] });
const a = (text: string, ...tools: string[]) => ({
  role: "assistant",
  content: [...(text ? [{ type: "text", text }] : []), ...tools.map((name, i) => ({ type: "tool_use", id: `t${i}`, name, input: {} }))],
});
const results = (body: string, nudge?: string) => ({
  role: "user",
  content: [{ type: "tool_result", tool_use_id: "t0", content: body }, ...(nudge ? [{ type: "text", text: nudge }] : [])],
});

const CHAT = [
  q("What's our refund policy?"),
  a("", "library_search"),
  results('<source kind="library" id="f1#3">Refunds within 30 days</source><source kind="library" id="list">…</source>', "That was your last lookup. Answer now."),
  a("Refunds are within 30 days.", "library_read"),
  results('<source kind="library" id="f2">Terms</source><source kind="library" id="f1#4">more</source>'),
  a("See the terms too."),
  q("And for Wedge?"),
  a("Wedge has its own terms."),
];

describe("chatTurns", () => {
  it("splits a chat into question and answer turns, with the tools and library entries each used", () => {
    const turns = chatTurns(CHAT);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toEqual({
      question: "What's our refund policy?",
      answer: "Refunds are within 30 days.\n\nSee the terms too.",
      tools: ["library_search", "library_read"],
      library: ["f1", "f2"],
    });
    expect(turns[1]).toMatchObject({ question: "And for Wedge?", answer: "Wedge has its own terms.", tools: [], library: [] });
  });

  it("the 'last lookup' nudge riding on tool results is not a question", () => {
    expect(isQuestionRow(CHAT[2])).toBe(false);
    expect(isQuestionRow(CHAT[0])).toBe(true);
    expect(isQuestionRow({ role: "user", content: [{ type: "text", text: "<chat_context>only</chat_context>" }] })).toBe(false);
  });

  it("the panel's timeline counts the same questions, so a rating's turn lines up", () => {
    const timeline = chatTimeline(
      CHAT.map((r, i) => ({ ...r, createdAt: new Date(Date.UTC(2026, 11, 13, 9, 0, i)) })),
      [],
    );
    expect(timeline.filter((t) => t.type === "question").map((t) => ("text" in t ? t.text : ""))).toEqual(["What's our refund policy?", "And for Wedge?"]);
  });
});

describe("matchTurn", () => {
  const turns = chatTurns(CHAT);
  it("takes the counted turn when its answer matches", () => {
    expect(matchTurn(turns, 1, "Wedge has its own")).toBe(1);
    expect(matchTurn(turns, 0)).toBe(0);
  });
  it("finds the right one when the panel's count drifted (a question refused before it was saved)", () => {
    expect(matchTurn(turns, 2, "Wedge has its own terms.")).toBe(1);
    // Streamed text has no paragraph break where the stored turns are joined: whitespace is ignored.
    expect(matchTurn(turns, 1, "Refunds are within 30 days.See the terms")).toBe(0);
  });
  it("refuses an answer that isn't in the chat", () => {
    expect(matchTurn(turns, 0, "Something else entirely")).toBe(-1);
    expect(matchTurn(turns, 5)).toBe(-1);
  });
});

describe("review vocabulary", () => {
  it("every cause has a label and a fix", () => {
    for (const c of ROOT_CAUSES) {
      expect(CAUSE_LABEL[c]).toBeTruthy();
      expect(CAUSE_FIX[c]).toBeTruthy();
    }
    expect(asCause("outdated")).toBe("outdated");
    expect(asCause("nonsense")).toBeNull();
  });

  it("summarise counts helpful, waiting and resolved", () => {
    expect(summarise([])).toEqual({ rated: 0, helpful: 0, helpfulPct: null, needsReview: 0, resolved: 0 });
    expect(
      summarise([
        { rating: "up", status: "resolved" },
        { rating: "up", status: "resolved" },
        { rating: "down", status: "open" },
        { rating: "down", status: "resolved" },
      ]),
    ).toEqual({ rated: 4, helpful: 2, helpfulPct: 50, needsReview: 1, resolved: 1 });
  });
});
