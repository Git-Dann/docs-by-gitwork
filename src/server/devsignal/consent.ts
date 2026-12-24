/** What a candidate agreed to, as stamped on their assessment. */
export interface ConsentRecord {
  noticeVersion: string;
  processing: boolean;
  humanReview: boolean;
  transcriptRetention?: boolean;
  agreedAt: string;
}

/**
 * Has the candidate accepted both required consents? The notice promises nothing is processed
 * before this, so the reviewer's "Run automated stages" asks it as well as the candidate's own steps.
 */
export function hasConsent(consent: unknown): boolean {
  const c = consent as Partial<ConsentRecord> | null;
  return Boolean(c?.processing && c?.humanReview);
}
