// §430: the fix agent put the model's path straight into `/repos/o/r/contents/${path}`. fetch
// normalises dot segments (and decodes `%2e%2e` first), so a prompt-injected repo could read
// another repository with the business's GitHub token. Every contents URL now goes through
// safeRepoPath, and the "max 6 fixes" the prompt asks for is enforced in code.
import { beforeEach, describe, expect, it, vi } from "vitest";

const githubRequest = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/github", () => ({
  githubRequest: (...args: unknown[]) => githubRequest(...args),
  githubHeaders: () => ({}),
  githubToken: () => "t",
  parseGithubRepo: () => null,
}));

import { executeTool, isWritableFixPath, MAX_PROPOSED_FIXES, safeRepoPath, type ProposedFix } from "../fix-agent";

describe("safeRepoPath", () => {
  it("encodes each segment of an ordinary path", () => {
    expect(safeRepoPath("src/middleware.ts")).toBe("src/middleware.ts");
    expect(safeRepoPath("docs/my file#1.md")).toBe("docs/my%20file%231.md");
    expect(safeRepoPath(".github/workflows/")).toBe(".github/workflows");
  });

  it("refuses traversal, plain and percent-encoded", () => {
    for (const path of ["..", "../x", "a/../../b", "%2e%2e/other", "a/%2E%2E/b", "./x", "a/%2e/b", "a%2f..%2fb", "a%5c..", "%zz"]) {
      expect(safeRepoPath(path), path).toBeNull();
    }
  });

  it("refuses empty segments, a leading slash, backslashes and control characters", () => {
    for (const path of ["", "/etc/passwd", "a//b", "a\\b", "a/\u0000b"]) {
      expect(safeRepoPath(path), JSON.stringify(path)).toBeNull();
    }
  });

  it("allows the root only when asked", () => {
    expect(safeRepoPath("", { allowRoot: true })).toBe("");
    expect(safeRepoPath("")).toBeNull();
  });

  it("is applied to a fix's write path too", () => {
    expect(isWritableFixPath("%2e%2e/%2e%2e/other/repo/x")).toBe(false);
    expect(isWritableFixPath("public/robots.txt")).toBe(true);
  });
});

describe("executeTool", () => {
  beforeEach(() => githubRequest.mockReset());

  it("never sends a traversal path to GitHub", async () => {
    const out = await executeTool("read_file", { path: "%2e%2e/%2e%2e/other-org/private/contents/.env" }, "o", "r", []);
    expect(out).toMatch(/^Error: .*not a repository path/);
    expect(githubRequest).not.toHaveBeenCalled();
  });

  it("reads a normal file under the repo's contents", async () => {
    githubRequest.mockResolvedValue({ content: Buffer.from("hi").toString("base64"), encoding: "base64" });
    expect(await executeTool("read_file", { path: "src/a b.ts" }, "o", "r", [])).toBe("hi");
    expect(githubRequest).toHaveBeenCalledWith("/repos/o/r/contents/src/a%20b.ts");
  });

  it("lists the root with an empty path", async () => {
    githubRequest.mockResolvedValue([{ name: "src", type: "dir", path: "src" }]);
    await executeTool("list_directory", { path: "" }, "o", "r", []);
    expect(githubRequest).toHaveBeenCalledWith("/repos/o/r/contents");
  });

  it(`refuses a fix past the ${MAX_PROPOSED_FIXES} cap`, async () => {
    const fixes: ProposedFix[] = [];
    for (let i = 0; i < MAX_PROPOSED_FIXES + 2; i++) {
      await executeTool("propose_fix", { checkKey: "k", filePath: `f${i}.txt`, newContent: "x", explanation: "e" }, "o", "r", fixes);
    }
    expect(fixes).toHaveLength(MAX_PROPOSED_FIXES);
  });
});
