import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/app-shell.tsx", "utf8");

describe("the sidebar footer", () => {
  it("puts Handbook above the AI spend card, on the phone menu and the desktop sidebar", () => {
    const order = [...source.matchAll(/label: "Handbook"|<AiSpendCard \/>/g)].map((m) => (m[0].startsWith("<") ? "spend" : "handbook"));
    expect(order).toEqual(["handbook", "spend", "handbook", "spend"]);
  });
});
