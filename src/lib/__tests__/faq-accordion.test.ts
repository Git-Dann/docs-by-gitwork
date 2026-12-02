/** Questions on a Page fold open (§184): what counts as a question, and where its answer ends. */
import { describe, expect, it } from "vitest";
import { plainQuestion, splitQuestions } from "../wiki-pages/faq-accordion";
import { FAQ_TEMPLATE } from "../wiki-pages/faq-template";

describe("splitQuestions", () => {
  it("folds H3 questions under an H2 topic, each answer up to the next question", () => {
    expect(splitQuestions("## Signing in\n\n### How do I get access?\n\nAsk us.\n\n### I forgot my password?\n\nReset it.\n\n- Step one")).toEqual([
      { kind: "text", markdown: "## Signing in" },
      {
        kind: "questions",
        items: [
          { question: "How do I get access?", answer: "Ask us." },
          { question: "I forgot my password?", answer: "Reset it.\n\n- Step one" },
        ],
      },
    ]);
  });

  it("a topic heading ends the answer; a deeper heading stays inside it", () => {
    const chunks = splitQuestions("### Who owns it?\n\nCampfire.\n\n#### Detail\n\nMore.\n\n## Releases\n\nText");
    expect(chunks).toEqual([
      { kind: "questions", items: [{ question: "Who owns it?", answer: "Campfire.\n\n#### Detail\n\nMore." }] },
      { kind: "text", markdown: "## Releases\n\nText" },
    ]);
  });

  it("leaves a page with no question headings alone", () => {
    const md = "## Overview\n\nWhy? Because.\n\n### Setup\n\nSteps";
    expect(splitQuestions(md)).toEqual([{ kind: "text", markdown: md }]);
  });

  it("ignores a question-like heading inside a code block, and H1/H4 questions", () => {
    const md = "```md\n### Not a question?\n```\n\n# Title?\n\n#### Small?";
    expect(splitQuestions(md)).toEqual([{ kind: "text", markdown: md }]);
  });

  it("an H2 question takes H3s under it as part of its answer", () => {
    expect(splitQuestions("## Why Foundry?\n\nBecause.\n\n### Detail\n\nx")).toEqual([
      { kind: "questions", items: [{ question: "Why Foundry?", answer: "Because.\n\n### Detail\n\nx" }] },
    ]);
  });

  it("the New FAQ template folds its two example questions", () => {
    const qs = splitQuestions(FAQ_TEMPLATE.content).flatMap((c) => (c.kind === "questions" ? c.items : []));
    expect(qs.map((q) => q.question)).toEqual(["What is this page for?", "How do I add a question?"]);
  });
});

describe("plainQuestion", () => {
  it("drops inline Markdown and escapes", () => {
    expect(plainQuestion("How do I use **Pulse** and [Docs](https://x.y)\\?")).toBe("How do I use Pulse and Docs?");
  });
});
