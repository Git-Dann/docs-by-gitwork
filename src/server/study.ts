import { prisma } from "@/lib/prisma";
import { dispatchNotification } from "@/server/notifications";
import { BUILT_IN_PERSONAS, getPersonaById } from "@/config/study-personas";
import { generateResearchPlan, generateFollowUps } from "@/server/study-agents/researcher";
import { conductInterview } from "@/server/study-agents/persona";
import { synthesizeTurn, synthesizeSession, generateReport } from "@/server/study-agents/synthesizer";
import type { StudyTurn, SessionTranscript, SessionSynthesis, ResearchPlanOutput } from "@/server/study-agents/types";
import type { AiConfig } from "@/server/pulse-ai";
import { resolveAiConfig as resolveWorkspaceAiConfig } from "@/server/ai-provider";
import { assertSafeAiBaseUrl } from "@/server/outbound-url";
import { isAiBudgetStopped } from "@/server/ai-budget-gate";
import { NotFoundError } from "@/server/auth/effective-user";

/** §430: a study may only be tied to a client of its own business. */
async function assertClientInWorkspace(workspaceClientId: string | null | undefined, workspaceId: string): Promise<void> {
  if (!workspaceClientId) return;
  const found = await prisma.workspaceClient.findFirst({ where: { id: workspaceClientId, workspaceId }, select: { id: true } });
  if (!found) throw new NotFoundError("Client not found");
}

// ── Serialization ─────────────────────────────────────────────────────────────

export interface StudyListItem {
  id: string;
  title: string;
  problemStatement: string;
  status: string;
  sessionMode: string;
  selectedPersonaIds: string[];
  createdAt: string;
  updatedAt: string;
  sessionCount: number;
  completedSessionCount: number;
  workspaceClientId: string | null;
  workspaceClientName: string | null;
  workspaceClientSlug: string | null;
}

export interface StudyClientSummary {
  id: string;
  title: string;
  problemStatement: string;
  status: string;
  sessionMode: string;
  selectedPersonaIds: string[];
  createdAt: string;
  sessionCount: number;
  completedSessionCount: number;
}

export interface StudyPlanQuestionRecord {
  id: string;
  text: string;
  personaIds: string[];
  turnType: string;
  orderIndex: number;
  rationale: string | null;
}

export interface StudyPlanRecord {
  id: string;
  notes: string | null;
  status: string;
  questions: StudyPlanQuestionRecord[];
}

