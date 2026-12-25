import { prisma } from "@/lib/prisma";
import { targetKey } from "@/lib/pulse-projects";
import { SIGN_OFF_QUESTIONS, type SignOff, type SignOffAnswer } from "@/lib/pulse-signoff";
import { NotFoundError, type EffectiveUser } from "@/server/auth/effective-user";
import { decisionKeys, projectViewer, viewerOfScan, type ProjectViewer } from "@/server/pulse-project-access";

/**
 * What people have confirmed about a product (src/lib/pulse-signoff.ts), kept per project so an
 * answer carries from one scan to the next. The caller has already been allowed to see the scan.
 * Whether they share the project's answers is settled as it is for findings.
 */
async function target(scanId: string, viewer?: ProjectViewer) {
  const scan = await prisma.pulseScan.findUnique({ where: { id: scanId }, select: { workspaceId: true, clientId: true, triggeredByUserId: true, inputUrl: true, inputGithubRepo: true, projectName: true } });
  if (!scan) throw new NotFoundError("Scan not found.");
  const key = targetKey(scan);
  const setKey = await decisionKeys(scan.workspaceId, viewer === undefined ? await viewerOfScan(scan) : viewer, [key]);
  return { workspaceId: scan.workspaceId, targetKey: setKey(key) };
}

/** With no `viewer` it reads as whoever the scan belongs to, which is never more than they may see. */
export async function getSignOffs(scanId: string, viewer?: ProjectViewer): Promise<SignOff[]> {
  const where = await target(scanId, viewer);
  // Rows are only added, so the newest few of each question are all that is read.
  const rows = await prisma.pulseSignOff.findMany({ where, orderBy: { at: "desc" }, take: 200 });
  const ids = [...new Set(rows.map((r) => r.byId).filter((x): x is string => Boolean(x)))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const known = new Set(SIGN_OFF_QUESTIONS.map((q) => q.id));
  return rows.filter((r) => known.has(r.question)).map((r) => ({
    question: r.question, answer: r.answer as SignOffAnswer, note: r.note, byName: r.byId ? nameOf.get(r.byId) ?? null : null, at: r.at.toISOString(),
  }));
}

export async function addSignOff(scanId: string, user: EffectiveUser, input: { question: string; answer: SignOffAnswer; note: string | null }): Promise<void> {
  const where = await target(scanId, await projectViewer(user));
  await prisma.pulseSignOff.create({ data: { ...where, question: input.question, answer: input.answer, note: input.note?.trim() || null, byId: user.id } });
}
