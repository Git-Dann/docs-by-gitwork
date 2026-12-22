/**
 * Platform admins' notes about a business (CLAUDE.md §420). Internal: never shown to the
 * business, left out of its export, deleted with it.
 *
 *   GET    → the notes, pinned first
 *   POST   { body }                      → add one
 *   PATCH  { noteId, body?, pinned? }    → edit your own, or pin/unpin any
 *   DELETE { noteId }                    → delete your own
 *
 * Platform admins only; every change audited as `platform.note.*`.
 */

import { z } from "zod";
import { apiOk, fromError } from "@/lib/api-response";
import { requirePlatformAdmin } from "@/server/platform/admin";
import { addBusinessNote, deleteBusinessNote, editBusinessNote, listBusinessNotes, pinBusinessNote } from "@/server/platform/business";

export const dynamic = "force-dynamic";

const createSchema = z.object({ body: z.string().max(20_000) }).strict();
const patchSchema = z
  .object({ noteId: z.string().min(1).max(64), body: z.string().max(20_000).optional(), pinned: z.boolean().optional() })
  .strict();
const deleteSchema = z.object({ noteId: z.string().min(1).max(64) }).strict();

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    return apiOk({ notes: await listBusinessNotes(id) });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { body } = createSchema.parse(await request.json());
    return apiOk({ note: await addBusinessNote(actor.id, id, body) });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const input = patchSchema.parse(await request.json());
    let note = input.body !== undefined ? await editBusinessNote(actor.id, id, input.noteId, input.body) : null;
    if (input.pinned !== undefined) note = await pinBusinessNote(actor.id, id, input.noteId, input.pinned);
    return apiOk({ note });
  } catch (error) {
    return fromError(error);
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const actor = await requirePlatformAdmin(request);
    const { id } = await params;
    const { noteId } = deleteSchema.parse(await request.json());
    await deleteBusinessNote(actor.id, id, noteId);
    return apiOk({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
