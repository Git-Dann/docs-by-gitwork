/**
 * What a provider has to do to feed a client's board (CLAUDE.md §445). An adapter only reads its
 * tool and hands back plain items; matching, merging, writing and pacing are the engine's
 * (src/server/integrations/engine.ts), so every tool behaves the same.
 */

import type { ExternalItem } from "@/lib/integrations/item";
import type { IntegrationProviderId } from "@/lib/integrations/providers";

/** Something the client can choose to sync: a project, team, repository, board or list. */
export interface ProviderScope {
  id: string;
  name: string;
  url: string | null;
  /** What it sits under in the tool (a site, workspace or organisation), for the picker's groups. */
  groupId: string;
  groupName: string;
}

/** What an adapter is given to sign in with. */
export interface ProviderSource {
  connectionId: string;
  workspaceId: string;
  /** The pasted keys, decrypted. Empty for OAuth providers, which hold their own tokens. */
  secrets: Record<string, string>;
  /** OAuth: the sites the approval granted. */
  sites: { id: string; url: string; name: string }[];
}

export interface FetchContext extends ProviderSource {
  siteId: string | null;
  scopeKey: string;
  config: unknown;
  /** Only what changed since this moment; null for everything. */
  since: Date | null;
  startedAt: Date;
  /** Something the person should know about this run ("only the first part was read"). */
  note: (message: string) => void;
}

export interface ProviderAdapter {
  provider: IntegrationProviderId;
  /** Items arrive oldest change first, so a run cut short can carry on from where it got to. */
  oldestFirst: boolean;
  /** Who the sign-in belongs to there (a display name). Throws ProviderError when it is refused. */
  account(source: ProviderSource, siteId?: string): Promise<string | null>;
  listScopes(source: ProviderSource): Promise<ProviderScope[]>;
  items(ctx: FetchContext): AsyncGenerator<ExternalItem>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** The sign-in itself is no good: someone has to connect again. */
    public readonly needsReconnect = false,
    /** What our own API answers. Never the tool's 401: that would read as OUR sign-in ending. */
    public readonly status = 502,
  ) {
    super(message);
  }
}
