import { decodeTargetKey, targetKey } from "@/lib/pulse-projects";
import { describeStep, step, type JourneyRecord, type JourneyRunDetail, type JourneyRunSummary, type JourneyStep } from "@/lib/pulse-journeys/steps";

/** Journeys for the public demo: one that works and one that broke this morning. All made up. */
const HOUR = 3_600_000;
const SITE = "https://fairwaynine.co.uk";
const KEY = targetKey({ inputUrl: SITE, inputGithubRepo: null, inputType: "URL", projectName: "Fairway Nine" });
const BROKE = 'Step 4: Pulse couldn\'t find "Add to basket" after 15 seconds. The nearest thing on the page is a button called "Buy now".';

const HOME: JourneyStep[] = [step("open", { value: "/" }), step("cookies"), step("expectText", { value: "Book your next round" })];
const BASKET: JourneyStep[] = [
  step("open", { value: "/shop" }), step("cookies"), step("click", { target: "Tour glove" }), step("click", { target: "Add to basket" }), step("click", { target: "Checkout" }), step("expectAddress", { value: "/checkout" }),
];

function runs(prefix: string, broken: number): JourneyRunSummary[] {
  return Array.from({ length: 14 }, (_, i) => {
    const status = i < broken ? "FAILED" as const : i === 8 ? "COULD_NOT_RUN" as const : "PASSED" as const;
    return {
      id: `${prefix}-run-${i}`, status, trigger: "SCHEDULE" as const, startedAt: new Date(Date.now() - (i * 24 + 3) * HOUR).toISOString(), durationMs: status === "FAILED" ? 18_400 : 4_100 + i * 130,
      failedStep: status === "FAILED" ? 4 : null, message: status === "FAILED" ? BROKE : status === "COULD_NOT_RUN" ? "The site's bot protection stopped Pulse. A person may well get through, so this says nothing about whether it works." : null,
    };
  });
}

function journeys(): JourneyRecord[] {
  const one = (id: string, name: string, steps: JourneyStep[], broken: number): JourneyRecord => {
    const history = runs(id, broken);
    return {
      id, name, baseUrl: SITE, targetKey: KEY, steps, viewport: "DESKTOP", frequency: "DAILY", isActive: true, notifyOnBreak: true, notifyOnRecovery: true, secretNames: [],
      lastStatus: history[0].status, lastRunAt: history[0].startedAt, lastPassedAt: history[broken].startedAt, alertedAt: broken ? history[0].startedAt : null, runs: history,
    };
  };
  return [one("demo-journey-home", "Home page loads", HOME, 0), one("demo-journey-basket", "Add to basket and reach the checkout", BASKET, 1)];
}

export function demoJourneys(pathname: string, scans: { id: string; inputUrl: string | null; inputGithubRepo: string | null; inputType: string; projectName: string }[], search?: URLSearchParams): unknown {
  const all = journeys();
  const run = pathname.match(/^\/api\/pulse\/journeys\/([^/]+)\/runs\/([^/]+)$/);
  if (run) {
    const journey = all.find((j) => j.id === run[1]);
    const found = journey?.runs.find((r) => r.id === run[2]);
    if (!journey || !found) return { run: null };
    const detail: JourneyRunDetail = {
      ...found, journeyId: journey.id, viewport: "DESKTOP", finalUrl: found.status === "FAILED" ? `${SITE}/shop/tour-glove` : SITE, hasFailureShot: false, hasEndShot: false,
      consoleErrors: [], failedRequests: [],
      steps: journey.steps.map((s, i) => {
        const at = found.failedStep;
        const status = found.status === "COULD_NOT_RUN" ? "not_reached" as const : at === null || i + 1 < at ? "passed" as const : i + 1 === at ? "failed" as const : "not_reached" as const;
        return { id: s.id, number: i + 1, label: describeStep(s), status, ms: status === "passed" ? 380 + i * 210 : status === "failed" ? 15_000 : null };
      }),
    };
    return { run: detail };
  }
  const scanId = search?.get("scanId");
  if (scanId) {
    const scan = scans.find((s) => s.id === scanId);
    return { journeys: scan && targetKey(scan) === KEY ? all : [] };
  }
  const project = search?.get("project");
  const mine = project ? decodeTargetKey(project) === KEY : false;
  return { journeys: mine ? all : [], baseUrl: mine ? SITE : null, secretsAvailable: true };
}
