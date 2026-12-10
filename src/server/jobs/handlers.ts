/**
 * Job handler registry. Maps each `JobType` to its handler. The runner dispatches through this.
 * To add a job: add the type to `JobType` (types.ts) and register its handler here.
 */

import type { Prisma } from "@prisma/client";
import type { JobHandler, JobType } from "@/server/jobs/types";
import { runClientArchive } from "@/server/client-archive";
import { runRetentionSweep } from "@/server/retention/sweep";
import { purgeOldDispatchChats } from "@/server/dispatch/assistant/purge";
import { purgeExpiredOsAudio } from "@/server/os/audio-retention";
import { runCurator } from "@/server/curator/run";
import { runForeman } from "@/server/foreman/run";
import { runRecheckJob } from "@/server/provenance/recheck";

const registry: { [K in JobType]: JobHandler<K> } = {
  CLIENT_ARCHIVE: async (payload) => {
    const result = await runClientArchive(payload.clientId);
    return result as unknown as Prisma.InputJsonValue;
  },
  RETENTION_SWEEP: async (payload) => {
    const result = await runRetentionSweep({ policyKey: payload.policyKey });
    // Dispatch chats are deleted, not tiered to a cold store, so this runs whether or not the
    // workspace has one (runRetentionSweep skips workspaces without).
    const dispatchChats = payload.policyKey ? null : await purgeOldDispatchChats().catch((err) => ({ error: String(err).slice(0, 160) }));
    // Foundry OS audio is deleted 30 days after upload (docs/foundry-os.md), cold store or not.
    const osAudio = payload.policyKey ? null : await purgeExpiredOsAudio().catch((err) => ({ error: String(err).slice(0, 160) }));
    return { ...result, dispatchChats, osAudio } as unknown as Prisma.InputJsonValue;
  },
  CURATOR_RUN: async (payload) => {
    const result = await runCurator({
      workspaceId: payload.workspaceId,
      mode: payload.mode,
      dryRun: payload.dryRun,
    });
    return result as unknown as Prisma.InputJsonValue;
  },
  FOREMAN_RUN: async (payload) => {
    const result = await runForeman({
      workspaceId: payload.workspaceId,
      consolidate: payload.consolidate,
      dryRun: payload.dryRun,
    });
    return result as unknown as Prisma.InputJsonValue;
  },
  COUNTERMARK_RECHECK: async (payload) => {
    const result = await runRecheckJob(payload);
    return result as unknown as Prisma.InputJsonValue;
  },
  YEAR_REVIEW: async (payload, job) => {
    // Imported here: it pulls in the Anthropic and Google clients, which no other job needs.
    const { runYearReview } = await import("@/server/dispatch/year-review/run");
    const result = await runYearReview(payload, { lastAttempt: job.attempts >= job.maxAttempts });
    return result as unknown as Prisma.InputJsonValue;
  },
};

export function getJobHandler(type: string): JobHandler<JobType> | null {
  return (registry as Record<string, JobHandler<JobType>>)[type] ?? null;
}
