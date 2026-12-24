import { describe, expect, it } from "vitest";
import { createDefaultRegistry } from "../stages/default-registry";
import { scoreProfileConnections } from "../stages/profile-connections";

const none = { githubHandle: null, linkedinUrl: null, portfolioUrl: null };

describe("the profile connections stage", () => {
  it("has something behind it: the automated run answers it", () => {
    expect(createDefaultRegistry().has("profile_connections")).toBe(true);
  });
  it.each([
    [{ ...none, githubHandle: "ali", linkedinUrl: "https://www.linkedin.com/in/ali" }, "PASS", 100],
    [{ ...none, githubHandle: "ali", portfolioUrl: "ali.dev" }, "PASS", 100],
    [{ ...none, githubHandle: "ali" }, "WARN", 70],
    [{ ...none, githubHandle: "ali", linkedinUrl: "n/a", portfolioUrl: "coming soon" }, "WARN", 70],
    [{ ...none, githubHandle: "ali", linkedinUrl: "https://notlinkedin.com/in/ali" }, "WARN", 70],
    [none, "FAIL", 0],
  ])("%o is %s", (links, status, score) => {
    const r = scoreProfileConnections(links);
    expect(r.status).toBe(status);
    expect(r.subScores.reduce((n, s) => n + s.score, 0)).toBe(score);
  });
  it("keeps yes or no, never the addresses", () => {
    expect(JSON.stringify(scoreProfileConnections({ githubHandle: "ali-x", linkedinUrl: "linkedin.com/in/ali-x", portfolioUrl: "ali-x.dev" }))).not.toContain("ali-x");
  });
});
