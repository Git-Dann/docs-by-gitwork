import { apiOk, fromError } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { assistantAvailable } from "@/server/dispatch/assistant/access-gate";
import { listOwnConversations } from "@/server/dispatch/assistant/store";
import { COMPANY_CLIENT_ID, COMPANY_SLUG } from "@/lib/dispatch/company";
import { isAtLeast } from "@/types/auth";
import { pilotConfig } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";

/** GET /api/dispatch/conversations?clientSlug= — the caller's own recent chats, and whether they can use Dispatch. */
export async function GET(req: Request) {
  try {
    const user = await requireAuthedUser(req);
    const available = await assistantAvailable(user);
    if (!available) return apiOk({ available: false, company: false, conversations: [] });
    // Admins and Super Admins can also ask about the whole company, not one client (§346).
    const company = isAtLeast(user.role, "ADMIN");
    const slug = new URL(req.url).searchParams.get("clientSlug");
    const clientId =
      slug === COMPANY_SLUG
        ? COMPANY_CLIENT_ID
        : slug
          ? ((await prisma.workspaceClient.findFirst({ where: { slug, workspaceId: user.workspaceId }, select: { id: true } }))?.id ?? undefined)
          : undefined;
    const rows = await listOwnConversations(user, clientId);
    const pilot = pilotConfig();
    const showPilot = pilot && !user.previewedBy && user.id === pilot.userId &&
      user.workspaceId === pilot.workspaceId && clientId === pilot.clientId && slug !== COMPANY_SLUG;
    return apiOk({
      available: true,
      ...(showPilot ? { localPilot: true } : {}),
      company,
      conversations: rows.map((r) => ({ id: r.id, clientId: r.clientId, title: r.title, updatedAt: r.updatedAt.toISOString() })),
    });
  } catch (err) {
    return fromError(err);
  }
}
