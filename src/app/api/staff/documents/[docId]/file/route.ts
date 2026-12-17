/**
 * GET  /api/staff/documents/[docId]/file — download one document. Always an attachment,
 *      with nosniff and a sandboxing CSP (the Launchpad response). A download by anyone but
 *      the person is written to the HR access log. `?version=<id>` opens an earlier file
 *      (§403), HR only.
 * POST /api/staff/documents/[docId]/file — replace the file (multipart: `file`), HR only
 *      (§403). The old file is kept as an earlier version.
 */

import { apiOk, fromError } from "@/lib/api-response";
import { LAUNCHPAD_FILE_MAX_BYTES } from "@/lib/launchpad/files";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { openDocument, replaceDocumentFile } from "@/server/hr/documents";
import { launchpadFileResponse } from "@/server/launchpad-files-http";
import { StaffInputError } from "@/server/staff";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { docId } = await params;
    const version = new URL(request.url).searchParams.get("version")?.slice(0, 64) || null;
    return launchpadFileResponse(await openDocument(user, docId, version));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  try {
    const user = await requireAuthedUser(request);
    const { docId } = await params;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new StaffInputError("Send the file as multipart/form-data in a `file` field.");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new StaffInputError("Missing `file` field in the upload.");
    // Checked on the declared size before buffering, then on the real bytes when classified.
    if (file.size > LAUNCHPAD_FILE_MAX_BYTES) {
      throw new StaffInputError(`That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 10 MB.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return apiOk(await replaceDocumentFile(user, docId, { name: file.name, size: bytes.byteLength, bytes }));
  } catch (error) {
    return fromError(error);
  }
}
