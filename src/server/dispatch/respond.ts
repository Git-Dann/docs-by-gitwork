/**
 * Dispatch — the orchestrator. question in, grounded answer out.
 *
 * Order is deliberate: every cheap, deterministic gate runs before anything that costs money or
 * discloses anything. Disabled → stop. External channel → stop. Asker unknown or without Portal →
 * stop. Rate limited → stop. No subject matched → stop and SAY SO (an answer about the wrong
 * client is the worst possible output). Subject outside the asker's access → stop. Only then do
 * we gather evidence, and only then does a token get spent.
 *
 * Everything is answered AS THE ASKER (access.ts). Clients they can't open are not even
 * candidates for matching, so a question about one reads exactly like an unknown name: Dispatch
 * never confirms that a client it won't discuss exists.
 */

import { isGitworkSlug, workspaceIdentity } from "@/lib/workspace-identity";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { TEAM_ROSTER, normalizeRosterName } from "@/lib/team-roster-aliases";
import type { WorkspaceAiFields } from "@/server/ai-provider";
import { runAnswer } from "./answer";
import { resolveDispatchConfig } from "./config";
import { gatherEvidence } from "./evidence";
import { resolveSubject, type ClientCandidate, type PersonCandidate } from "./resolve";
import type { DispatchConfig, DispatchResult } from "./types";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { dispatchDocumentWhere } from "@/lib/document-access";
import type { EffectiveUser } from "@/server/auth/effective-user";
import { documentTypesFor, mayAskDispatch, seesAllClients, subjectAllowed, type AskerScope } from "./access";

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const AI_FIELDS = {
  aiProvider: true,
  anthropicApiKey: true,
  platformAiKeysAllowed: true,
  anthropicModel: true,
  openaiApiKey: true,
  openaiModel: true,
  geminiApiKey: true,
  geminiModel: true,
  localLlmUrl: true,
  localLlmModel: true,
} as const satisfies Prisma.WorkspaceSelect;

export interface AnswerQuestionArgs {
  workspaceId: string;
  question: string;
  /** Slack channel the question came from — the rate-limit bucket. */
  channelId: string;
  /** True when the channel is externally shared (Slack Connect). Never answered. */
  isExternalChannel?: boolean;
  /** Slack's channel_type: "im" is a direct message. Anything else may be posted where others read
   *  it, so only documents set to everyone are mentioned (§279). */
  channelType?: string;
  /** The Foundry member asking, resolved from their Slack account. Null = no match: refused. */
  asker: EffectiveUser | null;
  now?: Date;
}

export async function answerQuestion(args: AnswerQuestionArgs): Promise<DispatchResult> {
  const now = args.now ?? new Date();
  const empty = { subject: null, answer: null, evidence: null, aiModel: null, cached: false };

  const ws = await prisma.workspace.findUnique({
    where: { id: args.workspaceId },
    select: { id: true, slug: true, name: true, branding: true, dispatchConfig: true, ...AI_FIELDS },
  });
  if (!ws) return { ...empty, status: "error", message: "Workspace not found." };

  const config = resolveDispatchConfig(ws.dispatchConfig);
  if (!config.enabled) {
    return { ...empty, status: "error", message: "Dispatch is switched off for this workspace." };
  }

  // Internal delivery state is not client-facing. This is a disclosure gate, not a preference,
  // and there is no switch for it.
  if (args.isExternalChannel) {
    return {
      ...empty,
      status: "error",
      message:
        "This is a shared channel with people outside Gitwork, so I won't post internal delivery detail here. Ask me in an internal channel or a DM.",
    };
  }

  const asker = args.asker;
  if (!asker) {
    return {
      ...empty,
      status: "error",
      message:
        "I can only answer people with a Foundry account, and I couldn't match your Slack account to one. Check your Slack profile email is the one you sign in to Foundry with.",
    };
  }
  if (!mayAskDispatch(asker)) {
    return {
      ...empty,
      status: "error",
      message: "Your Foundry account doesn't include client boards, so I can't answer questions about them for you.",
    };
  }

  if (!(await withinRateLimit(args.workspaceId, args.channelId, config, now))) {
    return {
      ...empty,
      status: "rate_limited",
      message: `That's more than ${config.perChannelPerHour} questions in this channel in an hour — give me a moment.`,
    };
  }

  const question = args.question.trim();
  if (!question) {
    return {
      ...empty,
      status: "no_subject",
      message: "Ask me about a client or a teammate — e.g. “where are we with Acme?”.",
    };
  }

  const scope = await askerScope(asker);
  const candidates = await loadCandidates(args.workspaceId, scope);
  const resolved = resolveSubject(question, candidates);

  if (!resolved.subject) {
    return {
      ...empty,
      status: "no_subject",
      message:
        "I couldn't tell which client or person that's about. Name one explicitly — e.g. “where are we with Acme?” or “what has Priya been working on?”.",
    };
  }

  if (!subjectAllowed(resolved.subject, scope)) {
    return {
      ...empty,
      status: "no_subject",
      message:
        "I can only answer about the clients you work on. Name one of them, e.g. “where are we with Acme?”.",
    };
  }

  const evidence = await gatherEvidence({
    workspaceId: args.workspaceId,
    subject: resolved.subject,
    personFilter: resolved.personFilter,
    config,
    now,
    documentTypes: documentTypesFor(asker),
    documentWhere: dispatchDocumentWhere(asker, args.channelType !== "im"),
  });

  const { answer, aiModel, cached } = await runAnswer({
    workspaceId: args.workspaceId,
    aiFields: ws as WorkspaceAiFields,
    question,
    evidence,
    // Another business's Dispatch speaks for that business, not Gitwork (§271).
    companyName: isGitworkSlug(ws.slug)
      ? null
      : workspaceIdentity({ slug: ws.slug, name: ws.name, branding: parseWorkspaceBranding(ws.branding) }).companyName,
  });

  return { status: "answered", subject: resolved.subject, answer, evidence, aiModel, cached, message: null };
}

