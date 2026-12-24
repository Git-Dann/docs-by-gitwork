import { fixFactsFrom, withoutPrivateCode, type FixFacts } from "@/lib/pulse-fix-kit/facts";
import { prisma } from "@/lib/prisma";
import { isExternalRole } from "@/types/auth";

/**
 * What a scan's ready-made fixes are written from. Kept out of the scan record itself, because
 * that is also what the public report is made of, and this holds the product's own files. A guest
 * gets repository files only when the repository is known to be public.
 *
 * The caller has already checked that this person may open the scan.
 */
export async function scanFixFacts(scanId: string, workspaceId: string, role: Parameters<typeof isExternalRole>[0]): Promise<FixFacts | null> {
  const scan = await prisma.pulseScan.findFirst({ where: { id: scanId, workspaceId }, select: { agentData: true } });
  const facts = fixFactsFrom(scan?.agentData);
  return facts && isExternalRole(role) ? withoutPrivateCode(facts) : facts;
}
