import { apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { pushConfig, registerPush, unregisterPush } from "@/server/os/push";
import { osPushRemoveSchema, osPushSchema } from "@/server/validators";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/push — the VAPID public key the phone passes to its UnifiedPush distributor. */
export async function GET(request: Request) {
  return withOsActor(request, async () => apiOk(pushConfig()));
}

/** POST /api/os/v1/push — register this phone's UnifiedPush endpoint and WebPush keys. */
export async function POST(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await registerPush(actor, osPushSchema.parse(await request.json())), { status: 201 }));
}

/** DELETE /api/os/v1/push — forget an endpoint (sign-out, or push turned off). */
export async function DELETE(request: Request) {
  return withOsActor(request, async (actor) => apiOk(await unregisterPush(actor, osPushRemoveSchema.parse(await request.json()).endpoint)));
}
