import { describe, expect, it } from "vitest";
import { CHUNK_CHARS, chunkText, fuseRankings, sourceHash, tsQueryTerms, tsQueryText, vectorLiteral } from "@/lib/knowledge";

describe("chunkText", () => {
  it("keeps short text whole, and gives nothing for empty text", () => {
    expect(chunkText("  Hello   world  ")).toEqual(["Hello world"]);
    expect(chunkText(" \n ")).toEqual([]);
  });

  it("splits long text near the size, at a paragraph or sentence, with an overlap", () => {
    const para = "The launch date moved to March. ".repeat(30).trim();
    const text = `${para}\n\n${para}\n\n${para}`;
    const parts = chunkText(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(CHUNK_CHARS);
    // Every sentence survives somewhere, and no passage starts mid-word.
    for (const p of parts) expect(p[0]).toMatch(/[A-Za-z]/);
    expect(parts.join(" ")).toContain("The launch date moved to March.");
  });

  it("always ends, even on text with no spaces", () => {
    const parts = chunkText("x".repeat(5000));
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.join("").length).toBeGreaterThanOrEqual(5000);
  });
});

describe("sourceHash", () => {
  it("changes when the title, text or facts change, and not otherwise", () => {
    const a = sourceHash("T", "body", { clientId: "c1" });
    expect(sourceHash("T", "body", { clientId: "c1" })).toBe(a);
    expect(sourceHash("T2", "body", { clientId: "c1" })).not.toBe(a);
    expect(sourceHash("T", "body2", { clientId: "c1" })).not.toBe(a);
    expect(sourceHash("T", "body", { clientId: "c2" })).not.toBe(a);
  });
});

describe("the word query", () => {
  it("ORs each content word as a prefix, and lets nothing typed through but letters and digits", () => {
    expect(tsQueryText("When is the loyalty launch?")).toBe("loyalty:* | launch:*");
    expect(tsQueryTerms("drop table ' | & ! :* (x)")).toEqual(["drop:*", "table:*"]);
    // Nothing but stop words: no word search (the English dictionary would drop them anyway).
    expect(tsQueryText("is it")).toBeNull();
    expect(tsQueryText("?!")).toBeNull();
  });
});

describe("fuseRankings", () => {
  const h = (id: string, sourceId = id) => ({ id, sourceType: "meeting", sourceId });

  it("puts what both searches rank high first, and still keeps what only one found", () => {
    const out = fuseRankings([[h("a"), h("b"), h("c")], [h("b"), h("d")]], 10);
    expect(out[0].id).toBe("b");
    expect(out.map((x) => x.id).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("takes at most two passages of one source, then the limit", () => {
    const out = fuseRankings([[h("1", "m"), h("2", "m"), h("3", "m"), h("4", "n")]], 10);
    expect(out.map((x) => x.id)).toEqual(["1", "2", "4"]);
    expect(fuseRankings([[h("a"), h("b"), h("c")]], 2)).toHaveLength(2);
  });
});

describe("vectorLiteral", () => {
  it("writes pgvector's form and refuses junk", () => {
    expect(vectorLiteral([0.5, -1])).toBe("[0.5,-1]");
    expect(() => vectorLiteral([])).toThrow();
    expect(() => vectorLiteral([Number.NaN])).toThrow();
  });
});
