/**
 * §353: GitHub work done for a business reads with that business's token, never Gitwork's
 * server GITHUB_TOKEN. Outside a scope the server token is used, exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/github-connection", () => ({
  githubAccessFor: vi.fn(async (id: string) =>
    id === "ws-gitwork" ? { token: undefined, source: "server" } : id === "ws-connected" ? { token: "github_pat_business", source: "workspace" } : null,
  ),
}));

import { githubHeaders, githubToken } from "@/lib/github";
import { runWithGithubToken, withWorkspaceGithub } from "@/server/github-scope";

describe("the GitHub token scope", () => {
  const before = process.env.GITHUB_TOKEN;
  beforeEach(() => {
    process.env.GITHUB_TOKEN = "ghp_server_token";
  });
  afterEach(() => {
    process.env.GITHUB_TOKEN = before;
  });

  it("uses the server token outside any scope", () => {
    expect(githubToken()).toBe("ghp_server_token");
  });

  it("uses no token at all for a business with no GitHub connected", async () => {
    await withWorkspaceGithub("ws-b", async () => {
      expect(githubToken()).toBeUndefined();
      expect(githubHeaders()).not.toHaveProperty("Authorization");
    });
  });

  it("uses the business's own token when it has connected one", async () => {
    await withWorkspaceGithub("ws-connected", async () => {
      expect(githubToken()).toBe("github_pat_business");
    });
  });

  it("uses the server token for Gitwork", async () => {
    await withWorkspaceGithub("ws-gitwork", async () => {
      expect(githubToken()).toBe("ghp_server_token");
    });
  });

  it("keeps the scope across awaits, and drops it afterwards", async () => {
    await runWithGithubToken(null, async () => {
      await new Promise((r) => setTimeout(r, 1));
      expect(githubToken()).toBeUndefined();
    });
    expect(githubToken()).toBe("ghp_server_token");
  });
});
