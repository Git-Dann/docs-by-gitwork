/** What "Check again" found. Kept beside the scan, never written into its checks or score. */
export type RecheckOutcome =
  | "PASSES"        // the problem has gone
  | "STILL_THERE"   // it still fails
  | "COULD_NOT_TELL"; // this time Pulse could not see enough to say

export interface RecheckResult {
  outcome: RecheckOutcome;
  detail: string | null;
  checkedAt: string;
}

export interface PulseRecheck {
  status: "IDLE" | "RUNNING" | "FAILED";
  runId: string;
  startedAt: string;
  /** Which half of the product is being looked at now. */
  part: "site" | "code" | "both";
  error: string | null;
  /** By check key, newest answer for each. */
  results: Record<string, RecheckResult>;
}
