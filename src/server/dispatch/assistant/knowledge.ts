/**
 * Dispatch → Knowledge base (§244): the state of every source in Dispatch's data pool. Whether it's
 * connected, how much is in it, whether a Super Admin has switched it off, and when it was last
 * used (Dispatch read it) or last synced (Scribe's meeting notes and Pulse scans come into Foundry
 * on their own). Read-only; the switches are saved through the Dispatch settings route.
 */

import { prisma } from "@/lib/prisma";
import { hasGithubToken } from "@/lib/github";
import { githubAccessFor } from "@/server/github-connection";
import { parseFigmaUrl } from "@/lib/dispatch/figma";
import { KNOWLEDGE_SOURCES, disabledSources, type KnowledgeSource, type SourceId } from "@/lib/dispatch/sources";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { readSecret } from "@/server/stored-secret";
import { googleConnectedWhere } from "@/server/google-auth";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { EMBEDDER_SELECT, chooseEmbedder, embedderLabel } from "@/server/knowledge/embed";
import { knowledgeCounts } from "@/server/knowledge/search";

export interface SourceStatus extends Omit<KnowledgeSource, "tools"> {
  enabled: boolean;
  /** ready: connected and working; partly: some of it connected; setup: needs connecting. */
  state: "ready" | "partly" | "setup";
  /** One line on the connection ("4 of 9 people have connected Google"). */
  detail: string;
  stats: { label: string; value: string }[];
  lastUsedAt: string | null;
  usesLast30Days: number;
  /** For synced sources: when something last came in. */
  lastSyncedAt: string | null;
  toolCount: number;
}

export interface KnowledgeStatus {
  sources: SourceStatus[];
  checkedAt: string;
}

const n = (x: number) => x.toLocaleString("en-GB");

async function slackChannels(token: string | null): Promise<number | null> {
  if (!token) return null;
  const { listConversations } = await import("@/server/slack/client");
  let count = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const res = await listConversations(token, { cursor, limit: 200 }).catch(() => null);
    if (!res?.ok) return page === 0 ? null : count;
    count += (res.data.channels ?? []).filter((c) => c.is_member).length;
    cursor = (res.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || undefined;
    if (!cursor) break;
  }
  return count;
}

