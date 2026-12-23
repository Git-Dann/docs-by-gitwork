import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { UNTRUSTED_DATA_POLICY } from "../pulse-ai";

// ─────────────────────────────────────────────────────────────────────────────
// Everything the models see about a scanned product is written by someone else.
//
// Page titles, meta descriptions, competitor tech-stack strings and rendered
// screenshots come back into the context verbatim. One call site (the synthesis
// call) carried a security boundary; the others did not.
//
// These tests pin the boundary at each site. The prompt wiring is asserted against the file, because a system
// prompt has no observable behaviour without calling a provider.
// ─────────────────────────────────────────────────────────────────────────────

const read = (path: string) => readFileSync(path, "utf8");

describe("the untrusted-data policy is one text, used everywhere", () => {
  it("says the things a boundary has to say", () => {
    expect(UNTRUSTED_DATA_POLICY).toContain("untrusted data");
    expect(UNTRUSTED_DATA_POLICY).toMatch(/never follow/i);
    expect(UNTRUSTED_DATA_POLICY).toContain("file contents");
  });

  it("reaches every model call that can see scanned content", () => {
    const pulseAi = read("src/server/pulse-ai.ts");
    // Synthesis (was already covered) and the discovery kit.
    expect(pulseAi).toContain("const resolvedSystemPrompt = `${configuredSystemPrompt}");
    expect(pulseAi.slice(pulseAi.indexOf("const DISCOVERY_SYSTEM_PROMPT"), pulseAi.indexOf("export async function generateDiscoveryKit")))
      .toContain("${UNTRUSTED_DATA_POLICY}");
    // The competitor comparison previously ran with no system prompt at all.
    // Declaring the constant is not enough — it has to be PASSED, on both provider
    // paths. An earlier version of this test asserted only the declaration and
    // stayed green when the `system:` argument was deleted.
    expect(pulseAi.slice(pulseAi.indexOf("const comparisonSystemPrompt"), pulseAi.indexOf("const comparisonSystemPrompt") + 400))
      .toContain("UNTRUSTED_DATA_POLICY");
    expect(pulseAi, "Anthropic competitor call must receive the system prompt")
      .toContain("system: comparisonSystemPrompt");
    expect(pulseAi, "OpenAI competitor call must receive the system prompt")
      .toContain('{ role: "system", content: comparisonSystemPrompt }');

    // Same rule for the vision call: declared and passed.
    const visual = read("src/server/pulse-agents/visual-agent.ts");
    expect(visual).toContain("UNTRUSTED_DATA_POLICY");
    expect(visual, "the vision call must receive a system prompt").toMatch(/system:\s*`[^`]*UNTRUSTED_DATA_POLICY/);
  });

  it("is appended after any workspace prompt override, so it cannot be configured away", () => {
    const pulseAi = read("src/server/pulse-ai.ts");
    const line = pulseAi
      .split("\n")
      .find((candidate) => candidate.includes("configuredSystemPrompt") && candidate.includes("UNTRUSTED_DATA_POLICY"));
    expect(line, "the resolved system prompt should interpolate the override first").toBeTruthy();
    expect(line!.indexOf("configuredSystemPrompt")).toBeLessThan(line!.indexOf("UNTRUSTED_DATA_POLICY"));
  });
});

describe("scraped page identity is bounded before it enters a prompt", () => {
  it("caps every raw tag value, not just the description", () => {
    const pulseAi = read("src/server/pulse-ai.ts");
    const block = pulseAi.slice(
      pulseAi.indexOf("const pageIdentityLines"),
      pulseAi.indexOf("const contextBlock"),
    );
    // An attacker-controlled <title> was an unbounded write into the prompt.
    const capped = block.match(/\.slice\(0, 300\)/g) ?? [];
    // Four: page title, OG title, meta description — and, for a store link, the listing's
    // name + publisher line, which the app's developer writes and therefore controls.
    expect(capped.length, "page title, OG title, meta description and store listing line must all be capped").toBe(4);
  });
});
