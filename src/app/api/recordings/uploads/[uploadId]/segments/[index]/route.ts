import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { putSegment } from "@/server/os/ingest";
import { asRecorder } from "@/server/recordings";
import { OS_MAX_SEGMENT_BYTES } from "@/server/validators";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** PUT — one verified WAV piece of a recording (§491). The body's SHA-256 must equal X-Content-SHA256. */
export async function PUT(req: Request, { params }: { params: Promise<{ uploadId: string; index: string }> }) {
  try {
    const actor = asRecorder(await requireAuthedUser(req));
    const { uploadId, index } = await params;
    if (!/^\d{1,4}$/.test(index)) return apiError("Segment index must be a whole number.", 400);
    // Refuse an oversized body before reading it into memory.
    if (Number(req.headers.get("content-length") ?? "0") > OS_MAX_SEGMENT_BYTES) return apiError("Segment too large.", 413);
    const body = new Uint8Array(await req.arrayBuffer());
    const { created } = await putSegment(actor, uploadId, Number(index), req.headers.get("x-content-sha256"), body);
    return apiOk({ index: Number(index), stored: true }, { status: created ? 201 : 200 });
  } catch (e) {
    return fromError(e);
  }
}
