import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAgentVerdict } from "@/server/pulse-agent";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { annotateTrust } from "@/server/pulse-checks/confidence";
import type { PulseScanCheckInput } from "@/types/pulse";
import { emptyFixFacts, type DnsFacts } from "../facts";

const check = (checkKey: string, status: "PASS" | "FAIL") => annotateTrust({ category: CATEGORIES.SECURITY, label: checkKey, detail: "Seen.", checkKey, status } as PulseScanCheckInput);
const dns: DnsFacts = { domain: "acme-shop.com", host: "acme-shop.com", mx: ["1 smtp.google.com."], spf: [], spfLookups: null, hostSpf: null, hostMx: null, dmarc: [], caa: [], mtaSts: [], tlsRpt: [], dkim: [], certificateIssuer: null };
const verdict = (checks: PulseScanCheckInput[], withFacts = true) => buildAgentVerdict({ url: "https://acme-shop.com", status: "COMPLETED", healthScore: 50, techStack: ["Next.js"], checks, fixFacts: withFacts ? { ...emptyFixFacts(), dns } : undefined });

describe("ready-made fixes in the verdict an agent reads", () => {
  it("carries the exact file and record", () => {
    const fixes = verdict([check("x_content_type_options", "FAIL"), check("spf_record", "FAIL")]).issues.flatMap((i) => i.readyMadeFix ?? []);
    expect(fixes.flatMap((f) => f.files ?? [])).toEqual([expect.objectContaining({ path: "next.config.mjs", action: "merge", content: expect.stringContaining('{ key: "X-Content-Type-Options", value: "nosniff" }') })]);
    expect(fixes.flatMap((f) => f.dns ?? [])).toEqual([{ action: "add", type: "TXT", name: "acme-shop.com", value: "v=spf1 include:_spf.google.com ~all" }]);
  });
  it("carries none when the checks pass, and no record without the domain's own", () => {
    expect(verdict([check("x_content_type_options", "PASS"), check("spf_record", "PASS")]).issues).toEqual([]);
    expect(verdict([check("spf_record", "FAIL")], false).issues[0]).not.toHaveProperty("readyMadeFix");
  });
});

describe("where the facts may be read", () => {
  it("only signed-in readers use them, never the scan record or the public report", () => {
    const serialiser = readFileSync("src/server/pulse.ts", "utf8");
    expect(serialiser).not.toMatch(/agentData as \{ (?:fixFacts|resourceOrigins)/);
    for (const f of ["src/app/report/[token]/page.tsx", "src/components/pulse/report-issues.tsx", "src/components/pulse/pulse-report-view.tsx"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/fix-kit|fixFacts/);
    const route = readFileSync("src/app/api/pulse/scans/[scanId]/fix-facts/route.ts", "utf8");
    expect(route.indexOf("requireScanAccess(request")).toBeLessThan(route.indexOf("scanFixFacts(scanId"));
  });
});
