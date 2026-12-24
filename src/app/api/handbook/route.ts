import { NextRequest } from "next/server";
import { apiOk, fromError } from "@/lib/api-response";
import {
  listHandbookArticles,
  listHandbookCategories,
  createHandbookArticle,
} from "@/server/handbook";
import { handbookCreateSchema } from "@/server/validators";
import { assertCan, canManageHandbook, canReadHandbook, getEffectiveUserOrNull } from "@/server/auth/effective-user";
import { workspaceIdForRequest } from "@/server/workspaces/scope";

export const dynamic = "force-dynamic";

// Everyone inside the business reads what's published. Drafts, archived articles and every write
// are for Admins and Super Admins.
export async function GET(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canReadHandbook, "view the handbook");
    const publishedOnly = Boolean(user && !canManageHandbook(user));
    const workspaceId = await workspaceIdForRequest(request);
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? undefined;
    const category = url.searchParams.get("category") ?? undefined;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const [articles, categories] = await Promise.all([
      listHandbookArticles(workspaceId, { q, category, includeArchived, publishedOnly }),
      listHandbookCategories(workspaceId, { publishedOnly }),
    ]);
    return apiOk({ articles, categories });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getEffectiveUserOrNull(request);
    assertCan(user, canManageHandbook, "create handbook articles");
    const body = await request.json();
    const data = handbookCreateSchema.parse(body);
    const article = await createHandbookArticle(await workspaceIdForRequest(request), {
      title: data.title,
      summary: data.summary ?? null,
      category: data.category ?? null,
      content: data.content ?? null,
      tags: data.tags,
      keywords: data.keywords,
      status: data.status,
      authorId: user?.id ?? null,
    });
    return apiOk({ article }, { status: 201 });
  } catch (error) {
    return fromError(error);
  }
}
