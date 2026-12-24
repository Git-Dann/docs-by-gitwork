import { describe, expect, it } from "vitest";
import { gateTarget, gateWorkflow } from "@/lib/pulse-gate-workflow";

const F = "https://foundry.test";
/** The value of an env line: a JSON string is a YAML string, on one line. */
const env = (file: string, name: string) => JSON.parse(new RegExp(`^          ${name}: (".*")$`, "m").exec(file)![1]!) as string;
const run = (file: string) => file.slice(file.indexOf("run: |"));

describe("the deploy gate workflow", () => {
  it("checks a finished deploy against the live site, and never pastes event text into the shell", () => {
    const file = gateWorkflow(gateTarget("url:example.com")!, F, "deploy", "new");
    expect(file).toContain("deployment_status.state == 'success'");
    expect(env(file, "PROJECT")).toBe("https://example.com");
    expect(env(file, "PULSE_API_URL")).toBe(F);
    expect(run(file)).toContain('--url "$DEPLOY_URL" --compare "$PROJECT" --new-only');
    expect(run(file)).not.toContain("${{");
  });
  it("reads a repository on its own", () => {
    const file = gateWorkflow(gateTarget("repo:o/r")!, F, "deploy", "decision");
    expect(file).toContain("push:");
    expect(file).not.toContain("DEPLOY_URL");
    expect(run(file)).toContain('--repo "$PROJECT"');
    expect(run(file)).not.toContain("--new-only");
  });
  it("is not offered for an app store listing or a description", () => {
    expect(gateTarget("url:apps.apple.com/gb/app/x/id1")).toBeNull();
    expect(gateTarget("name:an idea")).toBeNull();
  });
  it("keeps an address one value whatever it holds", () => {
    const site = 'https://a.test/"\n  evil: true';
    const file = gateWorkflow({ site, repo: null }, F, "main", "new");
    expect(env(file, "PROJECT")).toBe(site);
    expect(file).not.toMatch(/^\s*evil:/m);
  });
});
