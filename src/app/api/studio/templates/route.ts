// Studio Canvas templates saved in Foundry (§292).
//   GET  /api/studio/templates?client=<slug>&kind=<canvas|screenshots|icons>
//        one client's saved designs of that kind (no client = the house brand; no kind = canvas)
//   POST /api/studio/templates                 { client, kind?, name, doc, createdAt? }
// Rules in src/server/studio-templates.ts: Studio permission, workspace-scoped, client access.

import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { createStudioTemplate, listStudioTemplates, parseKind } from "@/server/studio-templates";

export const dynamic = "force-dynamic";

function slugOf(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    const params = request.nextUrl.searchParams;
    const templates = await listStudioTemplates(user, slugOf(params.get("client")), parseKind(params.get("kind")));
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
      kind: parseKind(body?.kind),
    });
    return apiOk({ template }, { status: 201 });
  } catch (e) {
    return fromError(e);
  }
}
