import { apiError, apiOk } from "@/lib/api-response";
import { withOsActor } from "@/server/os/http";
import { putSegment } from "@/server/os/ingest";
import { OS_MAX_SEGMENT_BYTES } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** PUT /api/os/v1/uploads/{uploadId}/segments/{index} — one verified WAV segment. */
export async function PUT(request: Request, { params }: { params: Promise<{ uploadId: string; index: string }> }) {
  const { uploadId, index } = await params;
  return withOsActor(request, async (actor) => {
    if (!/^\d{1,4}$/.test(index)) return apiError("Segment index must be a whole number.", 400);
    // Refuse an oversized body before reading it into memory.
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > OS_MAX_SEGMENT_BYTES) return apiError("Segment too large.", 413);
    const body = new Uint8Array(await request.arrayBuffer());
    const { created } = await putSegment(actor, uploadId, Number(index), request.headers.get("x-content-sha256"), body);
    return apiOk({ index: Number(index), stored: true }, { status: created ? 201 : 200 });
  });
}
