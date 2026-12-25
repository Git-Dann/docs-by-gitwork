import { describe, expect, it } from "vitest";
import { ecosystemOf } from "@/server/pulse-checks/ecosystem";
import { guidanceFor } from "@/server/pulse-checks/guidance";
import { DEMO_PULSE_GUIDANCE } from "@/lib/demo/demo-pulse-guidance";
import { RECORDED_NORTHWIND_CHECKS } from "@/lib/demo/demo-pulse-recorded";
import { RECORDED_CADENZA_CHECKS, RECORDED_CADENZA_TECH_STACK } from "@/lib/demo/demo-pulse-recorded-cadenza";
import { RECORDED_FAIRWAY_CHECKS } from "@/lib/demo/demo-pulse-recorded-fairway";

describe("the demo's guidance", () => {
  it("is what the server would attach (run: npx tsx scripts/pulse-demo-guidance.ts)", () => {
    const wanted: Record<string, unknown> = {};
    for (const c of [...RECORDED_NORTHWIND_CHECKS, ...RECORDED_CADENZA_CHECKS, ...RECORDED_FAIRWAY_CHECKS]) {
      const g = guidanceFor(c, ecosystemOf({ techStack: RECORDED_CADENZA_TECH_STACK }));
      if (g) wanted[c.checkKey] = g;
    }
    expect(DEMO_PULSE_GUIDANCE).toEqual(wanted);
  });
});
