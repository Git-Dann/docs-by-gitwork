import { describe, expect, it } from "vitest";
import { groupRepeats, locateQuote, mergeDuplicates, parseFindings, parseVerdicts, readArray, type Candidate } from "../parse";

const file = `import { db } from "@/db";

export async function DELETE(req: Request) {
  // Only the owner gets here
  const { id } = await req.json();
  await db.note.delete({ where: { id } });
  return Response.json({ ok: true });
}

export async function PUT(req: Request) {
  const { id } = await req.json();
  return Response.json({ ok: true });
}`;
const files = new Map([["app/api/notes/route.ts", file]]);
const finding = (over: Record<string, unknown> = {}) => ({
  title: "Anyone can delete any note",
  severity: "critical",
  area: "API",
  file: "./app/api/notes/route.ts",
  line: 40,
  quote: "6|   await db.note.delete({ where: { id } });",
  scenario: "A visitor posts a note id — and it is deleted.",
  why: "Nothing checks the owner.",
  fix: "Filter by owner.",
  confidence: "confirmed",
  ...over,
});
const parse = (...f: unknown[]) => parseFindings(JSON.stringify({ findings: f }), files);

describe("parseFindings", () => {
  it("keeps a real quote and puts the line right", () => {
    const { candidates } = parse(finding());
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ file: "app/api/notes/route.ts", line: 6, endLine: 6, severity: "CRITICAL", area: "api", quote: "await db.note.delete({ where: { id } });" });
    expect(candidates[0].scenario).toBe("A visitor posts a note id, and it is deleted.");
    expect(candidates[0].id).toMatch(/^[0-9a-f]{12}$/);
  });
  it.each([
    ["code that is not in the file", { quote: "await db.user.delete({ where: { id } });" }, /not in that file/],
    ["a file that does not exist", { file: "app/api/users/route.ts" }, /not in the repository/],
    ["a comment", { quote: "// Only the owner gets here" }, /comment/],
    ["a missing scenario", { scenario: "" }, /missing a part/],
    ["a severity we do not have", { severity: "LOW" }, /missing a part/],
    ["a quote too short to mean anything", { quote: "id }" }, /not in that file/],
  ])("drops %s, and says why", (_n, over, why) => {
    const r = parse(finding(over));
    expect(r.candidates).toEqual([]);
    expect(r.dropped[0].reason).toMatch(why);
  });
  it("gives the same finding the same id on the next run", () => {
    expect(parse(finding()).candidates[0].id).toBe(parse(finding({ line: 2, quote: "await  db.note.delete({ where: { id } });" })).candidates[0].id);
  });
  it("reads a fenced reply with chatter round it, and an empty one", () => {
    expect(parseFindings(`Sure:\n\`\`\`json\n${JSON.stringify({ findings: [finding()] })}\n\`\`\``, files).candidates).toHaveLength(1);
    expect(parseFindings('{"findings": []}', files)).toEqual({ candidates: [], dropped: [], readable: true });
  });
  it("does not mistake a reply that is not JSON for a clean result", () => {
    expect(parseFindings("I can't help with that.", files).readable).toBe(false);
  });
  it("keeps the findings before a cut", () => {
    const whole = JSON.stringify({ findings: [finding({ why: 'has "}" and { in it' }), finding({ title: "Second" })] });
    const r = parseFindings(whole.slice(0, -60), files);
    expect(r.readable).toBe(true);
    expect(r.candidates.map((c) => c.title)).toEqual(["Anyone can delete any note"]);
  });
  it("drops places in alsoIn that are not real files", () => {
    expect(parse(finding({ alsoIn: ["app/api/notes/route.ts:11", "made/up.ts:3"] })).candidates[0].alsoIn).toEqual(["app/api/notes/route.ts:11"]);
  });
});

describe("locateQuote", () => {
  it("chooses the copy nearest the line named", () => {
    expect(locateQuote(file, "const { id } = await req.json();", 12)?.line).toBe(11);
    expect(locateQuote(file, "const { id } = await req.json();", 1)?.line).toBe(5);
  });
  it("allows lines skipped with dots, in order only", () => {
    expect(locateQuote(file, "export async function DELETE(req: Request) {\n  ...\n  await db.note.delete({ where: { id } });", 3)).toMatchObject({ line: 3, endLine: 6 });
    expect(locateQuote(file, "await db.note.delete({ where: { id } });\n...\nexport async function DELETE(req: Request) {", 3)).toBeNull();
  });
  it("does not treat a spread as a gap", () => {
    expect(locateQuote("const a = { ...input, owner: me };", "{ ...input, owner: me }", 1)?.line).toBe(1);
  });
});

describe("mergeDuplicates", () => {
  const c = (over: Partial<Candidate>): Candidate => ({ id: "x", title: "Any user can delete another user's note", severity: "HIGH", area: "api", file: "a.ts", line: 10, endLine: 12, quote: "q", scenario: "s", why: "w", fix: "f", checked: "", needs: [], confidence: "CONFIRMED", alsoIn: [], ...over });
  it("joins the same code found twice, keeping the worse", () => {
    const out = mergeDuplicates([c({ severity: "MEDIUM", line: 11 }), c({ severity: "CRITICAL" })]);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("CRITICAL");
  });
  it("joins one mistake repeated in two files only after both were checked", () => {
    const two = [c({}), c({ file: "b.ts", line: 4, endLine: 4 })];
    expect(mergeDuplicates(two)).toHaveLength(2);
    expect(groupRepeats(two).map((x) => x.alsoIn)).toEqual([["b.ts:4"]]);
    expect(groupRepeats([c({}), c({ file: "b.ts", title: "The webhook trusts whatever it is sent" })])).toHaveLength(2);
  });
  it("keeps two different problems on the same line apart", () => {
    expect(mergeDuplicates([c({}), c({ title: "The price is taken from the browser" })])).toHaveLength(2);
  });
});

describe("parseVerdicts", () => {
  it("skips a verdict it cannot read rather than guessing one", () => {
    const v = parseVerdicts('{"verdicts":[{"id":"c1","verdict":"Refuted","reason":"No."},{"id":"c2","verdict":"maybe","reason":"?"},{"id":"c3","verdict":"confirmed","severity":"LOW","reason":"Yes."}]}');
    expect([...v.keys()]).toEqual(["c1", "c3"]);
    expect(v.get("c3")?.severity).toBeUndefined();
  });
  it("has nothing for a reply with no list", () => expect(readArray("no", "verdicts")).toBeNull());
});
