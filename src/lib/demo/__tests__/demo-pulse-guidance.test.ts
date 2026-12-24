import { describe, expect, it } from "vitest";
import { GUIDANCE } from "@/server/pulse-checks/guidance";
import { DEMO_PULSE_GUIDANCE } from "@/lib/demo/demo-pulse-guidance";
import { RECORDED_NORTHWIND_CHECKS } from "@/lib/demo/demo-pulse-recorded";
import { RECORDED_CADENZA_CHECKS } from "@/lib/demo/demo-pulse-recorded-cadenza";
import { RECORDED_FAIRWAY_CHECKS } from "@/lib/demo/demo-pulse-recorded-fairway";

describe("the demo's guidance", () => {
  it("is what the server would attach (run: npx tsx scripts/pulse-demo-guidance.ts)", () => {
    const wanted: Record<string, unknown> = {};
    for (const c of [...RECORDED_NORTHWIND_CHECKS, ...RECORDED_CADENZA_CHECKS, ...RECORDED_FAIRWAY_CHECKS]) {
      if ((c.status === "FAIL" || c.status === "WARN") && GUIDANCE.has(c.checkKey)) wanted[c.checkKey] = GUIDANCE.get(c.checkKey);
    }
    expect(DEMO_PULSE_GUIDANCE).toEqual(wanted);
  });
});
