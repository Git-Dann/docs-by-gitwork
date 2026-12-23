import { describe, expect, it } from "vitest";
import { weekPlanForClient, weekPlanLine } from "../week-plan";

const ALL = ["Acme", "Beta (UK)", "Acme North"];
const plan = [weekPlanLine("Ship login", "Acme"), weekPlanLine("Fix maps", "Beta (UK)"), "Out Friday afternoon"].join("\n");

describe("weekPlanForClient", () => {
  it("leaves out other clients' lines, and keeps the person's own words", () => {
    expect(weekPlanForClient(plan, "Acme", ALL)).toBe("• Ship login (Acme)\nOut Friday afternoon");
    expect(weekPlanForClient(plan, "Beta (UK)", ALL)).toBe("• Fix maps (Beta (UK))\nOut Friday afternoon");
  });

  it("doesn't confuse a client with one whose name starts the same", () => {
    expect(weekPlanForClient("• A (Acme North)", "Acme", ALL)).toBeNull();
    expect(weekPlanForClient("• A (Acme)", "Acme North", ALL)).toBeNull();
  });

  it("is nothing, not an empty heading, when no line is theirs", () => {
    expect(weekPlanForClient("• Fix maps (Beta (UK))", "Acme", ALL)).toBeNull();
    expect(weekPlanForClient(undefined, "Acme", ALL)).toBeNull();
  });
});
