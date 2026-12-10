/**
 * The YEAR_REVIEW job (§292): read the person's year, write it up with one Claude call, and save
 * it as a Google Doc in their own Drive, then tell them in the bell.
 *
 * Runs as the person, with their access checked again now (it may have changed since they clicked
 * Confirm). Saving needs their Google connection with Drive file access, so that is checked first:
 * there's no point reading a year and paying for a write-up that can't be saved.
 *
 * Cost: one Sonnet call on about 12k tokens of summarised evidence, logged as module DISPATCH,
 * operation "year_review" (Analytics → AI usage).
 */

import Anthropic from "@anthropic-ai/sdk";
import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import { DISPATCH_MODELS } from "@/server/ai-provider";
import { aiKeyFor } from "@/server/ai-keys";
import { recordAiUsage, usageFromAnthropic } from "@/server/ai-usage";
import { describeAiError } from "@/lib/ai-error-words";
import { isAtLeast, ROLES } from "@/types/auth";
import {
  REVIEW_MAX_TOKENS,
  REVIEW_SYSTEM_PROMPT,
  buildPack,
  isReviewableYear,
  normaliseReviewMarkdown,
  reviewDocHtml,
  reviewRange,
  plannedSources,
  reviewTitle,
  reviewUserMessage,
} from "@/lib/dispatch/year-review";
import type { JobPayloads } from "@/server/jobs/types";

/** The folder the reviews go in, in the person's own Drive. Foundry can only see what it made (drive.file). */
const FOLDER_NAME = "Foundry reviews";
const FOLDER_MIME = "application/vnd.google-apps.folder";

export interface YearReviewResult {
  status: "done" | "skipped";
  reason?: string;
  docId?: string;
}

function tell(workspaceId: string, userId: string, year: number, title: string, body: string, actionUrl: string | null) {
  void import("@/server/notifications").then(({ dispatchNotification }) =>
    dispatchNotification({
      event: "dispatch.year_review",
      workspaceId,
      title,
      body,
      actionUrl,
      target: { kind: "users", userIds: [userId] },
      groupKey: `dispatch.year_review:${year}:${Date.now()}`,
    }),
  );
}

