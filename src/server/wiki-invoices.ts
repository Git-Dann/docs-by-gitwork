/**
 * Invoices in a client's wiki (§390) — a Drive folder of the client's invoices, read live.
 *
 * ⚠️ This is money, so it is walled off from the rest of the wiki on purpose:
 *   - **Inside Foundry**: Admins and above, as for Press invoices, and anyone granted
 *     `clients.viewFinancials` (HR), read live from the membership on every request
 *     (`teamSeesInvoices`). Everyone else, developers and staff included, gets a 404, whichever
 *     wiki view they use.
 *   - **The client**: a signed-in wiki user ticked "Sees invoices". The share link alone opens
 *     nothing, and the page can't be shared on its own (it is not in `SHAREABLE_SECTIONS`).
 *   - **Never in the wiki DTO.** The list, the folder link and the reader load only through the
 *     routes that call this file, so a browser that may not see invoices never receives them.
 *     A test fails if anything outside those routes imports this module (Dispatch, the MCP, the
 *     knowledge index, the iOS token reads).
 *   - **Not inside the client's project folder.** That folder is served to every client user by
 *     Resources and indexed for Dispatch (§373), so an invoices folder under it would leak. Setup
 *     refuses one, and every read checks again.
 *
 * One reader for both audiences: the Google sign-in of the person who set it up
 * (`ClientWiki.invoicesReaderUserId`), only while they're an active member still connected with
 * Drive read. So the team sees exactly the list the client sees.
 */

