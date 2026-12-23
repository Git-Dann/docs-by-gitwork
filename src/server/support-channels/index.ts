import { prisma } from "@/lib/prisma";
import { recordMessageActivity } from "@/server/support";
import { encryptScraperConfig } from "@/server/support-scraper-config";
import type { SupportSource as PrismaSupportSource } from "@prisma/client";
import type { ChannelAdapter, SyncContext, SyncResult, FilterReasons } from "./types";
import { discordAdapter } from "./discord";
import { redditAdapter } from "./reddit";
import { gmailAdapter } from "./gmail";
import { imapAdapter } from "./imap";
import { appReviewsAdapter } from "./app-reviews";
import { webhookAdapter } from "./webhook";
import { analyticsAdapter } from "./analytics";
import { dropsBeforeFloor } from "./ingest-window";

// Register a channel = add it here. New connectors implement `fetchItems` (or
// `run` for self-contained flows) and ride the shared ingest core below.
const ADAPTERS: ChannelAdapter[] = [discordAdapter, redditAdapter, gmailAdapter, imapAdapter, appReviewsAdapter, webhookAdapter, analyticsAdapter];

/**
 * Adapters whose next window starts from `lastSyncedAt` (Reddit and the app stores, with a short
 * overlap). A run that reported errors must not move it forward, or whatever the failed part
 * would have brought in falls behind the window for good (§430). Discord keeps per-channel
 * cursors in its config and treats a null `lastSyncedAt` as "start over", and IMAP re-reads two
 * days every run and reports per-message parse failures that a retry never fixes, so holding
 * them back would only stall them.
 */
const TIME_WINDOW_SOURCES = new Set(["REDDIT", "APP_REVIEWS"]);

export function getChannelAdapter(source: string): ChannelAdapter | null {
  return ADAPTERS.find((a) => a.key === source) ?? null;
}

function sumReasons(r: FilterReasons): number {
  return (r.bots ?? 0) + (r.empty ?? 0) + (r.duplicate ?? 0) + (r.excluded ?? 0);
}

/**
 * The single ingest path for every channel. Resolves the adapter, then either:
 *  - delegates to `adapter.run()` (self-contained adapters, e.g. Gmail), or
 *  - calls `adapter.fetchItems()` and performs the shared upsert + dedup + diagnostics +
 *    cursor/config persistence (Discord, Reddit, and all new connectors).
 *
 * Keyword config is tags-only — never a gate. Nothing is dropped by the model here.
 */
