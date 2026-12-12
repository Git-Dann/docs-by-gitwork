// Studio Canvas templates saved in Foundry (§292).
//   GET  /api/studio/templates?client=<slug>   one client's templates (no client = the house brand)
//   POST /api/studio/templates                 { client, name, doc, createdAt? }
// Rules in src/server/studio-templates.ts: Studio permission, workspace-scoped, client access.

import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createStudioTemplate, listStudioTemplates } from "@/server/studio-templates";

export const dynamic = "force-dynamic";

function slugOf(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    const templates = await listStudioTemplates(user, slugOf(request.nextUrl.searchParams.get("client")));
    return apiOk({ templates });
  } catch (e) {
    return fromError(e);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const template = await createStudioTemplate(user, {
      clientSlug: slugOf(body?.client),
      name: body?.name,
      doc: body?.doc,
      createdAt: body?.createdAt,
    });
    return apiOk({ template }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
