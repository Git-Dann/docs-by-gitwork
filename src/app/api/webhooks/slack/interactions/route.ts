/**
 * Slack interactivity webhook.
 *
 * Slack POSTs here when a user clicks a Block Kit button, submits a modal, or
 * triggers a shortcut. The endpoint must:
 *   1. read the raw body (signature is computed over byte-exact content)
 *   2. verify X-Slack-Signature against the workspace's signing secret
 *   3. respond 200 within 3s — AND, for any modal-opening action, the
 *      `views.open` call must complete before that 3s window closes, because
 *      `trigger_id`s expire 3 seconds after issue. Using `after()` to defer
 *      the work pushed the openView past the trigger_id expiry in some cases
 *      (Notes worked when fast, Comment didn't), so the handler now runs
 *      SYNCHRONOUSLY before the 200 response.
 *
 * Mirrors src/app/api/webhooks/github/[monitorId]/route.ts otherwise.
 *
 * The workspace is found by `payload.team.id` against `Workspace.slackTeamId`
 * (src/server/slack/workspace-routing.ts, §270).
 */

import { slackWorkspaceForTeam } from "@/server/slack/workspace-routing";
import { NextRequest, after } from "next/server";
import { apiError, apiOk } from "@/lib/api-response";
import { verifySlackSignature } from "@/server/slack/signature";
import { slackSigningSecretFor } from "@/server/slack/signing";
import { handleInteraction, parseInteractionBody } from "@/server/slack/interactions";
import { isDispatchSlackAction } from "@/lib/dispatch/slack-format";
import { workspaceRefusal } from "@/server/workspaces/gate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function resolveSigning(teamId: string | undefined): Promise<{ workspaceId: string | null; secret: string | null }> {
  // By Slack team id; the only fallback is Gitwork's own workspace while its team id is
  // unrecorded (src/server/slack/workspace-routing.ts). Its own signing secret, or the
  // shared Foundry app's for a workspace that installed it (src/server/slack/signing.ts, §273).
  const ws = await slackWorkspaceForTeam(teamId, { id: true, slackSigningSecretEncrypted: true });
  return { workspaceId: ws?.id ?? null, secret: (await slackSigningSecretFor(ws)).secret };
}

export async function POST(request: NextRequest) {
  // 1. Capture raw bytes BEFORE any JSON parse — signature is computed over them.
  const rawBody = await request.text();
  const signature = request.headers.get("x-slack-signature");
  const timestamp = request.headers.get("x-slack-request-timestamp");

  // 2. Peek at the payload (without trusting it) to learn which team it claims
  //    to be from. The signature verification step below proves it's authentic.
  const peeked = parseInteractionBody(rawBody);
  const teamId = peeked?.team?.id;

  const { workspaceId, secret: signingSecret } = await resolveSigning(teamId);
  if (!signingSecret || !workspaceId) {
    return apiError("Slack integration is not configured.", 503);
  }

  const verdict = verifySlackSignature({
    rawBody,
    signature,
    timestamp,
    signingSecret,
  });
  if (!verdict.ok) {
    return apiError(`Invalid Slack signature (${verdict.reason}).`, 401);
  }

  if (!peeked) {
    return apiError("Malformed Slack payload.", 400);
  }

  // The workspace gate (§368): every interaction here writes (a note, a comment, a confirmed
  // Dispatch action), so a suspended or read-only business's clicks are acknowledged and dropped.
  const refusal = await workspaceRefusal(workspaceId, "write");
  if (refusal) {
    console.warn("[slack] interaction refused by the workspace gate", { workspaceId });
    return apiOk({ status: "refused" });
  }

  // Dispatch Confirm/Cancel opens no modal, and creating tasks can outlast Slack's 3-second
  // window, so it runs after the 200 instead.
  if (peeked.type === "block_actions" && peeked.actions?.some((a) => isDispatchSlackAction(a.action_id))) {
    after(() => handleInteraction(peeked).catch((err) => console.warn("[slack] dispatch decision failed", err)));
    return apiOk({ status: "received" });
  }

  // 3. Run the handler SYNCHRONOUSLY so views.open finishes before the
  //    trigger_id expires (Slack: 3-second window). Errors are swallowed
  //    inside handleInteraction itself; the route always 200s so Slack
  //    doesn't surface a "something went wrong" toast to the operator.
  try {
    await handleInteraction(peeked);
  } catch (err) {
    console.warn("[slack] interaction dispatch failed", err);
  }
  return apiOk({ status: "received" });
}
