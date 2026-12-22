import { apiError } from "@/lib/api-response";
import { withOsWorker } from "@/server/os/http";
import { claimTokenOf, segmentBytes } from "@/server/os/worker";

export const dynamic = "force-dynamic";

/** GET /api/os/v1/worker/uploads/{id}/segments/{i} — one segment's WAV bytes, for a claimed upload. */
export async function GET(request: Request, { params }: { params: Promise<{ uploadId: string; index: string }> }) {
  const { uploadId, index } = await params;
  return withOsWorker(request, async () => {
    if (!/^\d{1,4}$/.test(index)) return apiError("Bad index.", 400);
    const bytes = await segmentBytes(uploadId, Number(index), claimTokenOf(request));
    return new Response(new Uint8Array(bytes), { headers: { "content-type": "audio/wav", "cache-control": "no-store" } });
  });
}
