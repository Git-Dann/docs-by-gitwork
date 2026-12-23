import { canUseWorkConnection, machineConfig, requestLink } from "@/server/dispatch/atlas-pair";
import { canProcessPilot, json } from "@/server/dispatch/local-pilot";
import { body, worker } from "@/server/dispatch/atlas";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const link = await canUseWorkConnection(req);
    const proof = req.headers.get("x-work-device");
    if (!proof) return await requestLink(link, await body(req));
    const c = await machineConfig(link);
    // Keep the OAuth bearer separate from the dedicated device proof.
    const device = new Request(req, {
      headers: {
        "content-type": req.headers.get("content-type") ?? "",
        authorization: "Bearer " + proof,
      },
    });
    if (!canProcessPilot(device, { ...c, clientId: "unused", ids: [] })) throw Error();
    return await worker(device, c);
  } catch {
    return json({ error: "Work connection unavailable" }, 403);
  }
}
