import { google, type drive_v3 } from "googleapis";
import { googleAuthForUser } from "@/server/google-auth";
import { prisma } from "@/lib/prisma";
import { driveFolderIdFromUrl, isScreenshotName } from "@/lib/client-drive";
import { readerDrive } from "@/server/wiki-drive";
import { readRoot, walkFolders, folderPath } from "@/server/client-drive";
import { driveTitle, driveSourceId, driveTextPlan } from "@/server/knowledge/drive-rules";
import { getSlackBotToken, conversationsInfo, conversationReplies } from "@/server/slack/client";
import { AtlasSlackBudget, atlasReadRange, atlasNamesFor } from "@/server/knowledge/slack";
import {
  channelRefusal,
  channelsToIndex,
  slackDayTitle,
  daySignature,
  slackDayText,
  slackUserIds,
  slackSourceId,
  type RawMessage,
} from "@/server/knowledge/slack-rules";
import { LOADERS, type KnowledgeSource } from "@/server/knowledge/sources";
import { liveHash, passagesOf } from "@/server/knowledge/store";
import { documentScopeWhere } from "@/server/mcp/document-scope";
import { dispatchDocumentWhere } from "@/lib/document-access";
import { redactSecrets } from "@/server/dispatch/assistant/redact";
import type { DispatchScope } from "@/server/dispatch/assistant/scope";
import { check, kind, type Kind } from "./atlas-contract";
import { digest } from "@/server/dispatch/local-pilot";

type Facts = {
  channelId?: string;
  day?: string;
  fileId?: string;
  rootId?: string;
  modifiedTime?: string;
  price?: boolean;
};
export const columns = {
  id: true,
  sourceType: true,
  sourceId: true,
  sourceHash: true,
  sourceDate: true,
  clientId: true,
  position: true,
  meta: true,
} as const;
export type Chunk = {
  id: string;
  sourceType: string;
  sourceId: string;
  sourceHash: string;
  sourceDate: Date;
  clientId: string;
  position: number;
  meta: unknown;
};
const forbidden =
  /(^|\s\/\s)(98 Restricted|99 Archive|Archived Clients|\.env\b|credentials\b|passwords\b|payroll\b|private keys\b)/i;

// A Slack source is one internal channel-day. Re-read its thread bodies too, since
// an edited reply need not change the original message or the reply count.
async function slackDay(
  workspaceId: string,
  clientId: string,
  r: Chunk,
): Promise<KnowledgeSource | null> {
  const meta = r.meta as Facts | null,
    channel = meta?.channelId,
    day = meta?.day;
  if (
    !channel ||
    !day ||
    !/^([CG])[A-Z0-9]{6,}$/.test(channel) ||
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    r.sourceId !== slackSourceId(channel, day)
  )
    return null;
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { slackBotToken: true, slackBotTokenEncrypted: true, slackBotUserId: true },
  });
  const clients = await prisma.workspaceClient.findMany({
    where: { workspaceId },
    select: {
      id: true,
      slackInternalChannelId: true,
      slackChannelId: true,
      slackExternalChannelId: true,
    },
  });
  const pairs = channelsToIndex(
    clients.map((c) => ({
      clientId: c.id,
      internalChannelId: c.slackInternalChannelId,
      legacyChannelId: c.slackChannelId,
      externalChannelId: c.slackExternalChannelId,
    })),
  );
  if (!pairs.some((p) => p.channelId === channel && p.clientId === clientId)) return null;
  const token = getSlackBotToken(ws);
  if (!token) return null;
  const response = await conversationsInfo(token, channel);
  const info = response.data?.channel;
  if (
    !response.ok ||
    !info ||
    info.id !== channel ||
    info.is_private !== false ||
    channelRefusal(info) ||
    ("is_archived" in info && info.is_archived)
  )
    return null;
  const start = new Date(day + "T00:00:00Z"),
    end = new Date(Math.min(Date.now(), +start + 86400000));
  const budget = new AtlasSlackBudget(40);
  const page = await atlasReadRange(token, channel, start, end, 5, budget);
  if (!page || "error" in page || !page.complete) return null;
  const messages = page.messages as RawMessage[],
    threads = new Map<string, RawMessage[]>();
  for (const m of messages.filter((x) => (x.reply_count ?? 0) > 0).slice(0, 25)) {
    const res = await budget.run(() =>
      conversationReplies(token, { channel, ts: m.ts, limit: 200 }),
    );
    if (
      !res?.ok ||
      res.response_metadata?.next_cursor ||
      ("has_more" in res.data && res.data.has_more)
    )
      return null;
    threads.set(m.ts, (res.data.messages ?? []) as RawMessage[]);
  }
  const names = await atlasNamesFor(
    token,
    workspaceId,
    slackUserIds([...messages, ...[...threads.values()].flat()]),
    budget,
  );
  const name = info.name ?? null;
  return {
    sourceId: r.sourceId,
    clientId,
    title: slackDayTitle(name, day),
    sourceDate: start,
    updatedAt: new Date(),
    text: slackDayText(messages, threads, names, ws?.slackBotUserId),
    meta: { channelId: channel, channel: name, day, sig: daySignature(messages) },
  };
}

