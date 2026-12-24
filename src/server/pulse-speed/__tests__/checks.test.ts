import { describe, expect, it } from "vitest";
import type { PulseScanCheckInput } from "@/types/pulse";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { CHECKS_REGISTRY } from "@/server/checks-registry";
import { applyAbsencePolicy } from "@/server/pulse-checks/absence-policy";
import { analyseSpeed } from "../analyse";
import { applySpeedLab, SPEED_LAB_KEYS } from "../checks";
import type { Inspection, TimedRun } from "../raw";
import { HOME, inspection, net, run } from "./fixtures";

const lab = (runs: TimedRun[], i: Partial<Inspection> = {}) => analyseSpeed({
  url: HOME, measuredAt: "2026-12-23T10:00:00.000Z", inspection: { ...inspection(), ...i }, runs, hostSpeed: 100, frameSize: { width: 1, height: 1 }, notes: [],
});
const check = (checkKey: string, status: PulseScanCheckInput["status"], detail = "Read from the page's HTML."): PulseScanCheckInput => ({ category: CATEGORIES.PERFORMANCE, checkKey, label: checkKey, status, detail });
const pick = (out: PulseScanCheckInput[], key: string) => { const all = out.filter((c) => c.checkKey === key); expect(all).toHaveLength(1); return all[0]; };

describe("the lab's answers to Pulse's speed checks", () => {
  it("only answers checks that exist", () => {
    const known = new Set(CHECKS_REGISTRY.map((c) => c.key));
    expect([...SPEED_LAB_KEYS].filter((k) => !known.has(k))).toEqual([]);
  });

  it("fills in the timings when PageSpeed gave none, and says whose reading it is", () => {
    const out = applySpeedLab([], lab([run({ fcp: 2000, lcp: 5000 }), run({ fcp: 2000, lcp: 5200 })]));
    expect(pick(out, "psi_lcp")).toMatchObject({ status: "FAIL", confidence: "HIGH", evidenceStrength: "VERIFIED" });
    expect(pick(out, "psi_lcp").detail).toContain("Pulse's own test");
    expect(pick(out, "psi_fcp").status).toBe("WARN");
    expect(pick(out, "psi_cls").status).toBe("PASS");
    expect(pick(out, "psi_tbt").status).toBe("PASS");
  });

  it("lets real visitors decide, and shows both", () => {
    const out = applySpeedLab([], lab([run({ lcp: 5000 })]), [check("crux_lcp", "PASS", "1.9s for real visitors")]);
    expect(pick(out, "psi_lcp").status).toBe("PASS");
    expect(pick(out, "psi_lcp").detail).toContain("5.0 seconds");
  });

  it("keeps Google's verdict when PageSpeed answered, once", () => {
    const out = applySpeedLab([check("psi_lcp", "WARN", "LCP is 3.1 s")], lab([run({ lcp: 5000 })]));
    expect(pick(out, "psi_lcp").status).toBe("WARN");
    expect(pick(out, "psi_lcp").detail).toMatch(/Google PageSpeed: LCP is 3\.1 s.*Pulse's own test/);
  });

  it("names the script that blocked, and clears a page the HTML check accused wrongly", () => {
    const held = [check("render_blocking_scripts", "WARN"), check("third_party_script_blocking", "WARN")];
    const js = net("/app.js", "script", { blocking: true, endMs: 2000 });
    const bad = applySpeedLab(held, lab([run({ fcp: 2100, lcp: 2500, net: [js] })]));
    expect(pick(bad, "render_blocking_scripts")).toMatchObject({ status: "WARN" });
    expect(pick(bad, "render_blocking_scripts").detail).toContain("app.js");
    expect(pick(bad, "third_party_script_blocking").status).toBe("PASS");
    const good = applySpeedLab(held, lab([run({})]));
    expect(pick(good, "render_blocking_scripts").status).toBe("PASS");
  });

  it("does not nag about image sizes when nothing moved, and does when one caused a move", () => {
    const held = [check("image_width_height", "WARN")];
    expect(pick(applySpeedLab(held, lab([run({})])), "image_width_height").status).toBe("PASS");
    const moved = applySpeedLab(held, lab([run({ cls: 0.2, causedBy: `${HOME}banner.jpg` })]));
    expect(pick(moved, "image_width_height")).toMatchObject({ status: "WARN" });
    expect(pick(moved, "image_width_height").detail).toContain("banner.jpg");
  });

  it("leaves a check alone when the lab has no answer", () => {
    const was = check("native_lazy_loading", "NOT_APPLICABLE", "No images.");
    expect(pick(applySpeedLab([was], lab([run({})])), "native_lazy_loading")).toEqual(was);
    // One stylesheet on a quick page is not a problem, whatever the HTML check says.
    const css = check("critical_css_inlined", "PASS");
    expect(pick(applySpeedLab([css], lab([run({})])), "critical_css_inlined")).toEqual(css);
  });

  it("is not talked out of what it measured by the absence policy", () => {
    const js = net("/app.js", "script", { bytes: 400_000 });
    const out = applySpeedLab([check("no_unused_javascript", "WARN")], lab([run({})], { net: [net("/", "html", { mainDocument: true }), js], js: [{ url: js.url, totalChars: 1000, usedChars: 200 }] }));
    const measured = pick(out, "no_unused_javascript");
    expect(measured.status).toBe("WARN");
    expect(measured.detail).toContain("app.js");
    expect(applyAbsencePolicy(measured, "website").status).toBe("WARN");
    expect(applyAbsencePolicy(check("no_unused_javascript", "WARN"), "website").status).toBe("INCONCLUSIVE");
  });

  it("is less sure of itself after one load", () => {
    expect(pick(applySpeedLab([], lab([run({ lcp: 5000 })])), "psi_lcp").confidence).toBe("MEDIUM");
  });
});
