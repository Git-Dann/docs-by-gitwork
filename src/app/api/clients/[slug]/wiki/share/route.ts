import { NextRequest } from "next/server";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { SHAREABLE_SECTIONS, setWikiShare, setWikiSectionShare } from "@/server/wiki";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { workspaceIdForRequest } from "@/server/workspaces/scope";
import { assertClientWriter } from "@/server/client-write-access";

// `section` present → per-page share; absent → whole-wiki share.
const bodySchema = z.object({
  enabled: z.boolean(),
  // The one list of shareable sections lives in server/wiki.ts. This route kept its own copy,
  // which fell behind: Comparisons, Board, Updates and the rest 400'd here (fixed with §180).
  section: z.enum(SHAREABLE_SECTIONS).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    await assertClientWriter(req, slug);
    const workspaceId = await workspaceIdForRequest(req);
    const client = await prisma.workspaceClient.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      select: { id: true },
    });
    if (!client) return apiError("Client not found", 404);

    const { enabled, section } = bodySchema.parse(await req.json());
    const result = section
      ? await setWikiSectionShare(client.id, section, enabled)
      : await setWikiShare(client.id, enabled);
    return apiOk(result);
  } catch (err) {
    return fromError(err);
  }
}
