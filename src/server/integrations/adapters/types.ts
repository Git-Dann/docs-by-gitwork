/**
 * What a provider has to do to feed a client's board (CLAUDE.md §445). An adapter reads its
 * tool and hands back plain items, and may have a `writer` (§447); matching, merging, writing and pacing are the engine's
 * (src/server/integrations/engine.ts), so every tool behaves the same.
 */

import type { ExternalItem } from "@/lib/integrations/item";
import type { ToolPerson } from "@/lib/integrations/people";
import type { ExternalRelease } from "@/lib/integrations/release";
import type { FieldMap } from "@/lib/integrations/three-way";
import type { TableColumns } from "@/server/integrations/adapters/table";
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

export interface WriteContext extends ProviderSource {
  siteId: string | null;
  scopeKey: string;
  config: unknown;
}

export interface SendResult {
  /** What the tool now says for each field it took, in Foundry's terms. */
  sent: FieldMap;
  /** Fields it wouldn't take, and why, in words for the team. Asking again won't help. */
  refused: Record<string, string>;
  /** Fields the tool has no place for: ours stay on the card, and nobody needs telling (§452). */
  keeps?: string[];
}

/** An item by the tool's id, and by what people call it: some APIs only take the second. */
export interface ItemRef {
  id: string;
  key: string | null;
}

/**
 * The other direction (§447). Anything worth trying again later (a timeout, a rate limit) is
 * thrown; anything that isn't is `refused`.
 */
export interface ProviderWriter {
  /** The item as it is this moment; null when it's gone, or is no longer in the connected scope. */
  read(ctx: WriteContext, item: ItemRef): Promise<ExternalItem | null>;
  send(ctx: WriteContext, item: ItemRef, changes: FieldMap): Promise<SendResult>;
  /** A new item. Only what it takes to exist: the engine sends the rest with `send`. */
  create(ctx: WriteContext, fields: FieldMap): Promise<ItemRef>;
}

/** What a tool sent to our address: enough to tell who it's from and what it's about. */
export interface HookCall {
  headers: Headers;
  body: string;
  /** The signing secret for this connection, if the tool has one. */
  secret: string | null;
}

/**
 * Being told of changes as they happen (§480). A call only ever says WHICH items to look at; what
 * they say is then read from the tool like anything else.
 */
export interface ProviderHooks {
  /**
   * Ask to be told. `secret` is ours for the tool to sign with; one that makes its own hands it
   * back. The id is whatever `unsubscribe` needs, on its own: by then the scope may be another.
   */
  subscribe(ctx: WriteContext, url: string, secret: string): Promise<{ id: string; secret?: string }>;
  unsubscribe(ctx: WriteContext, id: string): Promise<void>;
  /** Whether it's really from them. Leave out where the tool signs nothing we can check. */
  genuine?(call: HookCall): boolean;
  /** A header the tool hands us a secret in, and wants back, before it answers `subscribe`. */
  handshake?: string;
  /** The items it's about; "all" when it could be any of them (a list was renamed, a milestone moved). */
  about(payload: unknown): ItemRef[] | "all" | "afresh";
  /** The tool takes one address for the whole of Foundry, so whose it is comes from what it sent. */
  shared?(payload: unknown): { ids: string[]; from: string };
}

/** A comment somebody made in the tool, that anyone who can see the item can read. */
export interface ExternalComment {
  id: string;
  /** Whichever of the two the tool says it by. */
  item: { id: string } | { key: string };
  author: string | null;
  body: string;
  at: Date;
}

/**
 * Comments (§483). ⚠️ `read` leaves out what the tool itself marks as private to some of its
 * people, and anything it wrote by itself.
 */
export interface ProviderComments {
  /** One question covers the whole scope; otherwise it's asked item by item. */
  everywhere: boolean;
  read(ctx: WriteContext, since: Date, item: ItemRef | null): Promise<ExternalComment[]>;
  /** Its id there. */
  add(ctx: WriteContext, item: ItemRef, body: string): Promise<string>;
}

export interface ProviderAdapter {
  provider: IntegrationProviderId;
  /** Items arrive oldest change first, so a run cut short can carry on from where it got to. */
  oldestFirst: boolean;
  /** Who the sign-in belongs to there (a display name). Throws ProviderError when it is refused. */
  account(source: ProviderSource, siteId?: string): Promise<string | null>;
  listScopes(source: ProviderSource): Promise<ProviderScope[]>;
  items(ctx: FetchContext): AsyncGenerator<ExternalItem>;
  /**
   * What the scope plans by: versions, milestones, projects (§448). Read before the items, every
   * run, so a moved date arrives even when nothing in the release changed. Items point at one by
   * `releaseId`. Leave it out when the tool has none, or only names them on its items.
   */
  releases?(ctx: FetchContext): Promise<ExternalRelease[]>;
  writer?: ProviderWriter;
  hooks?: ProviderHooks;
  comments?: ProviderComments;
  /** Everybody an item there can be given to (§484). Its items then say who's on them, and its writer changes it. */
  people?(ctx: WriteContext): Promise<ToolPerson[]>;
  /** For a table whose columns are the client's own: what they are now, for the team to match (§481). */
  columns?(ctx: WriteContext): Promise<TableColumns>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** The sign-in itself is no good: someone has to connect again. */
    public readonly needsReconnect = false,
    /** What our own API answers. Never the tool's 401: that would read as OUR sign-in ending. */
    public readonly status = 502,
    /** What the tool answered, when it did. */
    public readonly http: number | null = null,
  ) {
    super(message);
  }
}

/** The tool took the question and said no to it: asking again won't help (§452). */
export class RefusedError extends ProviderError {
  constructor(
    label: string,
    /** Its own words for why, if it gave any. */
    public readonly reason: string | null,
    http: number | null = null,
  ) {
    super(reason ? `${label} said: ${reason}` : `${label} wouldn't take it.`, false, 409, http);
  }
}

/** The key can read but not change anything: true of every card, so sending stops there (§452). */
export class ReadOnlyKeyError extends ProviderError {
  constructor(label: string, http: number | null = null) {
    super(`${label} won't let the connected key make changes, so they're waiting here. Reconnect with a key that can edit, or switch off sending changes.`, false, 409, http);
  }
}
