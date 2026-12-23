/**
 * §353 guards that read the source, because the code they protect (Next middleware wrapped in
 * NextAuth, a cron-time budget sweep) has no cheap unit seam. Each names the incident it stops.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSION_IDS } from "@/types/auth";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("the API fails closed", () => {
  const mw = read("src/middleware.ts");

  it("checks for a caller whether or not API_KEY is set", () => {
    // It used to be `if (apiKey) { …every check… }`, so no key meant no checks at all.
    expect(mw).not.toMatch(/if \(apiKey\) \{\s*const authHeader/);
    // §430: compared in constant time now, still only when a key is configured.
    expect(mw).toContain("let authorized = !!apiKey && !!bearerToken && (await constantTimeEqual(bearerToken, apiKey));");
  });

  it("never accepts the NEXT_PUBLIC_ copy of the key as the master key", () => {
    expect(mw).not.toMatch(/process\.env\.NEXT_PUBLIC_API_KEY/);
    expect(read("src/server/platform/admin.ts")).not.toMatch(/process\.env\.NEXT_PUBLIC_API_KEY/);
  });
});

describe("another business's AI spend stays out of Gitwork's ops channel", () => {
  it("posts the budget alert to the ops webhook for Gitwork's workspace only", () => {
    const src = read("src/server/dispatch/assistant/budget.ts");
    const gate = src.indexOf("isGitworkWorkspace(workspaceId)");
    const post = src.indexOf("postOpsWebhook(`");
    expect(gate).toBeGreaterThan(-1);
    expect(post).toBeGreaterThan(gate);
  });
});

describe("Pulse never writes to a repo (§470)", () => {
  it("sends GitHub nothing but reads", () => {
    const files = (readdirSync("src/server", { recursive: true }) as string[])
      .filter((f) => /^(pulse|code-health)/.test(f) && f.endsWith(".ts") && !f.includes("__tests__"))
      .map((f) => `src/server/${f}`);
    expect(files).toContain("src/server/pulse-agents/monitor.ts");
    expect(files.length).toBeGreaterThan(40);
    for (const f of files) {
      const calls = read(f).split(/\bfetch\(/).slice(1).map((c) => c.slice(0, 400));
      for (const c of calls.filter((c) => c.includes("api.github.com"))) {
        expect(c, f).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
      }
    }
  });

  it("has no permission for it either", () => {
    expect(ALL_PERMISSION_IDS.filter((id) => /fixagent/i.test(id))).toEqual([]);
  });
});

describe("GitHub work runs as the business", () => {
  it("reads the env token in one place only", () => {
    for (const f of ["src/server/code-health/clone.ts", "src/server/pulse-agents/monitor.ts"]) {
      expect(read(f), f).not.toContain("process.env.GITHUB_TOKEN");
    }
  });
});