import type { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { google, type drive_v3 } from "googleapis";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";
import { findActiveMembershipIn } from "@/server/auth/home-membership";
import {
  NotFoundError,
  requireAuthedUser,
  type EffectiveUser,
} from "@/server/auth/effective-user";
import { attachmentDisposition } from "@/lib/launchpad/files";
import { GOOGLE_CONNECTION_SELECT, googleAuthFromRow, googleConnectionUsable } from "@/server/google-auth";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { assertWorkspaceUsable } from "@/server/workspaces/gate";
import { getRequestUser } from "@/server/auth/request-user";
import { resolveWikiAccessUser, wikiAccessCookieName } from "@/server/wiki-access";
import { assertWithinRateLimit, clientIpFrom } from "@/server/rate-limit";
import {
  DriveReadError,
  classifyDriveError,
  folderPath,
  readFileForClient,
  readRoot,
  walkFolders,
  type RootFolder,
} from "@/server/client-drive";
import { driveFolderIdFromUrl, isDriveId } from "@/lib/client-drive";
import { customRoleBase, normalizeRoleSettings } from "@/lib/roles";
import { normalizeMatrix, normalizeOverrides, resolveEffectivePermissions } from "@/types/auth";
import {
  INVOICES_STATE_MESSAGE,
  INVOICE_MIME_TYPES,
  invoiceAccess,
  parseInvoiceName,
  sortInvoices,
  teamSeesInvoices,
  type InvoiceAccess,
  type InvoiceViewer,
  type InvoicesState,
  type WikiInvoice,
  type WikiInvoicesResponse,
  type WikiInvoicesSettings,
} from "@/lib/wiki-invoices";

type Drive = drive_v3.Drive;

/** The most invoices one read returns. A client with more than this has years of them; the
 *  newest are what matter, and the response says it stopped. */
export const INVOICES_MAX = 500;

/* ── who is looking ── */

/**
 * Does this person see invoices in this business (`teamSeesInvoices`)? Read from their
 * membership and the role matrix now, not from a token, so a revoked grant stops at once. Used where there is no API request to resolve an effective user from (the share page).
 */
export async function memberSeesFinancials(userId: string, workspaceId: string): Promise<boolean> {
  const member = await findActiveMembershipIn(userId, workspaceId);
  if (!member) return false;
  const permissions = resolveEffectivePermissions(
    member.role,
    normalizeMatrix(member.workspace?.rolePermissions),
    normalizeOverrides(member.permissionOverrides),
    customRoleBase(normalizeRoleSettings(member.workspace?.roleSettings), member.customRole),
  );
  return teamSeesInvoices(member.role, permissions);
}

/** Everything a token read needs about the wiki, in one light query. */
interface InvoicesWiki {
  wikiId: string;
  clientId: string;
  workspaceId: string;
  enabled: boolean;
  folderUrl: string | null;
  projectFolderUrl: string | null;
  readerUserId: string | null;
  /** Whose sign-in serves the project folder to Resources (`ClientWiki.driveReaderUserId`). */
  projectReaderUserId: string | null;
}

export interface InvoicesReadAccess {
  audience: "team" | "client";
  wiki: InvoicesWiki;
}

export type InvoicesAccessResult = { ok: true; access: InvoicesReadAccess } | { ok: false; reason: Exclude<InvoiceAccess, { ok: true }>["reason"] };

const WIKI_SELECT = {
  id: true,
  clientId: true,
  invoicesEnabled: true,
  invoicesFolderUrl: true,
  invoicesReaderUserId: true,
  driveReaderUserId: true,
  client: { select: { workspaceId: true, googleDriveFolderUrl: true } },
} as const satisfies Prisma.ClientWikiSelect;

function toWiki(row: {
  id: string;
  clientId: string;
  invoicesEnabled: boolean;
  invoicesFolderUrl: string | null;
  invoicesReaderUserId: string | null;
  driveReaderUserId: string | null;
  client: { workspaceId: string; googleDriveFolderUrl: string | null };
}): InvoicesWiki {
  return {
    wikiId: row.id,
    clientId: row.clientId,
    workspaceId: row.client.workspaceId,
    enabled: row.invoicesEnabled,
    folderUrl: row.invoicesFolderUrl,
    projectFolderUrl: row.client.googleDriveFolderUrl,
    readerUserId: row.invoicesReaderUserId,
    projectReaderUserId: row.driveReaderUserId,
  };
}

/**
 * The client's side: `/api/wiki/{token}/invoices…`. Only the WHOLE-wiki link: a per-section
 * link is for one other page, and invoices are never a page of their own to share. Then the
 * signed-in client user (ticked) or a signed-in member who sees invoices (Admins and HR). Never the link alone.
 */
export async function resolveTokenInvoicesAccess(req: NextRequest, token: string): Promise<InvoicesAccessResult> {
  if (!token) return { ok: false, reason: "hidden" };
  const row = await prisma.clientWiki.findFirst({ where: { shareToken: token, shareEnabled: true }, select: WIKI_SELECT });
  if (!row) return { ok: false, reason: "hidden" };
  const wiki = toWiki(row);
  // This route doesn't come through requireAuthedUser, so it asks the workspace gate itself
  // (§368): a suspended business's clients don't get its invoices.
  await assertWorkspaceUsable(wiki.workspaceId, { use: "read" });
  const viewer = await viewerFor(req.cookies.get(wikiAccessCookieName(wiki.wikiId))?.value, wiki);
  const decision = invoiceAccess(wiki.enabled, viewer);
  return decision.ok ? { ok: true, access: { audience: decision.audience, wiki } } : { ok: false, reason: decision.reason };
}

/**
 * Who is looking at a share page: a client user first (their cookie is for this wiki only),
 * then a Foundry session. Used by the page itself to decide whether Invoices is in the nav, and
 * by the token routes, so the two can never disagree.
 */
export async function viewerFor(cookieValue: string | undefined, wiki: { wikiId: string; workspaceId: string }): Promise<InvoiceViewer> {
  const clientUser = await resolveWikiAccessUser(wiki.wikiId, cookieValue);
  if (clientUser) {
    const row = await prisma.clientWikiUser.findUnique({ where: { id: clientUser.id }, select: { seesInvoices: true } });
    return { kind: "client", seesInvoices: Boolean(row?.seesInvoices) };
  }
  const session = await auth();
  if (session?.user?.id) {
    return { kind: "team", seesFinancials: await memberSeesFinancials(session.user.id, wiki.workspaceId) };
  }
  return { kind: "anonymous" };
}

/** For the share page: may the person looking see Invoices? Never throws: false is the safe answer. */
export async function shareViewerSeesInvoices(wikiId: string, cookieValue: string | undefined): Promise<boolean> {
  try {
    const row = await prisma.clientWiki.findUnique({ where: { id: wikiId }, select: WIKI_SELECT });
    if (!row?.invoicesEnabled) return false;
    const wiki = toWiki(row);
    return invoiceAccess(true, await viewerFor(cookieValue, wiki)).ok;
  } catch {
    return false;
  }
}

/** The team's side, by client slug, for a member already resolved and checked for money. */
export async function invoicesWikiForClient(workspaceId: string, slug: string): Promise<InvoicesWiki | null> {
  const client = await prisma.workspaceClient.findUnique({
    where: { workspaceId_slug: { workspaceId, slug } },
    select: { id: true, workspaceId: true, googleDriveFolderUrl: true, wiki: { select: WIKI_SELECT } },
  });
  if (!client) return null;
  if (client.wiki) return toWiki(client.wiki);
  return {
    wikiId: "",
    clientId: client.id,
    workspaceId: client.workspaceId,
    enabled: false,
    folderUrl: null,
    projectFolderUrl: client.googleDriveFolderUrl,
    readerUserId: null,
    projectReaderUserId: null,
  };
}

/**
 * The team's side: `/api/clients/{slug}/wiki/invoices…`. A signed-in member (never an API key,
 * never the trusted env key, which has no identity) who sees invoices (`teamSeesInvoices`). Anyone else gets a 404, not
 * a 403: a developer isn't told the page exists. "View as" applies, so a Super Admin previewing
 * a developer sees what the developer would.
 */
export async function resolveInternalInvoices(
  req: Request,
  slug: string,
): Promise<{ user: EffectiveUser; wiki: InvoicesWiki }> {
  // A browser session only. requireAuthedUser also accepts a workspace API key and the iOS
  // app's token, so refuse those before it sees the request.
  if (req.headers.get("authorization") || getRequestUser(req)) throw new NotFoundError();
  const user = await requireAuthedUser(req);
  if (!teamSeesInvoices(user.role, user.permissions)) throw new NotFoundError();
  const wiki = await invoicesWikiForClient(user.workspaceId, slug);
  if (!wiki) throw new NotFoundError("Client not found");
  return { user, wiki };
}

/** A page of the list is one request, opening a file is one. Generous for a person, a wall for a script. */
export async function assertInvoicesRate(req: NextRequest, kind: "list" | "file"): Promise<void> {
  await assertWithinRateLimit({
    bucket: `wiki-invoices:${kind}:${clientIpFrom(req.headers) ?? "unknown"}`,
    max: kind === "list" ? 60 : 120,
    windowMs: 10 * 60_000,
    message: "Too many requests — please wait a moment and try again.",
  });
}

/** What a refusal says. `hidden` and `off` are both a plain 404: nothing to learn. */
export function invoicesAccessError(reason: Exclude<InvoiceAccess, { ok: true }>["reason"]): { message: string; status: number } {
  if (reason === "sign_in") return { message: "Please sign in to your portal to see your invoices.", status: 401 };
  return { message: "Not found", status: 404 };
}

/* ── the reader ── */

async function readerDrive(wiki: InvoicesWiki): Promise<{ drive: Drive } | null> {
  return memberDrive(wiki.readerUserId, wiki.workspaceId);
}

/** A Drive client on an active member's Google sign-in, or null. */
async function memberDrive(userId: string | null, workspaceId: string): Promise<{ drive: Drive } | null> {
  if (!userId) return null;
  const wiki = { workspaceId };
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...GOOGLE_CONNECTION_SELECT,
      memberships: { where: { workspaceId: wiki.workspaceId, ...ACTIVE_MEMBER }, select: { id: true }, take: 1 },
    },
  });
  // An archived member's token is never used for a client (§57), however recently it worked.
  if (!user || user.memberships.length === 0) return null;
  const google_ = googleAuthFromRow(user, { gitwork: await isGitworkWorkspace(wiki.workspaceId), needs: ["driveRead"] });
  if (!google_.ok) return null;
  return { drive: google.drive({ version: "v3", auth: google_.client }) };
}

