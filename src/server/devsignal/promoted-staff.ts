import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEVSIGNAL_DEMO_CANDIDATES } from "./seed-demo";
import { LEGACY_DEVSIGNAL_DEMO_CANDIDATES } from "@/server/platform/demo-cleanup-legacy";

/**
 * What promoting someone makes them: one of the team's developers. `origin` is what Staff, HR,
 * Backstage and search go by, and a vetting candidate starts EXTERNAL, so publishing them alone
 * put them in Developers and nowhere else.
 */
export const PROMOTED_TO_STAFF = {
  origin: "INTERNAL",
  isDeveloper: true,
  published: true,
  status: "CODECLEAR_COMPLETE",
} satisfies Prisma.CandidateUpdateInput;

const DEMO_PEOPLE = [...DEVSIGNAL_DEMO_CANDIDATES, ...LEGACY_DEVSIGNAL_DEMO_CANDIDATES].map(({ githubHandle, email }) => ({ githubHandle, email }));

/**
 * Put right the people promoted before that was so. Runs at start-up and is a no-op once done:
 * nothing promoted since is left EXTERNAL. The showcase candidates stay as they were made, which
 * is how the leftovers cleanup finds them (§367).
 */
export async function moveEarlierPromotionsToStaff(): Promise<number> {
  const { count } = await prisma.candidate.updateMany({
    where: {
      origin: "EXTERNAL",
      published: true,
      devSignalAssessments: { some: { promotedToCode: true } },
      NOT: { OR: DEMO_PEOPLE },
    },
    data: { origin: PROMOTED_TO_STAFF.origin, isDeveloper: PROMOTED_TO_STAFF.isDeveloper },
  });
  return count;
}