export async function runYearReview(payload: JobPayloads["YEAR_REVIEW"], opts: { lastAttempt: boolean }): Promise<YearReviewResult> {
  const { userId, workspaceId, year } = payload;
  const fail = (reason: string): YearReviewResult => {
    tell(workspaceId, userId, year, `Your ${year} in review couldn't be written`, reason, null);
    return { status: "skipped", reason };
  };
  if (!isReviewableYear(year)) return { status: "skipped", reason: "year out of range" };

  // ── Who, with their access as it is now ──
  const { resolveEffectiveUserById } = await import("@/server/mcp/auth");
  const user = await resolveEffectiveUserById(userId, workspaceId, { onlyThisWorkspace: true });
  const { canUseDispatch } = await import("@/server/dispatch/assistant/scope");
  if (!user || !canUseDispatch(user)) return { status: "skipped", reason: "no longer has Dispatch" };

  // ── Somewhere to save it ──
  const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
  const g = await googleAuthForUser(user.id, { needs: ["driveFile"] });
  if (!g.ok) {
    return fail(
      googleProblemFor(
        g,
        g.reason === "server_misconfigured"
          ? "Google isn't set up on this server, so the review can't be saved to Drive."
          : "Your Google account isn't connected to Foundry, so the review can't be saved to your Drive. Sign out of Foundry and back in with Google, then ask Dispatch again.",
      ),
    );
  }

  // ── The key ──
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { anthropicApiKey: true, platformAiKeysAllowed: true, dispatchConfig: true } });
  const apiKey = aiKeyFor("ANTHROPIC", ws, "workspace");
  if (!apiKey) return fail("Dispatch needs an Anthropic key in Settings → Integrations before it can write a review.");

  // ── Read the year ──
  const isAdmin = isAtLeast(user.role, "ADMIN");
  const { from, to, partial } = reviewRange(year);
  const { ownClients } = await import("@/server/dispatch/assistant/own-clients");
  const { documentTypesFor } = await import("@/server/dispatch/access");
  const { gatherYear } = await import("./gather");
  // A source switched off for Dispatch (Settings → Knowledge base) is named, not read.
  const { disabledSources } = await import("@/lib/dispatch/sources");
  const stored = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
  const plan = plannedSources(isAdmin, disabledSources(stored.disabledSources));
  const sections = [
    ...(await gatherYear({ user, clients: await ownClients(user), documentTypes: documentTypesFor(user), from, to }, plan.read)),
    ...plan.off.map((source) => ({ source, ok: false, text: "Switched off for Dispatch in Settings → Knowledge base, so it wasn't read." })),
  ];
  const name = user.name ?? user.email;
  const title = reviewTitle(name, year);
  const roleLabel = ROLES.find((r) => r.id === user.role)?.label ?? user.role;

  // ── Write it ──
  const model = DISPATCH_MODELS.deep;
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  const started = Date.now();
  let final: Anthropic.Beta.BetaMessage;
  try {
    final = await client.beta.messages
      .stream({
        model,
        max_tokens: REVIEW_MAX_TOKENS,
        system: REVIEW_SYSTEM_PROMPT,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        messages: [{ role: "user", content: reviewUserMessage({ title, year, partial, name, role: roleLabel, pack: buildPack(sections) }) }],
      })
      .finalMessage();
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    recordAiUsage({
      module: "DISPATCH",
      workspaceId,
      userId,
      operation: "year_review",
      provider: "anthropic",
      model,
      usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      latencyMs: Date.now() - started,
      success: false,
      errorKind: raw.slice(0, 120),
    });
    // Retried once by the queue; on the last try the person is told why.
    if (opts.lastAttempt) return fail(describeAiError(raw));
    throw err;
  }
  recordAiUsage({
    module: "DISPATCH",
    workspaceId,
    userId,
    operation: "year_review",
    provider: "anthropic",
    model: final.model || model,
    usage: usageFromAnthropic(final.usage),
    latencyMs: Date.now() - started,
    success: final.stop_reason !== "refusal",
  });
  const markdown = final.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (final.stop_reason === "refusal" || !markdown) return fail("The AI didn't write anything this time. Ask Dispatch again in a little while.");

  // ── Save it ──
  const { markdownToHtml } = await import("@/server/document-to-html");
  const { uploadHtmlAsDoc } = await import("@/server/google-drive-backup");
  const drive = google.drive({ version: "v3", auth: g.client });
  const html = reviewDocHtml(title, markdownToHtml(normaliseReviewMarkdown(markdown), 1), new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }));
  let docId: string;
  try {
    const found = await drive.files.list({
      q: `name = '${FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: "files(id)",
      pageSize: 1,
    });
    const folderId =
      found.data.files?.[0]?.id ??
      (await drive.files.create({ requestBody: { name: FOLDER_NAME, mimeType: FOLDER_MIME }, fields: "id" })).data.id;
    if (!folderId) throw new Error("Drive didn't create the folder");
    docId = await uploadHtmlAsDoc(drive, folderId, title, html);
  } catch (err) {
    if (opts.lastAttempt) {
      return fail("Google wouldn't let Foundry save the Doc to your Drive. Your Google connection may need renewing: sign out of Foundry and back in, then ask Dispatch again.");
    }
    throw err;
  }

  const url = `https://docs.google.com/document/d/${docId}/edit`;
  tell(
    workspaceId,
    userId,
    year,
    `Your ${year} in review is ready`,
    `It's a Google Doc in your Drive, in the "${FOLDER_NAME}" folder. Only you can see it until you share it. Read it through before you do.`,
    url,
  );
  return { status: "done", docId };
}
