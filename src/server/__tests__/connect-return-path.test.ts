// @vitest-environment node
import { describe, expect, it } from "vitest";
import { connectFrom, connectReturnPath } from "@/server/connections/oauth-state";

describe("where a connect round trip lands (§424)", () => {
  it("is the welcome page only when it started there, Settings otherwise", () => {
    expect(connectReturnPath({ from: "welcome" })).toBe("/app/welcome");
    expect(connectReturnPath({ replace: true })).toBe("/app/settings/integrations");
    expect(connectReturnPath(null)).toBe("/app/settings/integrations");
    // Nothing else can be smuggled through the state.
    expect(connectReturnPath({ from: "https://evil.test" })).toBe("/app/settings/integrations");
    expect(connectFrom("welcome")).toBe("welcome");
    expect(connectFrom("/app/anything")).toBeUndefined();
  });
});
