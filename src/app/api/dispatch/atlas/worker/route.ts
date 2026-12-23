import { worker, envConfig } from "@/server/dispatch/atlas";
import { canProcessPilot, json } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const config = envConfig();
    if (!canProcessPilot(req, { ...config, clientId: "unused", ids: [] })) throw Error();
    return await worker(req, config);
  } catch {
    return json({ error: "Work read unavailable" }, 403);
  }
}