export async function runChannelSync(ctx: SyncContext): Promise<SyncResult> {
  const adapter = getChannelAdapter(ctx.connection.source);
  if (!adapter) {
    return { ingested: 0, filtered: 0, errors: [`Source ${ctx.connection.source} not yet implemented`] };
  }

  if (adapter.run) return adapter.run(ctx);
  if (!adapter.fetchItems) {
    return { ingested: 0, filtered: 0, errors: [`Adapter ${ctx.connection.source} implements neither run nor fetchItems`] };
  }

  let fetchResult;
  try {
    fetchResult = await adapter.fetchItems(ctx);
  } catch (err) {
    return { ingested: 0, filtered: 0, errors: [`${ctx.connection.source} sync failed: ${err instanceof Error ? err.message : String(err)}`] };
  }

  const { items, diagnostics, configPatch } = fetchResult;
  const reasons: FilterReasons = { ...diagnostics.filterReasons };
  let ingested = 0;
  const newConversationIds: string[] = [];
  const source = ctx.connection.source as PrismaSupportSource;

  for (const item of items) {
    let conv = await prisma.supportConversation.findFirst({
      where: {
        clientId: ctx.client.id,
        source,
        externalId: item.externalId,
        OR: [{ connectionId: ctx.connection.id }, { connectionId: null }],
      },
    });

    /*
     * The backstop behind the per-adapter clamps: an adapter that forgets the floor — or a future
     * one that never knew about it — still cannot reintroduce old mail. Counted under `excluded`
     * so the connector card's "N filtered" stays explainable rather than silently dropping rows.
     *
     * ⚠️ NEW conversations only, and only when EVERY message predates the floor. A thread opened
     * in January that got a customer message this morning is a live customer waiting on a reply;
     * dropping it would be the exact failure this work exists to remove.
     */
    if (!conv && dropsBeforeFloor(item, ctx.connection.ingestFrom, true)) {
      reasons.excluded = (reasons.excluded ?? 0) + 1;
      continue;
    }

    if (!conv) {
      conv = await prisma.supportConversation.create({
        data: {
          clientId: ctx.client.id,
          connectionId: ctx.connection.id,
          source,
          externalId: item.externalId,
          customerLabel: item.customerLabel,
          subject: item.subject,
          preview: (item.preview ?? "").slice(0, 150),
          receivedAt: item.receivedAt,
          // Raised by recordMessageActivity below IFF an inbound message lands. A thread that
          // is outbound-only (one we started, or one reconstructed from the Sent folder) has
          // nothing for anyone to read, so it must not arrive pre-flagged.
          unread: false,
          tags: item.tags,
          externalUrl: item.externalUrl ?? null,
          externalGuildId: item.externalGuildId ?? null,
        },
      });
      newConversationIds.push(conv.id);
    } else if (conv.connectionId === null || item.refreshTags || (item.externalUrl && !conv.externalUrl)) {
      // Keep keyword tags in sync with the connector config, and backfill the deep-link
      // URL onto older rows that predate it (never overwrite an existing URL).
      await prisma.supportConversation.update({
        where: { id: conv.id },
        data: {
          ...(conv.connectionId === null ? { connectionId: ctx.connection.id } : {}),
          ...(item.refreshTags ? { tags: item.tags } : {}),
          ...(item.externalUrl && !conv.externalUrl
            ? { externalUrl: item.externalUrl, externalGuildId: item.externalGuildId ?? conv.externalGuildId }
            : {}),
        },
      });
    }

    const createdMessages: Array<{ direction: string; createdAt: Date }> = [];
    for (const msg of item.messages) {
      const already = await prisma.supportMessage.findFirst({
        where: { conversationId: conv.id, externalId: msg.externalId },
        select: { id: true },
      });
      if (already) { reasons.duplicate = (reasons.duplicate ?? 0) + 1; continue; }

      await prisma.supportMessage.create({
        data: {
          conversationId: conv.id,
          direction: msg.direction,
          authorLabel: msg.authorLabel,
          body: msg.body,
          externalId: msg.externalId,
          createdAt: msg.createdAt,
        },
      });
      ingested++;
      createdMessages.push({ direction: msg.direction, createdAt: msg.createdAt });
    }

    // A conversation the connector created but for which it captured no message rows (empty
    // body, a source that carries everything in the item itself) is still an INBOUND arrival —
    // stamping it from the item's own timestamp keeps it in the awaiting queue instead of
    // labelling a thread with visible preview text "no customer message". Same reasoning as the
    // backfill; see backfillConversationActivity.
    if (createdMessages.length === 0 && conv.lastMessageAt === null) {
      await prisma.supportConversation.update({
        where: { id: conv.id },
        data: { lastInboundAt: item.receivedAt, lastMessageAt: item.receivedAt },
      });
    }

    if (createdMessages.length > 0) {
      // Maintains lastInboundAt/lastOutboundAt/lastMessageAt and — crucially — sets `unread`
      // ONLY for an inbound message. This used to set `unread: true` for ANY new message, so
      // an outbound reply syncing back (the Gmail thread-walk returns the whole thread, and
      // IMAP now reads the Sent folder) re-flagged the conversation as unread. The badge grew
      // because of our OWN replies, which is a large part of why nobody trusted it.
      await recordMessageActivity(conv.id, createdMessages);
      await prisma.supportConversation.update({
        where: { id: conv.id },
        data: { preview: (item.preview ?? "").slice(0, 150) },
      });
    }
  }

  // Persist cursor/config updates (e.g. Discord per-channel cursors) + the run timestamp —
  // but NOT on a hard fetch failure (nothing fetched, nothing stored, errors present), so a
  // transient failure on a first sync still backfills full history on the next attempt.
  const hardFailure = items.length === 0 && diagnostics.fetched === 0 && diagnostics.errors.length > 0;
  const holdWindow = TIME_WINDOW_SOURCES.has(adapter.key) && diagnostics.errors.length > 0;
  if (!hardFailure) {
    await prisma.accountConnection.update({
      where: { id: ctx.connection.id },
      data: {
        ...(holdWindow ? {} : { lastSyncedAt: new Date() }),
        // RE-ENCRYPT on the way back. `ctx.connection.scraperConfig` is the DECRYPTED config (see
        // toSyncContext), so spreading it into the row as-is persisted every secret in plaintext —
        // silently undoing encryption at rest for any adapter that emits a configPatch. Discord
        // does, on every single sync, so its botToken has been written in the clear each run.
        // encryptScraperConfig is idempotent (it skips values already prefixed `enc:`).
        ...(configPatch
          ? {
              scraperConfig: encryptScraperConfig({
                ...((ctx.connection.scraperConfig as Record<string, unknown>) ?? {}),
                ...configPatch,
              }) as object,
            }
          : {}),
      },
    });
  }

  return {
    fetched: diagnostics.fetched,
    ingested,
    filtered: sumReasons(reasons),
    filterReasons: reasons,
    hints: diagnostics.hints,
    errors: diagnostics.errors,
    newConversationIds,
  };
}
