import { describe, expect, it } from "vitest";
import { describeStep, journeyProblems, step, stepProblem, successRate } from "../steps";
import { starterTemplates, suggestJourneys, type SeenPage } from "../templates";

const page = (rest: Partial<SeenPage>): SeenPage => ({ path: "/", title: "Kettle & Co", headings: [], links: [], buttons: [], forms: [], cookieBanner: false, ...rest } as SeenPage);

describe("journey steps", () => {
  it("sends a password to saved secrets, not to a plain step", () => {
    expect(stepProblem(step("type", { target: "Password", value: "hunter22" }), [])).toMatch(/saved secret/);
    expect(stepProblem(step("type", { target: "Email", value: "a@b.test" }), [])).toBeNull();
  });
  it("names the step that is missing something", () => {
    expect(journeyProblems([step("open", { value: "/" }), step("click")], [])[0]?.step).toBe(2);
    expect(journeyProblems([step("open", { value: "/" }), step("secret", { target: "Password", secret: "Password" })], [])[0]?.step).toBe(2);
  });
  it("never puts a secret's value in a step's words", () => {
    expect(describeStep(step("secret", { target: "Password", secret: "Password", value: "hunter22" }))).not.toContain("hunter22");
  });
  it("leaves couldn't-check runs out of the success rate", () => {
    expect(successRate([{ status: "PASSED" }, { status: "FAILED" }, { status: "COULD_NOT_RUN" }, { status: "RUNNING" }])).toMatchObject({ passed: 1, counted: 2, percent: 50 });
    expect(successRate([{ status: "COULD_NOT_RUN" }]).percent).toBeNull();
  });
});

describe("starter templates", () => {
  it("are all valid, and only signing in sends anything", () => {
    const all = starterTemplates();
    expect(all.length).toBe(6);
    for (const t of all) {
      expect(journeyProblems(t.steps, t.needsSecrets), t.name).toEqual([]);
      if (t.key !== "signin") expect(t.steps.some((s) => s.submits), t.name).toBe(false);
    }
  });
});

describe("suggestions", () => {
  const search = { search: true, password: false, submit: null, action: "/s", method: "get", fields: [{ name: "Search", how: "placeholder", type: "search", required: false }] } as unknown as SeenPage["forms"][number];
  it("offers search only when a real search was seen to work", () => {
    const home = page({ heading: "Kettles for everyone", forms: [search] });
    expect(suggestJourneys({ home, pages: {} }).some((j) => j.key === "search")).toBe(false);
    const found = suggestJourneys({ home, pages: {}, search: { word: "kettles", proof: "address", value: "kettles" } }).find((j) => j.key === "search");
    expect(found?.steps.some((s) => s.kind === "expectAddress" && s.value === "kettles")).toBe(true);
    expect(found?.steps.some((s) => s.submits)).toBe(false);
  });
});