/**
 * Per-channel budget over a rolling hour. Counts every exchange row regardless of outcome — a
 * flood of unanswerable questions costs DB work and Slack calls too, so it has to count.
 */
async function withinRateLimit(
  workspaceId: string,
  channelId: string,
  config: DispatchConfig,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - 60 * 60 * 1000);
  const used = await prisma.dispatchExchange.count({
    where: { workspaceId, channelId, createdAt: { gte: since } },
  });
  return used <= config.perChannelPerHour;
}

/** The clients this asker can open. Same rule as the task board (`assignedClientIds`). */
export async function askerScope(asker: EffectiveUser): Promise<AskerScope> {
  if (seesAllClients(asker)) return { seeAll: true, clientIds: new Set() };
  // Loaded lazily: the tasks module pulls in the notification and auth stacks, which the pure
  // Slack triage helpers (and their tests) shouldn't need just to be imported.
  const { assignedClientIds } = await import("@/server/tasks");
  return { seeAll: false, clientIds: new Set(await assignedClientIds(asker)) };
}

/** Clients and teammates a question could be about. Archived clients stay in — "what happened
 *  with X?" about a wrapped-up project is a fair question. Only clients the asker can open are
 *  candidates: Dispatch must not confirm that a client it won't discuss exists. */
export async function loadCandidates(
  workspaceId: string,
  scope: AskerScope,
): Promise<{ clients: ClientCandidate[]; people: PersonCandidate[] }> {
  const [clients, members] = await Promise.all([
    prisma.workspaceClient.findMany({
      where: scope.seeAll ? { workspaceId } : { workspaceId, id: { in: [...scope.clientIds] } },
      select: { id: true, name: true, slug: true },
    }),
    prisma.workspaceMember.findMany({
      where: { workspaceId, ...ACTIVE_MEMBER },
      select: { user: { select: { id: true, name: true, email: true } } },
    }),
  ]);

  // The roster carries the alternate spellings people actually type ("Aashir" for
  // "Mohammad Aashir"), keyed by email so it survives display-name drift in the User row.
  const aliasByEmail = new Map<string, string[]>();
  for (const entry of TEAM_ROSTER) {
    if (entry.aliases?.length) aliasByEmail.set(entry.email.toLowerCase(), entry.aliases);
  }

  const people: PersonCandidate[] = [];
  for (const m of members) {
    const u = m.user;
    if (!u?.email) continue;
    const name = u.name?.trim() || u.email.split("@")[0];
    const aliases = aliasByEmail.get(u.email.toLowerCase()) ?? [];
    // A bare first name is how people actually refer to each other, but only when it's
    // unambiguous across the workspace — otherwise "Ali" could be three people.
    people.push({ id: u.id, name, email: u.email, aliases });
  }

  const firstNameCounts = new Map<string, number>();
  for (const p of people) {
    const first = normalizeRosterName(p.name).split(" ")[0];
    if (first) firstNameCounts.set(first, (firstNameCounts.get(first) ?? 0) + 1);
  }
  for (const p of people) {
    const first = normalizeRosterName(p.name).split(" ")[0];
    if (first && firstNameCounts.get(first) === 1 && !p.aliases?.includes(first)) {
      p.aliases = [...(p.aliases ?? []), first];
    }
  }

  return { clients, people };
}
