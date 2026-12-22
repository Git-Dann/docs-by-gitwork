// Studio → the client's Google Drive (§408).
//   POST /api/studio/drive   multipart: client=<slug>, file=<PNG | JPEG | zip> (one or more)
// Saves into Creatives / Social in the client's Drive folder (or Social at its top), with the
// caller's own Google sign-in. Rules in src/server/studio-drive.ts.

import { NextRequest } from "next/server";
import { apiError, apiOk, fromError } from "@/lib/api-response";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { saveStudioFilesToDrive, StudioDriveError, type StudioDriveFile } from "@/server/studio-drive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthedUser(request);
    const form = await request.formData();
    const client = String(form.get("client") ?? "").trim();
    if (!client) return apiError("Pick a client first.", 400);
    const files: StudioDriveFile[] = [];
    for (const entry of form.getAll("file")) {
      if (typeof entry === "string") continue;
      files.push({ name: entry.name, mime: entry.type, bytes: Buffer.from(await entry.arrayBuffer()) });
    }
    return apiOk(await saveStudioFilesToDrive(user, client, files));
  } catch (e) {
    if (e instanceof StudioDriveError) return apiError(e.message, e.status);
    return fromError(e);
  }
}
