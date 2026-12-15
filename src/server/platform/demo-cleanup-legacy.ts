/**
 * What the demo seeds wrote before §367, frozen (§367).
 *
 * §367 gave two seeds invented names in place of ones a real business or person could hold: the
 * Pulse scan was of "Estato", and the DevSignal candidates had plain GitHub handles. The rows the
 * old seed routes wrote into Gitwork's workspace still carry those, so the leftovers cleanup
 * (`demo-cleanup.ts`) has to find them by them. These are exactly what the seed files said from
 * May to December 2026 (checked against every commit that touched them), not a pattern.
 *
 * They only ever FIND rows to delete; nothing here is shown or seeded. That's why this one file
 * is allowed the old names that `demo-no-real-clients.test.ts` bans everywhere else.
 */

import { devSignalDemoEmail } from "@/server/devsignal/seed-demo";

/** `src/app/api/dev/seed-demo/route.ts` before §366, `src/server/demo-seeds/pulse.ts` before §367. */
export const LEGACY_PULSE_DEMO_SCANS: ReadonlyArray<{
  projectName: string;
  inputGithubRepo: string;
  scanVersion: string;
  healthScore: number;
}> = [
  { projectName: "Estato", inputGithubRepo: "estato-hq/estato-platform", scanVersion: "2.0", healthScore: 63 },
];

/**
 * `src/server/devsignal/seed-demo.ts` before §367: the same people, without the `demo-` prefix.
 * Their address followed the same rule then as now (`devSignalDemoEmail`).
 */
const LEGACY_DEVSIGNAL: ReadonlyArray<{ githubHandle: string; name: string }> = [
  { githubHandle: "amara-okafor", name: "Amara Okafor" },
  { githubHandle: "diego-martins", name: "Diego Martins" },
  { githubHandle: "mei-lin-dev", name: "Mei Lin" },
  { githubHandle: "tomasz-kowalski", name: "Tomasz Kowalski" },
  { githubHandle: "priya-nair", name: "Priya Nair" },
  { githubHandle: "luca-bianchi", name: "Luca Bianchi" },
  { githubHandle: "sofia-reyes", name: "Sofia Reyes" },
  { githubHandle: "kwame-mensah", name: "Kwame Mensah" },
  { githubHandle: "elena-petrova", name: "Elena Petrova" },
  { githubHandle: "hiro-tanaka", name: "Hiro Tanaka" },
  { githubHandle: "fatima-alsayed", name: "Fatima Al-Sayed" },
  { githubHandle: "noah-williams", name: "Noah Williams" },
  { githubHandle: "ana-costa", name: "Ana Costa" },
  { githubHandle: "sam-patel-dev", name: "Sam Patel" },
];

export const LEGACY_DEVSIGNAL_DEMO_CANDIDATES: ReadonlyArray<{ githubHandle: string; name: string; email: string }> =
  LEGACY_DEVSIGNAL.map((c) => ({ ...c, email: devSignalDemoEmail(c.githubHandle) }));
