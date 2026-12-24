/**
 * Journeys: the steps a person takes on a product, written so somebody who doesn't code can
 * read and change them. Pure, so the editor, the API and the runner share one definition.
 *
 * Nothing here involves an AI model: a journey is a list of fixed steps, and the same list
 * against the same site gives the same answer.
 */

export const STEP_KINDS = [
  "open", "click", "type", "secret", "choose", "press", "tick", "cookies",
  "waitFor", "expectText", "expectNoText", "expectAddress", "expectVisible", "expectTitle",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** How to find the thing. "auto" is what a person would do: whatever it is called on the page. */
export const FIND_BY = ["auto", "text", "label", "placeholder", "role", "css"] as const;
export type FindBy = (typeof FIND_BY)[number];

export const ROLES = ["button", "link", "textbox", "checkbox", "radio", "combobox", "heading", "tab", "menuitem", "dialog", "image"] as const;
export type FindRole = (typeof ROLES)[number];

export const KEYS = ["Enter", "Tab", "Escape", "Space", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Backspace"] as const;
export type StepKey = (typeof KEYS)[number];

export interface JourneyStep {
  id: string;
  kind: StepKind;
  /** What to act on or look for, as it reads on the page. */
  target?: string;
  by?: FindBy;
  role?: FindRole;
  /** The path to open, the words to type, the option to choose, the text to expect. */
  value?: string;
  /** The NAME of a saved secret, never its value. */
  secret?: string;
  /** "This submits something": without it a step that would send a form is refused. */
  submits?: boolean;
  /** On a tick step: take the tick off instead. */
  untick?: boolean;
  /** How long to wait for this one step, in seconds. */
  seconds?: number;
}

export type Viewport = "PHONE" | "DESKTOP";
export type JourneyFrequency = "OFF" | "HOURLY" | "DAILY";
export type RunStatus = "RUNNING" | "PASSED" | "FAILED" | "COULD_NOT_RUN";
export type RunTrigger = "MANUAL" | "SCHEDULE" | "RETRY";

export interface JourneyStepResult {
  id: string;
  /** 1-based. */
  number: number;
  label: string;
  status: "waiting" | "running" | "passed" | "failed" | "not_reached";
  ms: number | null;
  /** Why it failed. */
  message?: string;
  /** Something worth knowing about a step that worked. */
  note?: string;
}

export interface JourneyConsoleError { step: number; text: string }
export interface JourneyFailedRequest { step: number; method: string; url: string; reason: string }

export interface JourneyRunSummary {
  id: string;
  status: RunStatus;
  trigger: RunTrigger;
  startedAt: string;
  durationMs: number | null;
  failedStep: number | null;
  message: string | null;
}

export interface JourneyRunDetail extends JourneyRunSummary {
  journeyId: string;
  viewport: Viewport;
  steps: JourneyStepResult[];
  consoleErrors: JourneyConsoleError[];
  failedRequests: JourneyFailedRequest[];
  finalUrl: string | null;
  hasFailureShot: boolean;
  hasEndShot: boolean;
}

export interface JourneyRecord {
  id: string;
  name: string;
  baseUrl: string;
  targetKey: string;
  steps: JourneyStep[];
  viewport: Viewport;
  frequency: JourneyFrequency;
  isActive: boolean;
  notifyOnBreak: boolean;
  notifyOnRecovery: boolean;
  /** Names of the secrets saved, never values. */
  secretNames: string[];
  lastStatus: RunStatus | null;
  lastRunAt: string | null;
  lastPassedAt: string | null;
  alertedAt: string | null;
  /** Newest first. */
  runs: JourneyRunSummary[];
}

export const MAX_STEPS = 40;
export const MAX_JOURNEYS_PER_PROJECT = 25;
export const MAX_SECRETS = 10;
/** Shorter than this and hiding the value in a result would also hide ordinary words. */
export const MIN_SECRET_LENGTH = 4;
export const KEEP_RUNS = 50;
export const DEFAULT_STEP_SECONDS = 15;
/** A page gets longer: calling a slow site broken when it was only slow is worse than waiting. */
export const DEFAULT_OPEN_SECONDS = 30;
export const defaultSeconds = (kind: StepKind) => (kind === "open" ? DEFAULT_OPEN_SECONDS : DEFAULT_STEP_SECONDS);
export const MAX_STEP_SECONDS = 60;

const TARGET_KINDS: ReadonlySet<StepKind> = new Set(["click", "type", "secret", "choose", "tick", "waitFor", "expectVisible"]);
export const needsTarget = (kind: StepKind) => TARGET_KINDS.has(kind);
/** Steps whose press could send a form. */
export const canSubmit = (kind: StepKind) => kind === "click" || kind === "press" || kind === "choose" || kind === "tick";

export const KIND_LABELS: Record<StepKind, string> = {
  open: "Open a page",
  click: "Click or tap",
  type: "Type into a box",
  secret: "Type a saved secret",
  choose: "Choose an option",
  press: "Press a key",
  tick: "Tick or untick a box",
  cookies: "Close the cookie banner",
  waitFor: "Wait for something to appear",
  expectText: "Expect these words",
  expectNoText: "Expect these words to be gone",
  expectAddress: "Expect the address to contain",
  expectVisible: "Expect to see a button, box or link",
  expectTitle: "Expect the page title to contain",
};

export const FIND_LABELS: Record<FindBy, string> = {
  auto: "What it says on the page",
  text: "Exact words on the page",
  label: "The label beside the box",
  placeholder: "The grey hint in the box",
  role: "A kind of thing and its name",
  css: "A CSS selector",
};

export const ROLE_LABELS: Record<FindRole, string> = {
  button: "button", link: "link", textbox: "text box", checkbox: "tick box", radio: "radio button", combobox: "drop-down",
  heading: "heading", tab: "tab", menuitem: "menu item", dialog: "dialog", image: "picture",
};

const q = (s: string | undefined) => `"${(s ?? "").trim()}"`;

export function describeTarget(step: Pick<JourneyStep, "target" | "by" | "role">): string {
  if (step.by === "css") return `the element ${step.target?.trim() ?? ""}`;
  if (step.by === "role" && step.role) return `the ${ROLE_LABELS[step.role]} ${q(step.target)}`;
  if (step.by === "placeholder") return `the box with the hint ${q(step.target)}`;
  return q(step.target);
}

/** One step in plain words. Names a secret, never its value. */
export function describeStep(step: JourneyStep): string {
  switch (step.kind) {
    case "open": return `Open ${step.value?.trim() || "/"}`;
    case "click": return `Click ${describeTarget(step)}`;
    case "type": return `Type ${q(step.value)} into ${describeTarget(step)}`;
    case "secret": return `Type the saved secret ${q(step.secret)} into ${describeTarget(step)}`;
    case "choose": return `Choose ${q(step.value)} in ${describeTarget(step)}`;
    case "press": return `Press ${step.value || "Enter"}`;
    case "tick": return `${step.untick ? "Untick" : "Tick"} ${describeTarget(step)}`;
    case "cookies": return "Close the cookie banner, if there is one";
    case "waitFor": return `Wait for ${describeTarget(step)} to appear`;
    case "expectText": return `Expect to see ${q(step.value)}`;
    case "expectNoText": return `Expect not to see ${q(step.value)}`;
    case "expectAddress": return `Expect the address to contain ${q(step.value)}`;
    case "expectVisible": return `Expect to see ${describeTarget(step)}`;
    case "expectTitle": return `Expect the page title to contain ${q(step.value)}`;
  }
}

const PASSWORDISH = /pass(word|code|phrase)|\bpin\b|security code|\bcvv\b|\bcvc\b|card number|one[- ]time code/i;

/** What is wrong with a step, in words the editor shows beside it. Null when it is fine. */
export function stepProblem(step: JourneyStep, secretNames: readonly string[]): string | null {
  const target = step.target?.trim() ?? "";
  const value = step.value?.trim() ?? "";
  if (needsTarget(step.kind) && !target) return "Say which button, box or link, as it reads on the page.";
  if (step.kind === "open" && value && !/^\//.test(value) && !/^https?:\/\//i.test(value)) return "Start the page with a slash, like /contact.";
  if (step.kind === "type" && !step.value) return "Say what to type.";
  if (step.kind === "type" && PASSWORDISH.test(target)) return "This looks like a password or card box. Use \"Type a saved secret\" so the value is encrypted and never shown.";
  if (step.kind === "choose" && !value) return "Say which option to choose.";
  if (step.kind === "press" && value && !(KEYS as readonly string[]).includes(value)) return "Pick a key from the list.";
  if (step.kind === "secret") {
    if (!step.secret) return "Pick which saved secret to type.";
    if (!secretNames.includes(step.secret)) return `There is no saved secret called "${step.secret}" yet. Add it under Saved secrets.`;
  }
  if (["expectText", "expectNoText", "expectAddress", "expectTitle"].includes(step.kind) && !value) return "Say what to look for.";
  return null;
}

/** Problems across the whole journey, or an empty list. */
export function journeyProblems(steps: readonly JourneyStep[], secretNames: readonly string[]): { step: number | null; problem: string }[] {
  const out: { step: number | null; problem: string }[] = [];
  if (steps.length === 0) out.push({ step: null, problem: "Add at least one step." });
  if (steps.length > MAX_STEPS) out.push({ step: null, problem: `A journey can have up to ${MAX_STEPS} steps.` });
  if (steps.length > 0 && steps[0].kind !== "open") out.push({ step: 1, problem: "The first step has to open a page." });
  steps.forEach((s, i) => {
    const p = stepProblem(s, secretNames);
    if (p) out.push({ step: i + 1, problem: p });
  });
  return out;
}

/** The share of finished runs that passed. Runs that couldn't happen say nothing either way. */
export function successRate(runs: readonly Pick<JourneyRunSummary, "status">[]): { passed: number; counted: number; percent: number | null } {
  const counted = runs.filter((r) => r.status === "PASSED" || r.status === "FAILED");
  const passed = counted.filter((r) => r.status === "PASSED").length;
  return { passed, counted: counted.length, percent: counted.length ? Math.round((passed / counted.length) * 100) : null };
}

export const STATUS_WORDS: Record<RunStatus, string> = {
  RUNNING: "Running",
  PASSED: "Works",
  FAILED: "Broken",
  COULD_NOT_RUN: "Couldn't check",
};

let counter = 0;
/** A short id for a step, unique within the editor. */
export function stepId(): string {
  counter += 1;
  return `s${Date.now().toString(36)}${counter.toString(36)}`;
}
export function step(kind: StepKind, rest: Omit<JourneyStep, "id" | "kind"> = {}): JourneyStep {
  return { id: stepId(), kind, ...rest };
}
