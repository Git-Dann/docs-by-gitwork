/**
 * The Invoices page's settings (§390), for the team only: the invoices gate (`teamSeesInvoices`, Admins and HR) on every method.
 *
 *   GET    — the folder, whose Google account reads it, and which client users see invoices.
 *   PUT    — { folderUrl }: save the folder and switch the page on, read with the CALLER's
 *            Google sign-in (the signed-in person, never a "view as" target). Refused unless
 *            that sign-in can open the folder and it is outside the client's project folder.
 *   PATCH  — { userId, seesInvoices }: tick or untick one client wiki user.
 *   DELETE — switch the page off. The folder link is kept.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { auth } from "@/auth";
import { recordAuditEntry, type AuditAction } from "@/server/audit-log";
import {
  InvoicesSetupError,
  invoicesWikiForClient,
  loadInvoicesSettings,
  resolveInternalInvoices,
  setInvoiceViewer,
  setUpInvoices,
  switchOffInvoices,
} from "@/server/wiki-invoices";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { slug } = await params;
    const { wiki } = await resolveInternalInvoices(req, slug);
    return apiOk(await loadInvoicesSettings(wiki));
  } catch (err) {
    return fromError(err);
  }
}

const putSchema = z.object({ folderUrl: z.string().trim().min(1).max(2000) });

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { slug } = await params;
    const { user, wiki } = await resolveInternalInvoices(req, slug);
    // Previewing as someone else must not lend the client their Google account, or act as them.
    if (user.previewedBy) return apiError("Stop previewing as a teammate to set up invoices.", 403);
    const { folderUrl } = putSchema.parse(await req.json());
    const session = await auth();
    try {
      await setUpInvoices(wiki.clientId, folderUrl, session?.user?.id ?? null);
    } catch (err) {
      if (err instanceof InvoicesSetupError) return apiError(err.message, err.status);
      throw err;
    }
    await audit(wiki.workspaceId, user.id, "wiki.invoices.setup", wiki.clientId);
    const fresh = await invoicesWikiForClient(user.workspaceId, slug);
    return apiOk(await loadInvoicesSettings(fresh ?? wiki));
  } catch (err) {
    return fromError(err);
  }
}

const patchSchema = z.object({ userId: z.string().min(1).max(64), seesInvoices: z.boolean() });

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { slug } = await params;
    const { user, wiki } = await resolveInternalInvoices(req, slug);
    if (user.previewedBy) return apiError("Stop previewing as a teammate to change who sees invoices.", 403);
    const body = patchSchema.parse(await req.json());
    if (!(await setInvoiceViewer(wiki.wikiId, body.userId, body.seesInvoices))) {
      return apiError("That person doesn't sign in to this wiki.", 404);
    }
    await audit(
      wiki.workspaceId,
      user.id,
      body.seesInvoices ? "wiki.invoices.viewer.added" : "wiki.invoices.viewer.removed",
      wiki.clientId,
      { wikiUserId: body.userId },
    );
    return apiOk(await loadInvoicesSettings(wiki));
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const { slug } = await params;
    const { user, wiki } = await resolveInternalInvoices(req, slug);
    if (user.previewedBy) return apiError("Stop previewing as a teammate to switch invoices off.", 403);
    await switchOffInvoices(wiki.clientId);
    await audit(wiki.workspaceId, user.id, "wiki.invoices.off", wiki.clientId);
    return apiOk({ enabled: false });
  } catch (err) {
    return fromError(err);
  }
}

function audit(
  workspaceId: string,
  actorId: string,
  action: AuditAction,
  clientId: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  return recordAuditEntry({ workspaceId, actorId, action, target: `client:${clientId}`, metadata });
}
