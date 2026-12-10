/**
 * Slack Events API webhook — where Dispatch is spoken to.
 *
 * Slack POSTs here on `app_mention` and on DMs to the bot. Two hard requirements:
 *   1. Ack within 3 seconds, or Slack re-delivers (up to 3×) and eventually disables the
 *      subscription. Composing an answer takes longer than that, so the handler runs in
 *      `after()` — the response is already on the wire before any work starts. Unlike the
 *      interactions route (which must finish `views.open` inside the 3s `trigger_id` window),
 *      nothing here expires, so deferring is not just safe but correct.
 *   2. Verify the signature over the RAW bytes. `/api/webhooks/slack` is a public path in
 *      middleware — the HMAC is the only auth this endpoint has.
 *
 * The `url_verification` handshake is answered BEFORE signature verification is required to
 * have a configured workspace, because Slack sends it while the app is being set up; it is
 * still signature-checked, and it echoes only the challenge Slack itself sent.
 */

import { slackWorkspaceForTeam } from "@/server/slack/workspace-routing";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { after } from "next/server";
import { apiError, apiOk } from "@/lib/api-response";
import { getSlackBotToken } from "@/server/slack/client";
import { handleSlackEvent, parseEventBody } from "@/server/slack/events";
import { verifySlackSignature } from "@/server/slack/signature";
import { slackSigningSecretFor } from "@/server/slack/signing";
import { handleSlackAppRemoved } from "@/server/slack/oauth";

/** The handshake, signed by the shared Foundry app (env SLACK_SIGNING_SECRET). */
function sharedHandshakeOk(rawBody: string, signature: string | null, timestamp: string | null): boolean {
  const shared = process.env.SLACK_SIGNING_SECRET?.trim();
  return Boolean(shared) && verifySlackSignature({ rawBody, signature, timestamp, signingSecret: shared! }).ok;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
 *  const DISABLES the excess-property check that would otherwise catch a field
 *  that does not exist — `as const` does NOT restore it (a bogus key compiles
 *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
 *  See CLAUDE.md §50. */
const WS_SELECT = {
  id: true,
  slackSigningSecretEncrypted: true,
  slackBotToken: true,
  slackBotTokenEncrypted: true,
  slackBotUserId: true,
} as const satisfies Prisma.WorkspaceSelect;

/**
 * Resolve the workspace this event belongs to: by Slack team id, never "any workspace with a
 * signing secret" (src/server/slack/workspace-routing.ts, §270).
 */
async function resolveWorkspace(teamId: string | undefined) {
  return slackWorkspaceForTeam(teamId, WS_SELECT);
}

export async function POST(request: NextRequest) {
  // 1. Raw bytes BEFORE any parse — the signature is computed over them.
  const rawBody = await request.text();
  const signature = request.headers.get("x-slack-signature");
  const timestamp = request.headers.get("x-slack-request-timestamp");

  const envelope = parseEventBody(rawBody);
  if (!envelope) return apiError("Malformed Slack event payload.", 400);

  const ws = await resolveWorkspace(envelope.team_id);

  // The setup handshake carries no team id, so it routes to Gitwork's workspace. The shared
  // Foundry app (§273) points at this same URL and signs with its own secret, so the handshake
  // alone may also be proven with env SLACK_SIGNING_SECRET. It only echoes Slack's challenge.
  if (envelope.type === "url_verification" && sharedHandshakeOk(rawBody, signature, timestamp)) {
    return NextResponse.json({ challenge: envelope.challenge ?? "" });
  }

  // The workspace's own signing secret (Gitwork), or the shared app's for a workspace that
  // installed it (src/server/slack/signing.ts).
  const signing = await slackSigningSecretFor(ws);
  if (!ws || (!signing.secret && signing.reason === "no-secret")) {
    return apiError("Slack integration is not configured.", 503);
  }
  if (!signing.secret) return apiError("Slack signing secret is unreadable.", 503);
  const signingSecret = signing.secret;

  const verdict = verifySlackSignature({ rawBody, signature, timestamp, signingSecret });
  if (!verdict.ok) return apiError(`Invalid Slack signature (${verdict.reason}).`, 401);

  // 2. Setup handshake — Slack expects the bare challenge string echoed at the top level,
  //    not wrapped in our apiOk envelope.
  if (envelope.type === "url_verification") {
    return NextResponse.json({ challenge: envelope.challenge ?? "" });
  }

  if (envelope.type !== "event_callback") {
    return apiOk({ status: "ignored" });
  }

  // The shared app was removed from this Slack, or its token revoked: forget the token (§273).
  const eventType = (envelope.event as { type?: string } | undefined)?.type;
  if (eventType === "app_uninstalled" || eventType === "tokens_revoked") {
    const revokedBotIds = (envelope.event as { tokens?: { bot?: string[] } } | undefined)?.tokens?.bot;
    await handleSlackAppRemoved({ workspaceId: ws.id, teamId: envelope.team_id, eventType, revokedBotIds }).catch((err) =>
      console.warn("[slack] app removal handling failed", err),
    );
    return apiOk({ status: "received" });
  }

  // 3. Ack now, work after. Everything downstream is best-effort and self-logging; a throw in
  //    here must never turn into a Slack retry storm.
  const botToken = getSlackBotToken(ws);
  after(async () => {
    try {
      await handleSlackEvent({
        envelope,
        workspaceId: ws.id,
        botToken,
        botUserId: ws.slackBotUserId ?? null,
      });
    } catch (err) {
      console.warn("[slack] event handling failed", err);
    }
  });

  return apiOk({ status: "received" });
}
