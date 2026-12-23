/** An integration route's error, in words (CLAUDE.md §443). */

import { apiError, fromError } from "@/lib/api-response";
import { JiraApiError } from "@/server/integrations/jira/api";
import { JiraAuthError } from "@/server/integrations/jira/oauth";

/** Jira's own errors carry Jira's status, which isn't ours to repeat (its 401 isn't our sign-in). */
export function integrationFailure(err: unknown) {
  if (err instanceof JiraAuthError || err instanceof JiraApiError) return apiError(err.message, 502);
  return fromError(err);
}
