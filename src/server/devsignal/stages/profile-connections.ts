import { prisma } from "@/lib/prisma";
import { DEV_SIGNAL_STAGE_NAMES, type DevSignalStageContext, type DevSignalStageResultInput, type DevSignalStageRunner } from "./types";

/**
 * Stage 2: profile connections. Is there somewhere to look at their work? A GitHub account (checked
 * against GitHub when they typed it), plus one other place: a LinkedIn profile or a portfolio, either
 * will do. It reads only what they gave us, calls nobody, and keeps yes or no, never the addresses.
 */

function hostOf(url: string | null): string | null {
  const v = url?.trim();
  if (!v) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return parsed.hostname.includes(".") ? parsed.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

export interface ProfileLinks {
  githubHandle: string | null;
  linkedinUrl: string | null;
  portfolioUrl: string | null;
}

export function scoreProfileConnections(c: ProfileLinks): Omit<DevSignalStageResultInput, "durationMs"> {
  const handle = c.githubHandle?.trim();
  const github = Boolean(handle) && handle !== "unknown";
  const linkedin = /(^|\.)linkedin\.com$/.test(hostOf(c.linkedinUrl) ?? "");
  const portfolio = hostOf(c.portfolioUrl) !== null;
  const other = linkedin || portfolio;
  const flags: DevSignalStageResultInput["flags"] = [];
  if (!github) flags.push({ severity: "warn", code: "no_github", message: "No GitHub username, so there's no public code to look at." });
  if (!other) flags.push({ severity: "info", code: "no_other_profile", message: "No LinkedIn or portfolio link that works as an address." });
  return {
    stageId: "profile_connections",
    stageName: DEV_SIGNAL_STAGE_NAMES.profile_connections,
    stageVersion: "profiles-v1",
    status: github && other ? "PASS" : github || other ? "WARN" : "FAIL",
    weight: 0,
    subScores: [
      { key: "github", label: "GitHub", score: github ? 70 : 0, maxScore: 70 },
      { key: "other_profile", label: "LinkedIn or portfolio", score: other ? 30 : 0, maxScore: 30 },
    ],
    rawSignals: { github, linkedin, portfolio },
    evidence: [],
    flags,
  };
}

export const profileConnectionsRunner: DevSignalStageRunner = {
  stageId: "profile_connections",
  stageName: DEV_SIGNAL_STAGE_NAMES.profile_connections,
  stageVersion: "profiles-v1",
  async run(context: DevSignalStageContext): Promise<DevSignalStageResultInput> {
    const started = Date.now();
    const candidate = await prisma.candidate.findFirst({
      where: { id: context.candidateId, workspaceId: context.workspaceId },
      select: { githubHandle: true, linkedinUrl: true, portfolioUrl: true },
    });
    // A thrown runner is recorded as an ERROR for this stage alone (runStages).
    if (!candidate) throw new Error("Candidate not found.");
    return { ...scoreProfileConnections(candidate), durationMs: Date.now() - started };
  },
};
