/**
 * Dispatch reading the client's latest Pulse scan (§475): the score, whether it can ship, and
 * what is still open, with why each one matters and how to fix it.
 *
 * It reads the same issues, decisions and board tasks as the scan's Findings tab, so an answer
 * in chat and the page can't disagree. Read-only: it never starts a scan. Text a scan copied from
 * the scanned site is wrapped as source material, never instructions.
 */

import { z } from "zod";
import { unreadFromChecks, UNREAD_WHY } from "@/lib/pulse-unread";
import { prisma } from "@/lib/prisma";
import { asSource } from "@/lib/dispatch/prompt";
import { EFFORT_WORDS, TIERS, TIER_WORDS, buildIssues, countIssuesByView } from "@/lib/pulse-issues";
import { hasModuleAccess } from "@/server/auth/module-gate";
import { ecosystemOf } from "@/server/pulse-checks/ecosystem";
import { withGuidance } from "@/server/pulse-checks/guidance";
import { targetKey } from "@/lib/pulse-projects";
import type { DispatchTool } from "./tools";

const MAX_DETAILED = 15;

function tool<S extends z.ZodTypeAny>(t: DispatchTool<S>): DispatchTool {
  return t as unknown as DispatchTool;
}

const pulseFindings = tool({
  name: "pulse_findings",
  description:
    "This client's latest Pulse scan (production readiness, security, legal, accessibility, SEO, code): score, release decision, and the open findings worst first, each with why it matters, how to fix it, how long it takes and who fixes it. Use it for \"is it ready to launch\", \"what should we fix first\", \"is the site secure\" or anything about their Pulse score. When the client has several projects it covers the newest scan and names the others: pass project for one of those. It does not start a scan.",
  input_schema: {
    type: "object",
    properties: { project: { type: "string", description: "Part of the project's name or address, when the client has more than one." } },
    required: [],
    additionalProperties: false,
  },
  schema: z.object({ project: z.string().max(200).optional() }).strict(),
  status: "Reading the Pulse scan",
  async run(scope, { project }) {
    if (!hasModuleAccess("/app/pulse", scope.user.permissions, scope.user.role)) return { text: "This person can't open Pulse, so I can't read its scans for them.", isError: true };
    const scans = await prisma.pulseScan.findMany({
      where: { workspaceId: scope.user.workspaceId, clientId: scope.client.id, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { id: true, projectName: true, inputUrl: true, inputGithubRepo: true, createdAt: true },
    });
    if (scans.length === 0) return { text: `${scope.client.name} has no finished Pulse scan. Someone who can run Pulse can start one from /app/pulse.` };
    // One row per project: a client's newest scan of its app must not hide behind its website's.
    const latest = new Map<string, (typeof scans)[number]>();
    for (const s of scans) if (!latest.has(targetKey(s))) latest.set(targetKey(s), s);
    const projects = [...latest.values()];
    const wanted = project?.trim().toLowerCase();
    const pick = wanted
      ? projects.find((s) => [s.projectName, s.inputUrl, s.inputGithubRepo].some((v) => v?.toLowerCase().includes(wanted)))
      : projects[0];
    const names = projects.map((s) => s.projectName).join(", ");
    if (!pick) return { text: `No scanned project of ${scope.client.name}'s matches that. Scanned: ${names}.` };

    const [{ getFindingStates }, { projectViewer }] = await Promise.all([import("@/server/pulse-findings"), import("@/server/pulse-project-access")]);
    const [scan, found] = await Promise.all([
      prisma.pulseScan.findUniqueOrThrow({
        where: { id: pick.id },
        select: {
          healthScore: true, scoreBreakdown: true, techStack: true, platform: true,
          checks: { select: { checkKey: true, label: true, category: true, status: true, detail: true, evidence: true, confidence: true, trustBucket: true } },
        },
      }),
      getFindingStates(pick.id, await projectViewer(scope.user)),
    ]);
    const unread = unreadFromChecks(scan.checks);
    const issues = buildIssues(withGuidance(scan.checks, ecosystemOf(scan)), found.states, found.tasks);
    const open = issues.filter((i) => i.view === "open");
    const counts = countIssuesByView(issues);
    const gate = (scan.scoreBreakdown as { gate?: { decision?: string } } | null)?.gate?.decision;

    let left = MAX_DETAILED;
    const sections = TIERS.map((tier) => {
      const list = open.filter((i) => i.tier === tier);
      if (list.length === 0) return "";
      const lines = list.map((i) => {
        if (tier === "P3" || left <= 0) return `- ${i.title}`;
        left--;
        return [
          `- ${i.title} (${[i.effort ? EFFORT_WORDS[i.effort] : null, i.owner].filter(Boolean).join(", ")})`,
          i.why ? `  Why: ${i.why}` : "",
          i.fix ? `  Fix: ${i.fix}` : "",
          i.lead.check.detail ? `  Seen: ${i.lead.check.detail.slice(0, 300)}` : "",
        ].filter(Boolean).join("\n");
      });
      return `${TIER_WORDS[tier].title} (${list.length}):\n${lines.join("\n")}`;
    }).filter(Boolean);

    const href = `/app/pulse/${pick.id}`;
    const text = [
      `Pulse scan of ${pick.projectName}, ${pick.createdAt.toISOString().slice(0, 10)}. ${unread ? UNREAD_WHY[unread] : `Score ${scan.healthScore ?? "not set"}/100.`}${gate ? ` Release decision: ${gate}.` : ""}`,
      `Open ${counts.open}, on the board ${counts.in_progress}, dismissed ${counts.dismissed}, couldn't be checked ${counts.unchecked}.`,
      ...sections,
      projects.length > 1 ? `Other scanned projects: ${projects.filter((p) => p.id !== pick.id).map((p) => p.projectName).join(", ")}.` : "",
    ].filter(Boolean).join("\n\n");
    return {
      text: asSource("pulse", pick.id, text),
      sources: [{ kind: "pulse", id: pick.id, label: `Pulse: ${pick.projectName}`, href }],
    };
  },
});

export const PULSE_TOOLS: readonly DispatchTool[] = [pulseFindings];
