/**
 * Slack slash-command webhook — `/desk <who> <what>` adds a reminder to a
 * teammate's On Your Desk list.
 *
 * Slack POSTs slash commands as `application/x-www-form-urlencoded`. We must:
 *   1. read the raw body (signature is computed over byte-exact content),
 *   2. verify X-Slack-Signature against the workspace's signing secret,
 *   3. respond 200 within 3s with an ephemeral JSON body.
 *
 * Mirrors src/app/api/webhooks/slack/interactions/route.ts. Public path
 * (`/api/webhooks/slack` in middleware); the HMAC signature is the auth.
 */

import { slackWorkspaceForTeam } from "@/server/slack/workspace-routing";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { verifySlackSignature } from "@/server/slack/signature";
import { slackSigningSecretFor } from "@/server/slack/signing";
import { getSlackBotToken } from "@/server/slack/client";
import { handleDeskCommand } from "@/server/slack/commands";
import { workspaceRefusal } from "@/server/workspaces/gate";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

function ephemeral(text: string) {
  // Slack shows this only to the caller. Top-level shape (not our apiOk envelope).
  return NextResponse.json({ response_type: "ephemeral", text });
}

export async function POST(request: NextRequest) {
  // 1. Raw bytes BEFORE parsing — the signature is computed over them.
  const rawBody = await request.text();
  const signature = request.headers.get("x-slack-signature");
  const timestamp = request.headers.get("x-slack-request-timestamp");

  const params = new URLSearchParams(rawBody);
  const teamId = params.get("team_id") ?? undefined;

  // 2. Resolve the workspace by Slack team id. The only fallback is Gitwork's own workspace
  //    while its team id is unrecorded; never "any workspace with a signing secret", which with
  //    two businesses could be either (src/server/slack/workspace-routing.ts, §270).
  /** ⚠️ `satisfies`, not `as const`. Extracting a Prisma args object into a named
   *  const DISABLES the excess-property check that would otherwise catch a field
   *  that does not exist — `as const` does NOT restore it (a bogus key compiles
   *  clean). This is the mechanism that 500'd every client's wiki in Sept 2026.
   *  See CLAUDE.md §50. */
  const wsSelect = {
    id: true,
    slackSigningSecretEncrypted: true,
    slackBotToken: true,
    slackBotTokenEncrypted: true,
  } as const satisfies Prisma.WorkspaceSelect;
  const ws = await slackWorkspaceForTeam(teamId, wsSelect);

  // Distinct, actionable messages so a single test pinpoints the gate.
  if (!ws) {
    return ephemeral("No workspace found. (reason: no-workspace)");
  }
  // Its own signing secret (Gitwork), or the shared Foundry app's for a workspace that
  // installed it (src/server/slack/signing.ts, §273).
  const signing = await slackSigningSecretFor(ws);
  if (!signing.secret && signing.reason === "no-secret") {
    return ephemeral("No Slack signing secret is saved in Foundry. (reason: no-secret)");
  }
  if (!signing.secret) {
    return ephemeral(
      "Couldn't read the saved Slack signing secret — re-paste it in Settings → Integrations and Save. (reason: decrypt)",
    );
  }
  const signingSecret = signing.secret;

  const verdict = verifySlackSignature({ rawBody, signature, timestamp, signingSecret });
  if (!verdict.ok) {
    // Surface to the caller (ephemeral) instead of a bare 401 so it's debuggable.
    // No action is taken on a bad signature, so this stays safe.
    return ephemeral(
      `Slack signature check failed (reason: ${verdict.reason}). If you just re-saved the secret, confirm it matches Slack → Basic Information → Signing Secret.`,
    );
  }

  // The workspace gate (§368): /desk writes, so a suspended or read-only business is told why.
  const refusal = await workspaceRefusal(ws.id, "write");
  if (refusal) return ephemeral(refusal);

  try {
    const reply = await handleDeskCommand({
      workspaceId: ws.id,
      text: params.get("text"),
      callerName: params.get("user_name") || "someone",
      callerSlackId: params.get("user_id"),
      botToken: getSlackBotToken(ws),
    });
    return ephemeral(reply);
  } catch (err) {
    console.warn("[slack] /desk command failed", err);
    return ephemeral("Something went wrong adding that — try again.");
  }
}
