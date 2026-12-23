/**
 * The AI collector (CLAUDE.md §443): goes to the links it was given, reads them with any pasted
 * text, and comes back with the work they describe. Links go through Dispatch's reader (SSRF
 * guard, public pages only, PDFs and Office files included). The model never chooses where to go.
 * Reading the same sources again costs nothing: the answer is cached against their content.
 */

import { parseJsonObject, completeText, resolveAiConfig } from "@/server/ai-provider";
import { prisma } from "@/lib/prisma";
import { cachedOrCompute, hashInputs } from "@/server/ai-cache";
import { COLLECT_SYSTEM, collectChunks, readCollected, splitLinks, type CollectSource } from "@/lib/integrations/collect";
import type { ExternalItem } from "@/lib/integrations/item";
import { fetchSource, SourceFetchError } from "@/server/dispatch/library-web";
import { readLibraryFile } from "@/server/dispatch/library-read";
import { ProviderError, type ProviderAdapter } from "@/server/integrations/adapters/types";

async function readSources(workspaceId: string, secrets: Record<string, string>): Promise<CollectSource[]> {
  const sources: CollectSource[] = [];
  const failed: string[] = [];
  for (const link of splitLinks(secrets.links)) {
    try {
      const got = await fetchSource(link);
      const read = await readLibraryFile(workspaceId, got.kind, got.mime, got.bytes);
      if (!read.text.trim()) throw new SourceFetchError(read.detail ?? "There was nothing to read there.");
      sources.push({ name: got.title ?? new URL(got.url).hostname, url: got.url, text: read.text });
    } catch (err) {
      failed.push(`${link}: ${err instanceof Error ? err.message : "couldn't be read"}`);
    }
  }
  if (secrets.text?.trim()) sources.push({ name: "Pasted text", url: null, text: secrets.text });
  // A source that can't be read fails the run rather than quietly giving half an answer.
  if (failed.length) throw new ProviderError(`Couldn't read ${failed.join(" · ")}`.slice(0, 1500), false, 422);
  if (!sources.length) throw new ProviderError("There's nothing to read. Add a link or paste some text.", false, 400);
  return sources;
}

async function collect(workspaceId: string, connectionId: string, secrets: Record<string, string>, note: (m: string) => void): Promise<ExternalItem[]> {
  const sources = await readSources(workspaceId, secrets);
  const { chunks, truncated } = collectChunks(sources, secrets.brief ?? null);
  if (truncated) note("Those sources are long, so only the first part was read.");
  const config = resolveAiConfig(await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }));
  if (!config.apiKey) throw new ProviderError("There's no AI key set up. Add one in Settings → Integrations.", false, 409);
  const byId = new Map<string, ExternalItem>();
  let dropped = 0;
  for (const [i, chunk] of chunks.entries()) {
    const got = await cachedOrCompute<unknown>({
      workspaceId,
      cacheKey: `integrations:collect:${connectionId}:${i}`,
      inputsHash: hashInputs({ v: 1, system: COLLECT_SYSTEM, prompt: chunk.prompt }),
      compute: async () => {
        const reply = parseJsonObject<unknown>(
          await completeText({
            config,
            system: COLLECT_SYSTEM,
            user: chunk.prompt,
            maxTokens: 8000,
            tier: "light",
            usageContext: { module: "OTHER", workspaceId, operation: "integrations.collect" },
          }),
        );
        // Thrown inside compute, so a garbled reply is never cached as an answer.
        if (!readCollected(reply, chunk)) throw new ProviderError("The AI's answer couldn't be read. Try again.");
        return { response: reply };
      },
    });
    const found = got && readCollected(got.response, chunk);
    dropped += found?.dropped ?? 0;
    for (const item of found?.items ?? []) if (!byId.has(item.id)) byId.set(item.id, item);
  }
  if (dropped) note(`${dropped} ${dropped === 1 ? "item was" : "items were"} left out: the words quoted for ${dropped === 1 ? "it aren't" : "them aren't"} in the source.`);
  return [...byId.values()];
}

export const aiAdapter: ProviderAdapter = {
  provider: "AI",
  oldestFirst: false,
  async account() {
    return null;
  },
  async listScopes() {
    return [];
  },
  async *items({ workspaceId, connectionId, secrets, note }) {
    yield* await collect(workspaceId, connectionId, secrets, note);
  },
};
