import { prisma } from "@/lib/prisma";
import { targetKey } from "@/lib/pulse-projects";
import { SIGN_OFF_QUESTIONS, type SignOff, type SignOffAnswer } from "@/lib/pulse-signoff";
import { NotFoundError } from "@/server/auth/effective-user";

/**
 * What people have confirmed about a product (src/lib/pulse-signoff.ts), kept per project so an
 * answer carries from one scan to the next. The caller has already been allowed to see the scan.
 */
async function target(scanId: string) {
  const scan = await prisma.pulseScan.findUnique({ where: { id: scanId }, select: { workspaceId: true, inputUrl: true, inputGithubRepo: true, projectName: true } });
  if (!scan) throw new NotFoundError("Scan not found.");
  return { workspaceId: scan.workspaceId, targetKey: targetKey(scan) };
}

export async function getSignOffs(scanId: string): Promise<SignOff[]> {
  const where = await target(scanId);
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

export async function addSignOff(scanId: string, userId: string, input: { question: string; answer: SignOffAnswer; note: string | null }): Promise<void> {
  const where = await target(scanId);
  await prisma.pulseSignOff.create({ data: { ...where, question: input.question, answer: input.answer, note: input.note?.trim() || null, byId: userId } });
}