export interface StudySessionRecord {
  id: string;
  personaId: string;
  personaName: string;
  mode: string;
  status: string;
  transcriptData: SessionTranscript | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface StudyRecord {
  id: string;
  title: string;
  problemStatement: string;
  researchGoals: string[];
  status: string;
  sessionMode: string;
  selectedPersonaIds: string[];
  createdAt: string;
  updatedAt: string;
  plan: StudyPlanRecord | null;
  sessions: StudySessionRecord[];
  report: { payload: unknown } | null;
  workspaceClientId: string | null;
  workspaceClientName: string | null;
  workspaceClientSlug: string | null;
  linkedScanId: string | null;
}

function serializeListItem(s: {
  id: string;
  title: string;
  problemStatement: string;
  status: string;
  sessionMode: string;
  selectedPersonaIds: string[];
  createdAt: Date;
  updatedAt: Date;
  workspaceClientId: string | null;
  workspaceClient: { name: string; slug: string } | null;
  sessions: { status: string }[];
}): StudyListItem {
  return {
    id: s.id,
    title: s.title,
    problemStatement: s.problemStatement,
    status: s.status,
    sessionMode: s.sessionMode,
    selectedPersonaIds: s.selectedPersonaIds,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    sessionCount: s.sessions.length,
    completedSessionCount: s.sessions.filter((sess) => sess.status === "COMPLETED").length,
    workspaceClientId: s.workspaceClientId,
    workspaceClientName: s.workspaceClient?.name ?? null,
    workspaceClientSlug: s.workspaceClient?.slug ?? null,
  };
}

// ── Workspace helper ──────────────────────────────────────────────────────────

/** The workspace a study lives in. Studies used to read Gitwork's workspace whoever asked. */
async function getWorkspace(workspaceId: string) {
  return prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
}

// Delegate to the shared resolver (single source of truth for defaults) — the returned
// ResolvedAiConfig is structurally the AiConfig this module uses.
function resolveAiConfig(workspace: Awaited<ReturnType<typeof getWorkspace>>): AiConfig {
  return resolveWorkspaceAiConfig(workspace);
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

export async function listStudies(workspaceId: string, filters?: { workspaceClientId?: string }): Promise<StudyListItem[]> {
  const workspace = await getWorkspace(workspaceId);
  const studies = await prisma.study.findMany({
    where: {
      workspaceId: workspace.id,
      ...(filters?.workspaceClientId !== undefined && { workspaceClientId: filters.workspaceClientId }),
    },
    orderBy: { createdAt: "desc" },
    include: {
      sessions: { select: { status: true } },
      workspaceClient: { select: { name: true, slug: true } },
    },
  });
  return studies.map(serializeListItem);
}

export async function listStudiesForClient(workspaceClientId: string): Promise<StudyClientSummary[]> {
  const studies = await prisma.study.findMany({
    where: { workspaceClientId },
    orderBy: { createdAt: "desc" },
    include: { sessions: { select: { status: true } } },
  });
  return studies.map((s) => ({
    id: s.id,
    title: s.title,
    problemStatement: s.problemStatement,
    status: s.status,
    sessionMode: s.sessionMode,
    selectedPersonaIds: s.selectedPersonaIds,
    createdAt: s.createdAt.toISOString(),
    sessionCount: s.sessions.length,
    completedSessionCount: s.sessions.filter((sess) => sess.status === "COMPLETED").length,
  }));
}

/** A study in `workspaceId`; another business's id reads as null (not found). */
export async function getStudy(studyId: string, workspaceId: string): Promise<StudyRecord | null> {
  const record = await prisma.study.findFirst({
    where: { id: studyId, workspaceId },
    include: {
      plan: { include: { questions: { orderBy: { orderIndex: "asc" } } } },
      sessions: { orderBy: { createdAt: "asc" } },
      report: true,
      workspaceClient: { select: { name: true, slug: true } },
    },
  });
  if (!record) return null;
  return {
    id: record.id,
    title: record.title,
    problemStatement: record.problemStatement,
    researchGoals: record.researchGoals,
    status: record.status,
    sessionMode: record.sessionMode,
    selectedPersonaIds: record.selectedPersonaIds,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    workspaceClientId: record.workspaceClientId,
    workspaceClientName: record.workspaceClient?.name ?? null,
    workspaceClientSlug: record.workspaceClient?.slug ?? null,
    linkedScanId: record.linkedScanId,
    plan: record.plan
      ? {
          id: record.plan.id,
          notes: record.plan.notes,
          status: record.plan.status,
          questions: record.plan.questions.map((q) => ({
            id: q.id,
            text: q.text,
            personaIds: q.personaIds,
            turnType: q.turnType,
            orderIndex: q.orderIndex,
            rationale: q.rationale,
          })),
        }
      : null,
    sessions: record.sessions.map((s) => ({
      id: s.id,
      personaId: s.personaId,
      personaName: s.personaName,
      mode: s.mode,
      status: s.status,
      transcriptData: s.transcriptData ? (s.transcriptData as unknown as SessionTranscript) : null,
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
    })),
    report: record.report ? { payload: record.report.payload } : null,
  };
}

export async function createStudy(workspaceId: string, data: {
  title: string;
  problemStatement: string;
  researchGoals: string[];
  sessionMode: string;
  selectedPersonaIds: string[];
  workspaceClientId?: string | null;
  linkedScanId?: string | null;
}): Promise<StudyRecord> {
  const workspace = await getWorkspace(workspaceId);
  await assertClientInWorkspace(data.workspaceClientId, workspace.id);
  // Only honour a linkedScanId that points at a scan in this workspace, so the back-link
  // can't be pointed at another workspace's scan.
  const linkedScanId =
    data.linkedScanId &&
    (await prisma.pulseScan.findFirst({
      where: { id: data.linkedScanId, workspaceId: workspace.id },
      select: { id: true },
    }))
      ? data.linkedScanId
      : null;
  const study = await prisma.study.create({
    data: {
      workspaceId: workspace.id,
      title: data.title,
      problemStatement: data.problemStatement,
      researchGoals: data.researchGoals,
      sessionMode: data.sessionMode as "ONE_ON_ONE" | "GROUP",
      selectedPersonaIds: data.selectedPersonaIds,
      workspaceClientId: data.workspaceClientId ?? null,
      linkedScanId,
    },
    include: { plan: { include: { questions: true } }, sessions: true, report: true },
  });
  // Mirror the link back onto the scan so the Pulse scan view can surface "View study".
  if (linkedScanId) {
    await prisma.pulseScan.update({
      where: { id: linkedScanId },
      data: { linkedStudyId: study.id },
    });
  }
  return getStudy(study.id, workspace.id) as Promise<StudyRecord>;
}

export async function updateStudy(studyId: string, workspaceId: string, data: Partial<{
  title: string;
  problemStatement: string;
  researchGoals: string[];
  sessionMode: string;
  selectedPersonaIds: string[];
  workspaceClientId: string | null;
}>): Promise<StudyRecord | null> {
  const owned = await prisma.study.count({ where: { id: studyId, workspaceId } });
  if (!owned) return null;
  // §430: status is the runner's alone (no PATCH can mark a study COMPLETED or unstick a run),
  // and the client must be one of this business's.
  await assertClientInWorkspace(data.workspaceClientId, workspaceId);
  await prisma.study.update({
    where: { id: studyId },
    data: {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.problemStatement !== undefined && { problemStatement: data.problemStatement }),
      ...(data.researchGoals !== undefined && { researchGoals: data.researchGoals }),
      ...(data.sessionMode !== undefined && { sessionMode: data.sessionMode as "ONE_ON_ONE" | "GROUP" }),
      ...(data.selectedPersonaIds !== undefined && { selectedPersonaIds: data.selectedPersonaIds }),
      ...(data.workspaceClientId !== undefined && { workspaceClientId: data.workspaceClientId }),
    },
  });
  return getStudy(studyId, workspaceId);
}

export async function deleteStudy(studyId: string, workspaceId: string): Promise<void> {
  await prisma.study.deleteMany({ where: { id: studyId, workspaceId } });
}

// ── Plan ──────────────────────────────────────────────────────────────────────

/** Statuses during which a study is busy: neither a run nor a plan generation may start. */
const BUSY_STATUSES = ["RUNNING", "PLAN_GENERATING"] as const;

/**
 * §430: flip the study to PLAN_GENERATING only if nothing is already running on it. A
 * conditional updateMany, so two POSTs at once can't both win: false means the caller 409s.
 */
export async function claimPlanGeneration(studyId: string, workspaceId: string): Promise<boolean> {
  const { count } = await prisma.study.updateMany({
    where: { id: studyId, workspaceId, status: { notIn: [...BUSY_STATUSES] } },
    data: { status: "PLAN_GENERATING" },
  });
  return count > 0;
}

/** §430: the same claim for a run (status → RUNNING). False means a run or plan is in progress. */
export async function claimStudyRun(studyId: string, workspaceId: string): Promise<boolean> {
  const { count } = await prisma.study.updateMany({
    where: { id: studyId, workspaceId, status: { notIn: [...BUSY_STATUSES] } },
    data: { status: "RUNNING" },
  });
  return count > 0;
}

export async function triggerPlanGeneration(studyId: string): Promise<void> {
  const study = await prisma.study.findUniqueOrThrow({ where: { id: studyId } });

  try {
    // The study's own workspace and AI keys (the route has already checked it is the caller's).
    // Inside the try (§430): the route has already claimed PLAN_GENERATING, so a missing key
    // must put the study back rather than leave it generating forever.
    const workspace = await getWorkspace(study.workspaceId);
    const aiConfig = resolveAiConfig(workspace);
    if (!aiConfig.apiKey) throw new Error(`No ${aiConfig.provider} API key configured. Add it in Settings → Integrations.`);
    await assertSafeAiBaseUrl(aiConfig, workspace.id);

    // Set status to PLAN_GENERATING and ensure plan row exists
    await prisma.study.update({ where: { id: studyId }, data: { status: "PLAN_GENERATING" } });
    await prisma.studyResearchPlan.upsert({
      where: { studyId },
      create: { studyId, status: "GENERATING" },
      update: { status: "GENERATING" },
    });

    const personas = BUILT_IN_PERSONAS.filter((p) => study.selectedPersonaIds.includes(p.id));
    const result: ResearchPlanOutput = await generateResearchPlan(
      { title: study.title, problemStatement: study.problemStatement, researchGoals: study.researchGoals },
      personas,
      aiConfig,
      workspace.id,
    );

    // Delete existing questions and replace
    const plan = await prisma.studyResearchPlan.findUniqueOrThrow({ where: { studyId } });
    await prisma.studyPlanQuestion.deleteMany({ where: { planId: plan.id } });

    await prisma.$transaction(
      result.questions.map((q, i) =>
        prisma.studyPlanQuestion.create({
          data: {
            planId: plan.id,
            text: q.text,
            personaIds: q.personaIds,
            turnType: "SINGLE",
            orderIndex: i,
            rationale: q.rationale,
          },
        }),
      ),
    );

    await prisma.studyResearchPlan.update({ where: { studyId }, data: { status: "READY" } });
    await prisma.study.update({ where: { id: studyId }, data: { status: "PLAN_READY" } });
  } catch (err) {
    await prisma.studyResearchPlan.updateMany({ where: { studyId }, data: { status: "DRAFT" } });
    await prisma.study.update({ where: { id: studyId }, data: { status: "DRAFT" } });
    throw err;
  }
}

export async function savePlan(
  studyId: string,
  questions: Array<{ id?: string; text: string; personaIds: string[]; turnType: string; orderIndex: number; rationale?: string }>,
  notes: string | null,
  status: "DRAFT" | "LOCKED",
): Promise<void> {
  const plan = await prisma.studyResearchPlan.upsert({
    where: { studyId },
    create: { studyId, notes, status },
    update: { notes, status },
  });

  // Replace all questions
  await prisma.studyPlanQuestion.deleteMany({ where: { planId: plan.id } });
  if (questions.length > 0) {
    await prisma.$transaction(
      questions.map((q, i) =>
        prisma.studyPlanQuestion.create({
          data: {
            planId: plan.id,
            text: q.text,
            personaIds: q.personaIds,
            turnType: (q.turnType === "SEQUENCED_FLOW" ? "SEQUENCED_FLOW" : "SINGLE") as "SINGLE" | "SEQUENCED_FLOW",
            orderIndex: i,
            rationale: q.rationale ?? null,
          },
        }),
      ),
    );
  }

  if (status === "LOCKED") {
    await prisma.study.update({ where: { id: studyId }, data: { status: "PLAN_READY" } });
  }
}

// ── Study Runner ──────────────────────────────────────────────────────────────

/**
 * §430: any error — a missing key, the AI budget's hard stop, a database failure — ends the
 * study FAILED, with unfinished sessions FAILED too. Before, a throw after the route had set
 * RUNNING left the study RUNNING forever.
 */
export async function runStudy(studyId: string): Promise<void> {
  try {
    await runStudyBody(studyId);
  } catch (err) {
    try {
      await prisma.studySession.updateMany({
        where: { studyId, status: { in: ["PENDING", "RUNNING"] } },
        data: { status: "FAILED", completedAt: new Date() },
      });
      await prisma.study.updateMany({ where: { id: studyId }, data: { status: "FAILED" } });
    } catch (markErr) {
      console.error("[study] could not mark the study failed:", markErr);
    }
    throw err;
  }
}

/** The AI budget's hard stop ends the whole run; anything else is counted and the run goes on. */
function rethrowIfBudgetStopped(err: unknown): void {
  if (isAiBudgetStopped(err)) throw err;
}

async function runStudyBody(studyId: string): Promise<void> {
  const study = await prisma.study.findUniqueOrThrow({
    where: { id: studyId },
    include: { plan: { include: { questions: { orderBy: { orderIndex: "asc" } } } } },
  });
  // The study's own workspace and AI keys (the route has already checked it is the caller's).
  const workspace = await getWorkspace(study.workspaceId);
  const aiConfig = resolveAiConfig(workspace);
  if (!aiConfig.apiKey) throw new Error(`No ${aiConfig.provider} API key configured. Add it in Settings → Integrations.`);
  await assertSafeAiBaseUrl(aiConfig, workspace.id);

  if (!study.plan || study.plan.questions.length === 0) {
    throw new Error("Study has no plan questions. Generate and lock a plan first.");
  }

  const questions = study.plan.questions;

  // Create sessions
  let sessionSpecs: Array<{ personaId: string; personaName: string }>;
  if (study.sessionMode === "GROUP") {
    sessionSpecs = [{ personaId: "group", personaName: "Group Session" }];
  } else {
    sessionSpecs = study.selectedPersonaIds.map((pid) => {
      const persona = getPersonaById(pid);
      return { personaId: pid, personaName: persona?.name ?? pid };
    });
  }

  await prisma.study.update({ where: { id: studyId }, data: { status: "RUNNING" } });

  // Delete any existing sessions from a previous run
  await prisma.studySession.deleteMany({ where: { studyId } });

  const sessions = await prisma.$transaction(
    sessionSpecs.map((spec) =>
      prisma.studySession.create({
        data: {
          studyId,
          personaId: spec.personaId,
          personaName: spec.personaName,
          mode: study.sessionMode as "ONE_ON_ONE" | "GROUP",
          status: "PENDING",
        },
      }),
    ),
  );

  const allSessionSyntheses: SessionSynthesis[] = [];
  // §430: what actually worked, so a run whose every AI call failed doesn't end COMPLETED.
  let completedSessions = 0;

  for (const session of sessions) {
    await prisma.studySession.update({
      where: { id: session.id },
      data: { status: "RUNNING", startedAt: new Date() },
    });

    const personaDef = getPersonaById(session.personaId);
    const studyTurns: StudyTurn[] = [];
    const sessionHistory: Array<{ question: string; answer: string }> = [];
    let answered = 0;
    let interviewFailures = 0;

    // For group mode, iterate over all personas per question; for 1-on-1, use the session's persona
    const personasToInterview = study.sessionMode === "GROUP"
      ? BUILT_IN_PERSONAS.filter((p) => study.selectedPersonaIds.includes(p.id))
      : personaDef ? [personaDef] : [];

    for (const question of questions) {
      const exchanges: StudyTurn["exchanges"] = [];
      const allResponses: Array<{ personaId: string; personaName: string; spoken: string; sentiment: string | null; painPoints: string[]; delights: string[]; confusionPoints: string[] }> = [];

      for (const persona of personasToInterview) {
        try {
          const response = await conductInterview(persona, study, question.text, sessionHistory, aiConfig, workspace.id);
          exchanges.push({ question: question.text, response, isFollowUp: false, depth: 0 });
          allResponses.push({ personaId: persona.id, personaName: persona.name, ...response });
          sessionHistory.push({ question: question.text, answer: response.spoken });
          answered++;

          // Follow-ups (max depth 2)
          const alreadyAsked: string[] = [];
          for (let depth = 1; depth <= 2; depth++) {
            const lastExchange = exchanges[exchanges.length - 1];
            const fu = await generateFollowUps(
              lastExchange.question,
              persona.name,
              lastExchange.response.spoken,
              depth,
              alreadyAsked,
              aiConfig,
              workspace.id,
            );
            if (fu.followUps.length === 0) break;
            const followUp = fu.followUps[0];
            alreadyAsked.push(followUp.question);
            const fuResponse = await conductInterview(persona, study, followUp.question, sessionHistory, aiConfig, workspace.id);
            exchanges.push({ question: followUp.question, response: fuResponse, isFollowUp: true, depth });
            sessionHistory.push({ question: followUp.question, answer: fuResponse.spoken });
          }
        } catch (err) {
          // If one persona fails, continue with others — unless the budget stop is in force (§430).
          rethrowIfBudgetStopped(err);
          interviewFailures++;
          console.error(`[study] interview failed (study ${studyId}, persona ${persona.id}):`, err);
        }
      }

      let synthesis;
      try {
        synthesis = await synthesizeTurn(question.text, allResponses, aiConfig, workspace.id);
      } catch (err) {
        // Non-fatal: the turn keeps its answers without a synthesis.
        rethrowIfBudgetStopped(err);
      }

      studyTurns.push({ questionText: question.text, exchanges, synthesis });

      // Save progress after each turn
      const transcript: SessionTranscript = {
        sessionId: session.id,
        personaId: session.personaId,
        personaName: session.personaName,
        status: "running",
        turns: studyTurns,
      };
      await prisma.studySession.update({
        where: { id: session.id },
        data: { transcriptData: transcript as object },
      });
    }

    // Session synthesis
    let sessionSynthesis: SessionSynthesis | undefined;
    const primaryPersona = personaDef ?? BUILT_IN_PERSONAS[0];
    try {
      sessionSynthesis = await synthesizeSession(primaryPersona, studyTurns, aiConfig, workspace.id);
      allSessionSyntheses.push(sessionSynthesis);
    } catch (err) {
      // Non-fatal
      rethrowIfBudgetStopped(err);
    }

    // §430: a session where no persona answered a single question failed; it is not COMPLETED.
    const sessionFailed = answered === 0;
    if (!sessionFailed) completedSessions++;
    else console.error(`[study] session ${session.id} got no answers (${interviewFailures} interview failures)`);

    const finalTranscript: SessionTranscript = {
      sessionId: session.id,
      personaId: session.personaId,
      personaName: session.personaName,
      status: sessionFailed ? "failed" : "completed",
      turns: studyTurns,
      synthesis: sessionSynthesis,
    };

    await prisma.studySession.update({
      where: { id: session.id },
      data: { status: sessionFailed ? "FAILED" : "COMPLETED", completedAt: new Date(), transcriptData: finalTranscript as object },
    });
  }

  // §430: nothing answered means nothing to report on.
  if (completedSessions === 0) {
    await prisma.study.update({ where: { id: studyId }, data: { status: "FAILED" } });
    return;
  }

  // Generate final report
  let reportFailed = false;
  try {
    const reportPayload = await generateReport(study, allSessionSyntheses, aiConfig, workspace.id);
    await prisma.studyReport.upsert({
      where: { studyId },
      create: { studyId, payload: reportPayload as object },
      update: { payload: reportPayload as object },
    });
    dispatchNotification({
      event: "study.report_ready",
      workspaceId: study.workspaceId,
      target: { kind: "admins" },
      title: `"${study.title}" report is ready`,
      actionUrl: `/app/study/${studyId}`,
      groupKey: `study.report_ready:${studyId}`,
    });
  } catch (err) {
    // §430: a study whose report failed is FAILED, not COMPLETED with nothing to read.
    rethrowIfBudgetStopped(err);
    reportFailed = true;
    console.error(`[study] report failed for study ${studyId}:`, err);
  }

  await prisma.study.update({ where: { id: studyId }, data: { status: reportFailed ? "FAILED" : "COMPLETED" } });
}
