import { apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { loadBrand } from "@/server/social";

export const dynamic = "force-dynamic";

/** GET — one brand's colours, typeface and logos, to draw images with (§444). `house` is our own. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const user = await requireAuthedUser(req);
    const { slug } = await params;
    return apiOk(await loadBrand(user, slug, new URL(req.url).searchParams.get("for")));
  } catch (e) {
    return fromError(e);
  }
}
