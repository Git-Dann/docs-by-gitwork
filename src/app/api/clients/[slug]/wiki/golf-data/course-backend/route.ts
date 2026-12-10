import { NextRequest } from "next/server";
import { assertClientReader } from "@/server/client-write-access";
import { apiOk, apiError, fromError } from "@/lib/api-response";
import { getCourseBackendData } from "@/server/bigwedge-course-api";
import { prisma } from "@/lib/prisma";
import { hasGolfData } from "@/server/workspaces/home";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const maxDuration = 30;

/** GET the Big Wedge course-backend live data (read-only) for the console. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    await assertClientReader(req, slug);
    const workspaceId = await workspaceIdForRequest(req);
    // Big Wedge's console, in Gitwork's workspace only (§270).
    if (!(await hasGolfData(workspaceId, slug))) return apiError("Client not found", 404);
    const client = await prisma.workspaceClient.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
      select: { id: true },
    });
    if (!client) return apiError("Client not found", 404);

    const data = await getCourseBackendData(client.id, req.nextUrl.searchParams.get("refresh") === "1");
    return apiOk(data);
  } catch (err) {
    return fromError(err);
  }
}
