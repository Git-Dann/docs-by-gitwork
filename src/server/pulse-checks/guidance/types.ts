import type { Ecosystem } from "../ecosystem";

/**
 * What to say about a check when it does NOT pass: the problem in plain words, why it
 * matters, and how to fix it.
 *
 * A check's label states the good state ("HTTPS is enforced"), which reads backwards on a
 * list of problems, and its detail says what was found, not what to do. Guidance is the
 * missing half. It is written by hand, never by AI at run time, so every scan has it,
 * with or without an AI key, and it costs nothing.
 *
 * `guidance.test.ts` fails when a registered check has no entry.
 */

export type FixEffort =
  | "S"  // minutes: a header, a tag, a setting
  | "M"  // hours: a component, an endpoint, a migration
  | "L"; // days: a subsystem, or work across the product

export interface CheckGuidance {
  /** The problem as a headline, true whenever the check fails or warns. Under 80 characters, no full stop. */
  problem: string;
  /** What it means for the people using or running the product. One or two plain sentences. */
  why: string;
  /**
   * What to change, concretely enough to act on. One to four sentences; code in backticks.
   * Shown when Pulse can't tell the language, or it is a mix, so it must not lead with one language's tool.
   */
  fix: string;
  effort: FixEffort;
  /** The fix again, in the tools of one language, for the languages where `fix` can't be specific. */
  fixFor?: Partial<Record<Ecosystem, string>>;
}

/** One language's fixes, by check key. Merged into `fixFor` in index.ts. */
export type EcosystemFixes = Record<string, string>;

export type GuidanceTable = Record<string, CheckGuidance>;
