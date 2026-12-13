import { describe, expect, it } from "vitest";
import { formatLatency, slackHealth } from "../slack-health";

describe("slackHealth (§306)", () => {
  it("counts what finished, by outcome, and the middle answer time", () => {
    const h = slackHealth(
      [
        { status: "answered", latencyMs: 4000 },
        { status: "answered", latencyMs: 2000 },
        { status: "answered", latencyMs: null },
        { status: "error", latencyMs: 100 },
        { status: "no_ai", latencyMs: null },
        { status: "rate_limited", latencyMs: null },
        { status: "no_subject", latencyMs: 300 },
        { status: "pending", latencyMs: null },
      ],
      7,
    );
    expect(h).toEqual({ days: 7, asked: 7, answered: 3, failed: 2, limited: 1, medianMs: 3000 });
    expect(slackHealth([], 7).medianMs).toBeNull();
  });

  it("counts an answer Slack wouldn't deliver as one it couldn't give", () => {
    const h = slackHealth(
      [
        { status: "answered", latencyMs: 1000, error: null },
        { status: "answered", latencyMs: 9000, error: "slack:channel_not_found" },
      ],
      7,
    );
    expect(h).toMatchObject({ asked: 2, answered: 1, failed: 1, medianMs: 1000 });
  });

  it("writes a time the way people read it", () => {
    expect(formatLatency(4200)).toBe("4.2s");
    expect(formatLatency(38_000)).toBe("38s");
    expect(formatLatency(125_000)).toBe("2m 5s");
  });
});
