/**
 * Which signing secret proves a Slack request came from this workspace's Slack app (CLAUDE.md §273).
 *
 * - A workspace that pasted its own app's signing secret (Gitwork) is checked against that secret,
 *   exactly as before.
 * - A workspace connected through the shared Foundry app ("Add to Slack") has no secret of its
 *   own; its requests are signed by the shared app, whose secret is env SLACK_SIGNING_SECRET.
 * - Anything else has no secret: the endpoints answer "not configured", as before.
 *
 * Which workspace a request is for is decided by its team id first (workspace-routing.ts), so the
 * shared secret only ever vouches for a team that installed the shared app.
 */

import { decryptNullable } from "@/lib/encryption";
import { liveConnection } from "@/server/connections/workspace-connections";

export type SigningSecretResult =
  | { secret: string; source: "own" | "shared"; reason?: undefined }
  | { secret: null; reason: "no-secret" | "decrypt" };

export async function slackSigningSecretFor(
  ws: { id: string; slackSigningSecretEncrypted: string | null } | null | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<SigningSecretResult> {
  if (!ws) return { secret: null, reason: "no-secret" };
  if (ws.slackSigningSecretEncrypted) {
    let own: string | null = null;
    try {
      own = decryptNullable(ws.slackSigningSecretEncrypted);
    } catch {
      own = null;
    }
    return own ? { secret: own, source: "own" } : { secret: null, reason: "decrypt" };
  }
  const shared = env.SLACK_SIGNING_SECRET?.trim();
  if (shared && (await liveConnection(ws.id, "SLACK"))) return { secret: shared, source: "shared" };
  return { secret: null, reason: "no-secret" };
}
