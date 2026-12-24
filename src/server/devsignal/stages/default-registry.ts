import { DevSignalStageRegistry } from "./registry";
import { applicationIntakeRunner } from "./application-intake";
import { onlineFootprintRunner } from "./online-footprint";
import { profileConnectionsRunner } from "./profile-connections";

/**
 * The stages Foundry can run by itself ("Run automated stages"). The rest arrive another way, so
 * they have no runner and scoring waits for them rather than inventing a result:
 *   - video_assessment, coding_challenge, starter_fluency: what the candidate hands in (public.ts)
 *   - identity_verification, leadership_interview: a reviewer records them (assessment.ts)
 */
export function createDefaultRegistry(): DevSignalStageRegistry {
  return new DevSignalStageRegistry()
    .register(applicationIntakeRunner)
    .register(profileConnectionsRunner)
    .register(onlineFootprintRunner);
}