async function liveDrive(workspaceId: string, clientId: string, rows: Chunk[], viewer: string) {
  const wiki = await prisma.clientWiki.findFirst({
    where: { clientId, client: { workspaceId } },
    select: {
      id: true,
      driveEnabled: true,
      driveReaderUserId: true,
      client: { select: { googleDriveFolderUrl: true } },
    },
  });
  if (!wiki?.driveEnabled || !wiki.driveReaderUserId) return [];
  const rootId = driveFolderIdFromUrl(wiki.client.googleDriveFolderUrl);
  if (!rootId) return [];
  const reader = await readerDrive({
    workspaceId,
    wikiId: wiki.id,
    rootId,
    readerUserId: wiki.driveReaderUserId,
  });
  if (!reader) return [];
  const account = await googleAuthForUser(viewer, { needs: ["driveRead"] });
  if (!account.ok) return [];
  const drive = google.drive({ version: "v3", auth: account.client }) as unknown as drive_v3.Drive;
  const root = await readRoot(drive, rootId);
  if (!root || forbidden.test(root.name)) return [];
  const { folders, partial } = await walkFolders(
    drive,
    root,
    (n) => forbidden.test(n) || isScreenshotName(n),
  );
  if (partial) return [];
  const out: KnowledgeSource[] = [];
  for (const r of rows) {
    const m = r.meta as Facts | null,
      fileId = m?.fileId;
    if (!fileId || rootId !== m?.rootId || r.sourceId !== driveSourceId(clientId, fileId)) continue;
    const original = await reader.drive.files.get({
      fileId,
      supportsAllDrives: true,
      fields: "id,trashed,modifiedTime",
    });
    if (
      original.data.id !== fileId ||
      original.data.trashed !== false ||
      original.data.modifiedTime !== m.modifiedTime
    )
      continue;
    const { data: f } = await drive.files.get({
      fileId,
      supportsAllDrives: true,
      fields: "id,name,modifiedTime,parents,mimeType,size,trashed,capabilities(canDownload)",
    });
    if (
      f.id !== fileId ||
      f.trashed !== false ||
      !f.capabilities?.canDownload ||
      !f.name ||
      !f.modifiedTime ||
      f.modifiedTime !== m.modifiedTime ||
      f.parents?.length !== 1 ||
      !folders.has(f.parents[0])
    )
      continue;
    const title = driveTitle(folderPath(folders, f.parents[0]), f.name);
    const plan = driveTextPlan(f.mimeType, f.name, f.size ? Number(f.size) : null);
    if (!plan || forbidden.test(title) || forbidden.test(f.name)) continue;
    const res =
      plan.how === "export"
        ? await drive.files.export({ fileId, mimeType: plan.mime }, { responseType: "text" })
        : await drive.files.get(
            { fileId, supportsAllDrives: true, alt: "media" },
            { responseType: "text" },
          );
    const text = String(res.data ?? "").trim();
    if (text)
      out.push({
        sourceId: r.sourceId,
        clientId,
        title,
        text,
        updatedAt: new Date(),
        sourceDate: new Date(f.modifiedTime),
        meta: { rootId, fileId, modifiedTime: f.modifiedTime, mimeType: f.mimeType },
      });
  }
  return out;
}

async function originals(scope: DispatchScope, type: Kind, unique: Chunk[]) {
  const { user, client } = scope,
    ws = user.workspaceId;
  if (type === "slack") {
    const days: KnowledgeSource[] = [];
    for (const r of unique) {
      const day = await slackDay(ws, client.id, r);
      if (day) days.push(day);
    }
    return days;
  }
  if (type === "drive") return liveDrive(ws, client.id, unique, user.id);
  let ids = unique.map((x) => x.sourceId);
  if (type === "document") {
    const permitted = await prisma.document.findMany({
      where: {
        AND: [
          {
            id: { in: ids },
            workspaceId: ws,
            clientId: client.id,
            documentType: { in: [...scope.documentTypes] },
            archivedAt: null,
            status: { not: "ARCHIVED" },
          },
          await documentScopeWhere(user),
          dispatchDocumentWhere(user, false),
        ],
      },
      select: { id: true },
    });
    ids = permitted.map((d) => d.id);
  }
  return ids.length ? LOADERS[type](ws, null, ids.length, ids) : [];
}
export async function project(scope: DispatchScope, rows: Chunk[], allowed: Kind[]) {
  check(!scope.company && rows.length <= 64 && rows.every((x) => x.clientId === scope.client.id));
  const projected = [];
  for (const type of allowed) {
    kind(type);
    const matching = rows.filter((x) => x.sourceType === type);
    if (!matching.length) continue;
    const unique = [...new Map(matching.map((x) => [x.sourceId, x])).values()];
    const current = await originals(scope, type, unique);
    for (const doc of current) {
      if (doc.clientId !== scope.client.id || !doc.text) continue;
      if (doc.meta?.teamOnly === true) continue;
      const hash = liveHash(doc),
        parts = passagesOf(doc);
      if (!hash) continue;
      for (const r of matching) {
        if (
          r.sourceId !== doc.sourceId ||
          r.sourceHash !== hash ||
          +r.sourceDate !== +doc.sourceDate
        )
          continue;
        const part = parts[r.position];
        if (!part || (part.price && !scope.canSeeMoney)) continue;
        const title = redactSecrets(doc.title),
          body = redactSecrets(part.text);
        if (!title.trim() || !body.trim()) continue;
        projected.push({
          id: r.id,
          client: r.clientId,
          kind: type,
          source: r.sourceId,
          position: r.position,
          title,
          body,
          date: doc.sourceDate.toISOString().slice(0, 10),
          revision: digest(JSON.stringify([hash, r.position, title, body])),
        });
      }
    }
  }
  return projected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
