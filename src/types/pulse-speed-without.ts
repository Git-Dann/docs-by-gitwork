// "What if this company's script were gone?" Asked from the Speed card, never part of a scan.
// Stored on `agentData.speedWithout`, beside the reading it was asked about.

export interface WithoutChange {
  what: "main-content" | "first-paint" | "busy";
  /** Medians, in ms. */
  withMs: number;
  withoutMs: number;
}

export interface WithoutCompany {
  name: string;
  purpose: string | null;
  /** Null: there were too few good loads to compare. Empty: no measurable difference. */
  changes: WithoutChange[] | null;
  /** What a visitor gets when the company's files never arrive. */
  outage: "SHOWS" | "BLANK" | null;
  /** How long the page was watched while blank. */
  outageWatchedMs: number | null;
}

export interface SpeedWithout {
  status: "IDLE" | "RUNNING" | "FAILED";
  runId: string;
  startedAt: string;
  measuredAt: string | null;
  error: string | null;
  /** Loads of each kind that counted, for "how it was measured". */
  loads: number;
  results: WithoutCompany[];
}