/** The most folders walked up from the invoices folder looking for the project folder. */
const ANCESTOR_DEPTH = 25;

/** Does `projectId` sit above `folderId`? Walks up the parents as far as `drive` can see. */
async function hasAncestor(drive: Drive, folderId: string, projectId: string): Promise<boolean> {
  let frontier = [folderId];
  const seen = new Set<string>(frontier);
  for (let depth = 0; depth < ANCESTOR_DEPTH && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      let parents: string[] = [];
      try {
        const res = await drive.files.get({ fileId: id, fields: "parents", supportsAllDrives: true });
        parents = res.data.parents ?? [];
      } catch (err) {
        const status = Number((err as { code?: unknown })?.code) || 0;
        if (status === 403 || status === 404) continue; // this account can't see further up here
        throw new DriveReadError(classifyDriveError(err));
      }
      for (const p of parents) {
        if (p === projectId) return true;
        if (!seen.has(p)) {
          seen.add(p);
          next.push(p);
        }
      }
    }
    frontier = next;
  }
  return false;
}

/**
 * Is `folderId` the client's project folder, or under it? Then Resources and Dispatch reach it.
 *
 * Checked by walking UP from the invoices folder, with the invoices reader and with the account
 * that serves the project folder to Resources (`projectReaderUserId`). The second is the one
 * that matters: it can see everything under the project folder, so if the invoices folder is
 * there, its walk finds it, whatever the invoices reader can or can't open.
 */