export async function knowledgeStatus(workspaceId: string, now = new Date()): Promise<KnowledgeStatus> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { dispatchConfig: true, figmaToken: true, slackBotToken: true, slackBotTokenEncrypted: true, ...EMBEDDER_SELECT },
  });
  // The knowledge index (§364, §373): what's in it per kind, and which provider embeds it.
  const [indexed, wikiDriveFolders] = await Promise.all([
    knowledgeCounts(workspaceId),
    prisma.clientWiki.count({ where: { driveEnabled: true, client: { workspaceId, status: "ACTIVE", googleDriveFolderUrl: { not: null } } } }),
  ]);
  const embedsWith = embedderLabel(chooseEmbedder(ws));
  const indexedSources = (kind: string) => n(indexed[kind]?.sources ?? 0);
  const config = ws?.dispatchConfig && typeof ws.dispatchConfig === "object" ? (ws.dispatchConfig as Record<string, unknown>) : {};
  const off = new Set<SourceId>(disabledSources(config.disabledSources));
  const { getSlackBotToken } = await import("@/server/slack/client");
  const slackToken = getSlackBotToken(ws);

  const githubAccess = await githubAccessFor(workspaceId);
  const githubOn = Boolean(githubAccess);
  const clientWhere = { workspaceId, status: "ACTIVE" as const };
  const [
    activeClients,
    openTasks,
    documents,
    wikiPages,
    members,
    googleConnected,
    meetings,
    lastMeeting,
    lastScan,
    driveFolders,
    internalChannels,
    repos,
    designs,
    sites,
    memories,
    memoryPeople,
    uses,
    channelCount,
  ] = await Promise.all([
    prisma.workspaceClient.count({ where: clientWhere }),
    // The same clients as the count beside it, and cards only: subtasks and tasks left on
    // archived or paused clients made this read ~800 next to "17 clients".
    prisma.task.count({ where: { workspaceId, archivedAt: null, parentId: null, status: { not: "DONE" }, client: clientWhere } }),
    prisma.document.count({ where: { workspaceId, archivedAt: null } }),
    prisma.clientWikiPage.count({ where: { wiki: { client: { workspaceId } } } }),
    prisma.workspaceMember.count({ where: { workspaceId, ...ACTIVE_MEMBER } }),
    // People with Google connected: Gitwork's filter as before, plus a business's own Connect Google (§273).
    isGitworkWorkspace(workspaceId).then((gitwork) =>
      prisma.workspaceMember.count({ where: { workspaceId, ...ACTIVE_MEMBER, user: googleConnectedWhere(gitwork) } }),
    ),
    prisma.meeting.count({ where: { workspaceId, createdAt: { gte: since } } }),
    prisma.meeting.findFirst({ where: { workspaceId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.pulseScan.findFirst({ where: { workspaceId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.workspaceClient.count({ where: { ...clientWhere, googleDriveFolderUrl: { not: null } } }),
    prisma.workspaceClient.count({ where: { ...clientWhere, OR: [{ slackInternalChannelId: { not: null } }, { slackChannelId: { not: null } }] } }),
    prisma.clientPlatform.count({ where: { repoUrl: { not: null }, client: clientWhere } }),
    prisma.clientDesign.findMany({ where: { client: clientWhere }, select: { url: true } }),
    prisma.clientPlatform.count({ where: { client: clientWhere, OR: [{ url: { not: null } }, { stagingUrl: { not: null } }] } }),
    prisma.dispatchMemory.count({ where: { workspaceId } }),
    prisma.dispatchMemory.groupBy({ by: ["userId"], where: { workspaceId } }).then((r) => r.length),
    prisma.dispatchSourceUse.groupBy({
      by: ["source"],
      where: { workspaceId, usedAt: { gte: since } },
      _max: { usedAt: true },
      _count: { _all: true },
    }),
    slackChannels(slackToken),
  ]);
  const lastUse = new Map(uses.map((u) => [u.source, { at: u._max.usedAt?.toISOString() ?? null, count: u._count._all }]));
  const figmaDesigns = designs.filter((d) => parseFigmaUrl(d.url)).length;
  const figmaOn = Boolean(readSecret(ws?.figmaToken));

  // The library (§245): kept apart from the list above, which is positional and long enough.
  const [libFiles, libReady, libAttention, libEveryone, libLast] = await Promise.all([
    prisma.libraryFile.count({ where: { workspaceId } }),
    prisma.libraryFile.count({ where: { workspaceId, status: "ready" } }),
    prisma.libraryFile.count({ where: { workspaceId, status: { in: ["review", "failed"] } } }),
    prisma.libraryFile.count({ where: { workspaceId, audience: "everyone" } }),
    prisma.libraryFile.findFirst({ where: { workspaceId }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
  ]);

  const facts: Record<SourceId, Pick<SourceStatus, "state" | "detail" | "stats" | "lastSyncedAt">> = {
    foundry: {
      state: "ready",
      detail: `Always on. Read as the person asking; admins reach every action. ${
        embedsWith
          ? `Search finds things by meaning as well as by words, embedded with ${embedsWith}.`
          : "Search is by words only. Add an OpenAI or Gemini key in Settings → Integrations to search by meaning too."
      }`,
      stats: [
        { label: "Active clients", value: n(activeClients) },
        { label: "Open tasks", value: n(openTasks) },
        { label: "Wiki pages", value: n(wikiPages) },
        { label: "Documents", value: n(documents) },
        { label: "Team", value: n(members) },
        { label: "Passages indexed", value: n(Object.values(indexed).reduce((sum, c) => sum + c.passages, 0)) },
        { label: "Search by meaning", value: embedsWith ?? "Off, words only" },
      ],
      lastSyncedAt: lastScan?.createdAt.toISOString() ?? null,
    },
    meetings: {
      state: lastMeeting ? "ready" : "setup",
      detail: lastMeeting ? "Scribe brings in Google Meet notes as they're written." : "No meeting notes have come in yet.",
      stats: [{ label: "Meetings, last 30 days", value: n(meetings) }],
      lastSyncedAt: lastMeeting?.createdAt.toISOString() ?? null,
    },
    library: {
      state: libFiles === 0 ? "setup" : libAttention ? "partly" : "ready",
      detail:
        libFiles === 0
          ? "Nothing uploaded yet. Add files on the Library tab."
          : libAttention
            ? `${libAttention} file${libAttention === 1 ? " needs" : "s need"} a look on the Library tab.`
            : "Every file is read and ready.",
      stats: [
        { label: "Files ready", value: `${n(libReady)} of ${n(libFiles)}` },
        { label: "Open to everyone at Gitwork", value: n(libEveryone) },
      ],
      lastSyncedAt: libLast?.updatedAt.toISOString() ?? null,
    },
    gmail: {
      state: googleConnected === 0 ? "setup" : googleConnected < members ? "partly" : "ready",
      detail: "Admins and Super Admins only. Each reads only their own mailbox, and never in a Slack channel.",
      stats: [{ label: "People connected", value: `${googleConnected} of ${members}` }],
      lastSyncedAt: null,
    },
    drive: {
      state: googleConnected === 0 ? "setup" : googleConnected < members ? "partly" : "ready",
      detail: `${googleConnected} of ${members} people have connected Google; it reads Drive as each of them. A folder a client's wiki shows (its Drive section on) is also indexed for search, read as the wiki's Drive reader.`,
      stats: [
        { label: "Clients with a Drive folder", value: `${driveFolders} of ${activeClients}` },
        { label: "People connected", value: `${googleConnected} of ${members}` },
        { label: "Folders indexed (wiki Drive on)", value: n(wikiDriveFolders) },
        { label: "Files indexed", value: indexedSources("drive") },
      ],
      lastSyncedAt: null,
    },
    slack: {
      state: !slackToken ? "setup" : channelCount === null ? "partly" : "ready",
      detail: !slackToken
        ? "Slack isn't connected."
        : channelCount === null
          ? "Connected, but Slack wouldn't list its channels just now."
          : `Foundry's app is in ${channelCount} channel${channelCount === 1 ? "" : "s"}; add it to a channel to include it.`,
      stats: [
        { label: "Channels Foundry is in", value: channelCount === null ? "?" : n(channelCount) },
        { label: "Clients with an internal channel", value: `${internalChannels} of ${activeClients}` },
        { label: "Channel-days indexed", value: indexedSources("slack") },
      ],
      lastSyncedAt: null,
    },
    calendar: {
      state: googleConnected === 0 ? "setup" : googleConnected < members ? "partly" : "ready",
      detail: `Each person's own calendar; ${googleConnected} of ${members} have connected Google.`,
      stats: [{ label: "People connected", value: `${googleConnected} of ${members}` }],
      lastSyncedAt: null,
    },
    github: {
      // The server's token is Gitwork's GitHub account, so it reads for Gitwork only (§270).
      state: !githubOn ? "setup" : repos ? "ready" : "partly",
      // Another business reads with the token it connected in Settings (§273).
      detail: githubOn
        ? `${githubAccess?.source === "workspace" ? "Your connected GitHub token" : "Gitwork's GitHub account"} reads ${repos} linked repositor${repos === 1 ? "y" : "ies"}.`
        : hasGithubToken()
          ? "GitHub isn't connected for this workspace."
          : "No GitHub token on the server.",
      stats: [{ label: "Repositories linked", value: n(repos) }],
      lastSyncedAt: null,
    },
    figma: {
      state: !figmaOn ? "setup" : figmaDesigns ? "ready" : "partly",
      detail: figmaOn ? `The workspace's Figma token reads ${figmaDesigns} linked design${figmaDesigns === 1 ? "" : "s"}.` : "No Figma token yet.",
      stats: [{ label: "Figma designs linked", value: n(figmaDesigns) }],
      lastSyncedAt: null,
    },
    web: {
      state: sites ? "ready" : "partly",
      detail: "Screenshots only of a client's own live or staging addresses.",
      stats: [{ label: "Platforms with an address", value: n(sites) }],
      lastSyncedAt: null,
    },
    memory: {
      state: "ready",
      detail: "Each person's notes, only ever read into their own chats.",
      stats: [
        { label: "Notes", value: n(memories) },
        { label: "People using it", value: n(memoryPeople) },
      ],
      lastSyncedAt: null,
    },
  };

  return {
    checkedAt: now.toISOString(),
    sources: KNOWLEDGE_SOURCES.map(({ tools, ...s }) => ({
      ...s,
      ...facts[s.id],
      enabled: !off.has(s.id),
      lastUsedAt: lastUse.get(s.id)?.at ?? null,
      usesLast30Days: lastUse.get(s.id)?.count ?? 0,
      toolCount: tools.length,
    })),
  };
}
