/**
 * The starting point for "New FAQ" on Pages (§184). A Page is free text, so an FAQ is just a
 * page laid out as questions and answers: a topic is an H2, a question an H3, the answer the
 * paragraph under it. The examples are there to be overwritten, so they say how to use the page
 * rather than pretending to know the client's answers.
 */
export const FAQ_TEMPLATE = {
  title: "FAQs",
  content: [
    "## Getting started",
    "",
    "### What is this page for?",
    "",
    "Common questions and their answers, in one place. Either of us can add to it.",
    "",
    "### How do I add a question?",
    "",
    "Click **Edit**, then type the question as a small heading (H3) and the answer underneath. Group related questions under a bigger heading (H2), like the one above.",
    "",
  ].join("\n"),
} as const;
