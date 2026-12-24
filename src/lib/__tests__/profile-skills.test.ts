import { describe, expect, it } from "vitest";
import { SKILL_LIMITS, cleanSkills, parseSkills, skillIdeas, splitSkills } from "@/lib/profile-skills";

describe("skills on a profile (§472)", () => {
  it("takes a pasted list, drops blanks and repeats, and stops at the limit", () => {
    expect(parseSkills("Manual testing, Jira; jira\n  API   testing ,")).toEqual(["Manual testing", "Jira", "API testing"]);
    expect(cleanSkills(Array.from({ length: 50 }, (_, i) => `s${i}`))).toHaveLength(SKILL_LIMITS.count);
  });

  it("someone who isn't a developer keeps no main stack, and loses nothing", () => {
    expect(splitSkills(["Manual testing", "Jira"], { primaryStack: "", isDeveloper: false })).toEqual({ primaryStack: "", techStacks: ["Manual testing", "Jira"] });
  });

  it("a developer's main stack stays put while it's listed, and is replaced when it's taken off", () => {
    expect(splitSkills(["Node", "react"], { primaryStack: "React", isDeveloper: true })).toEqual({ primaryStack: "react", techStacks: ["Node"] });
    expect(splitSkills(["Node", "Swift"], { primaryStack: "React", isDeveloper: true })).toEqual({ primaryStack: "Node", techStacks: ["Swift"] });
    expect(splitSkills([], { primaryStack: "React", isDeveloper: true })).toEqual({ primaryStack: "", techStacks: [] });
  });

  it("suggests what suits the job, not a developer's stack for everyone", () => {
    expect(skillIdeas("QA Engineer", [])).toContain("Regression testing");
    expect(skillIdeas("QA Engineer", ["regression testing"])).not.toContain("Regression testing");
    expect(skillIdeas("QA Engineer", [])).not.toContain("TypeScript");
    expect(skillIdeas("Software Engineer", [])).toContain("TypeScript");
    expect(skillIdeas("", []).length).toBeGreaterThan(3);
  });
});