async function insideProjectFolder(
  drive: Drive,
  folderId: string,
  wiki: { projectFolderUrl: string | null; projectReaderUserId: string | null; workspaceId: string },
): Promise<boolean> {
  const projectId = driveFolderIdFromUrl(wiki.projectFolderUrl);
  if (!projectId) return false;
  if (projectId === folderId) return true;
  if (await hasAncestor(drive, folderId, projectId)) return true;
  const projectReader = await memberDrive(wiki.projectReaderUserId, wiki.workspaceId);
  return projectReader ? hasAncestor(projectReader.drive, folderId, projectId) : false;
}

/* ── the list ── */

function quote(id: string): string {
  return `'${id.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

const LIST = { supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: "allDrives" } as const;
const PARENTS_PER_QUERY = 40;

/** The most files one read looks at before keeping the newest `INVOICES_MAX`. */
const INVOICES_SCAN_MAX = INVOICES_MAX * 10;

/**
 * Every invoice file under the folder (its subfolders too, to the walk's limits), newest
 * `INVOICES_MAX`. All of them are gathered and sorted before the cut, so the ones kept are the
 * newest by the same date the page shows, not whichever Drive returned first.
 */
async function invoiceFiles(drive: Drive, root: RootFolder): Promise<{ invoices: WikiInvoice[]; partial: boolean }> {
  // The walk stopping at its limit makes the list partial; it must not stop the list itself.
  const { folders, partial: folderLimit } = await walkFolders(drive, root);
  const ids = [...folders.keys()];
  const mimeClause = `(${INVOICE_MIME_TYPES.map((m) => `mimeType = '${m}'`).join(" or ")})`;
  const invoices: WikiInvoice[] = [];
  const seen = new Set<string>();
  let scanLimit = false;
  for (let i = 0; i < ids.length && !scanLimit; i += PARENTS_PER_QUERY) {
    const parents = ids.slice(i, i + PARENTS_PER_QUERY);
    let pageToken: string | undefined;
    do {
      const res = await drive.files
        .list({
          q: `(${parents.map((id) => `${quote(id)} in parents`).join(" or ")}) and ${mimeClause} and trashed = false`,
          fields: "nextPageToken,files(id,name,mimeType,createdTime,size,parents)",
          pageSize: 200,
          orderBy: "createdTime desc",
          pageToken,
          ...LIST,
        })
        .then((r) => r.data)
        .catch((err: unknown) => {
          throw err instanceof DriveReadError ? err : new DriveReadError(classifyDriveError(err));
        });
      for (const f of res.files ?? []) {
        if (!f.id || !isDriveId(f.id) || seen.has(f.id)) continue;
        seen.add(f.id);
        const name = f.name ?? "Invoice";
        const parsed = parseInvoiceName(name);
        const added = f.createdTime ? f.createdTime.slice(0, 10) : null;
        invoices.push({
          id: f.id,
          name,
          number: parsed.number,
          date: parsed.date ?? added,
          dateFrom: parsed.date ? "name" : added ? "drive" : null,
          amount: parsed.amount,
          path: folderPath(folders, (f.parents ?? []).find((p) => folders.has(p))),
          mimeType: f.mimeType ?? "application/pdf",
          size: f.size ? Number(f.size) || null : null,
        });
        if (invoices.length >= INVOICES_SCAN_MAX) {
          scanLimit = true;
          break;
        }
      }
      pageToken = scanLimit ? undefined : (res.nextPageToken ?? undefined);
    } while (pageToken);
  }
  const sorted = sortInvoices(invoices);
  return {
    invoices: sorted.slice(0, INVOICES_MAX),
    partial: folderLimit || scanLimit || sorted.length > INVOICES_MAX,
  };
}

/**
 * The page's read. Every failure is a `state` with a sentence for whoever is looking, never a
 * throw, so the page always has something true to say.
 */
export async function readInvoices(access: InvoicesReadAccess): Promise<WikiInvoicesResponse> {
  const who = access.audience;
  const reply = (state: InvoicesState, rest: Partial<WikiInvoicesResponse> = {}): WikiInvoicesResponse => ({
    state,
    invoices: [],
    partial: false,
    message: state === "ok" ? null : INVOICES_STATE_MESSAGE[state][who],
    ...rest,
  });
  const folderId = driveFolderIdFromUrl(access.wiki.folderUrl);
  if (!folderId) return reply("no_folder");
  const reader = await readerDrive(access.wiki);
  if (!reader) return reply("unavailable");
  try {
    const root = await readRoot(reader.drive, folderId);
    if (!root) return reply("no_folder");
    if (await insideProjectFolder(reader.drive, folderId, access.wiki)) return reply("nested");
    const { invoices, partial } = await invoiceFiles(reader.drive, root);
    return reply("ok", { invoices, partial });
  } catch (err) {
    if (!(err instanceof DriveReadError)) throw err;
    return reply(err.state === "error" ? "error" : "unavailable");
  }
}

/**
 * One invoice's bytes. Null unless it is under the invoices folder AND is an invoice file type:
 * the folder check is `readFileForClient`'s own, so a file id from the URL can never reach
 * anything else the reader can see.
 */
export async function readInvoiceFile(
  access: InvoicesReadAccess,
  fileId: string,
): Promise<{ body: ReadableStream<Uint8Array>; mime: string; filename: string } | null | "unavailable"> {
  const folderId = driveFolderIdFromUrl(access.wiki.folderUrl);
  if (!folderId || !isDriveId(fileId)) return null;
  const reader = await readerDrive(access.wiki);
  if (!reader) return "unavailable";
  try {
    const meta = await reader.drive.files.get({ fileId, fields: "mimeType", supportsAllDrives: true });
    if (!(INVOICE_MIME_TYPES as readonly string[]).includes(meta.data.mimeType ?? "")) return null;
    if (await insideProjectFolder(reader.drive, folderId, access.wiki)) return "unavailable";
    return await readFileForClient(reader.drive, folderId, fileId);
  } catch (err) {
    if (err instanceof DriveReadError) return "unavailable";
    const status = Number((err as { code?: unknown })?.code) || 0;
    if (status === 404 || status === 403) return null;
    throw err;
  }
}

/**
 * One invoice as a response, for both file routes. PDFs open inline (`?inline=1`, the
 * preview); everything else downloads with `nosniff`. Never cached by a shared cache, and not
 * kept by the browser: an invoice opened on a shared machine shouldn't come back from its cache.
 */
export async function invoiceFileResponse(req: NextRequest, access: InvoicesReadAccess, fileId: string): Promise<Response> {
  const file = await readInvoiceFile(access, fileId);
  if (file === "unavailable") {
    return Response.json({ error: "This invoice isn't available right now." }, { status: 503 });
  }
  if (!file) return Response.json({ error: "Invoice not found" }, { status: 404 });
  const inline = req.nextUrl.searchParams.get("inline") === "1" && file.mime === "application/pdf";
  const disposition = attachmentDisposition(file.filename);
  return new Response(file.body, {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": inline ? disposition.replace(/^attachment/, "inline") : disposition,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/* ── the team's settings ── */

export async function loadInvoicesSettings(wiki: InvoicesWiki): Promise<WikiInvoicesSettings> {
  const [users, reader] = await Promise.all([
    wiki.wikiId
      ? prisma.clientWikiUser.findMany({
          where: { wikiId: wiki.wikiId },
          orderBy: [{ name: "asc" }, { email: "asc" }],
          select: { id: true, email: true, name: true, seesInvoices: true },
        })
      : Promise.resolve([]),
    wiki.readerUserId
      ? prisma.user.findUnique({
          where: { id: wiki.readerUserId },
          select: {
            name: true,
            email: true,
            ...GOOGLE_CONNECTION_SELECT,
            memberships: { where: { workspaceId: wiki.workspaceId, ...ACTIVE_MEMBER }, select: { id: true }, take: 1 },
          },
        })
      : Promise.resolve(null),
  ]);
  const gitwork = await isGitworkWorkspace(wiki.workspaceId);
  return {
    enabled: wiki.enabled,
    folderUrl: wiki.folderUrl,
    reader: reader
      ? {
          name: reader.name?.trim() || reader.email || "A teammate",
          ready: googleConnectionUsable(reader, { gitwork, needs: ["driveRead"] }) && reader.memberships.length > 0,
        }
      : null,
    users,
  };
}

export class InvoicesSetupError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/**
 * Save the folder and switch the page on, with the CALLER as the reader. Refused unless their
 * Google sign-in can open the folder now, and unless the folder is outside the client's project
 * folder — a page that would show "unavailable" on day one, or leak through Resources, is not
 * switched on.
 */
export async function setUpInvoices(clientId: string, folderUrl: string, userId: string | null): Promise<void> {
  if (!userId) throw new InvoicesSetupError("Sign in to Foundry to set up invoices: the folder is read with your Google account.");
  const folderId = driveFolderIdFromUrl(folderUrl);
  if (!folderId) throw new InvoicesSetupError("That isn't a Google Drive folder link. Copy the link from the folder itself.");
  const [client, user] = await Promise.all([
    prisma.workspaceClient.findUnique({
      where: { id: clientId },
      select: { workspaceId: true, googleDriveFolderUrl: true, wiki: { select: { driveReaderUserId: true } } },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: GOOGLE_CONNECTION_SELECT }),
  ]);
  if (!client) throw new InvoicesSetupError("Client not found.", 404);
  const gitwork = await isGitworkWorkspace(client.workspaceId);
  const google_ = googleAuthFromRow(user, { gitwork, needs: ["driveRead"] });
  if (!google_.ok) {
    if (google_.reason === "server_misconfigured") throw new InvoicesSetupError("Google sign-in isn't configured on this server.", 500);
    throw new InvoicesSetupError(
      gitwork
        ? "Your Google account isn't connected to Foundry. Sign out and back in, then try again."
        : "Your Google account isn't connected to Foundry. Connect it in Settings → Integrations, then try again.",
    );
  }
  const drive = google.drive({ version: "v3", auth: google_.client });
  try {
    const root = await readRoot(drive, folderId);
    if (!root) throw new InvoicesSetupError("That link is a file, not a folder.");
    const nested = await insideProjectFolder(drive, folderId, {
      projectFolderUrl: client.googleDriveFolderUrl,
      projectReaderUserId: client.wiki?.driveReaderUserId ?? null,
      workspaceId: client.workspaceId,
    });
    if (nested) {
      throw new InvoicesSetupError(
        "That folder is the client's project folder or sits inside it, where Resources and Dispatch can read it. Use a folder outside it.",
      );
    }
  } catch (err) {
    if (err instanceof InvoicesSetupError) throw err;
    const state = err instanceof DriveReadError ? err.state : "error";
    throw new InvoicesSetupError(
      state === "no_access"
        ? "Your Google account can't open that folder, so the client couldn't see it either."
        : state === "reconnect"
          ? "Your Google sign-in needs refreshing to read Drive. Sign out of Foundry and back in, then try again."
          : "Google Drive didn't answer. Try again in a moment.",
    );
  }
  const clean = folderUrl.trim();
  await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, invoicesEnabled: true, invoicesFolderUrl: clean, invoicesReaderUserId: userId },
    update: { invoicesEnabled: true, invoicesFolderUrl: clean, invoicesReaderUserId: userId },
    select: { id: true },
  });
}

/** Switch the page off. The folder link is kept, so switching it back on is one click. */
export async function switchOffInvoices(clientId: string): Promise<void> {
  await prisma.clientWiki.upsert({
    where: { clientId },
    create: { clientId, invoicesEnabled: false },
    update: { invoicesEnabled: false },
    select: { id: true },
  });
}

/** Tick or untick one client user. Scoped to this wiki: another wiki's user id does nothing. */
export async function setInvoiceViewer(wikiId: string, wikiUserId: string, seesInvoices: boolean): Promise<boolean> {
  if (!wikiId) return false;
  const res = await prisma.clientWikiUser.updateMany({ where: { id: wikiUserId, wikiId }, data: { seesInvoices } });
  return res.count > 0;
}
