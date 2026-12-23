import { application } from "@/server/dispatch/atlas";
import { json } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    return await application(req);
  } catch {
    return json({ error: "Work read unavailable" }, 403);
  }
}
